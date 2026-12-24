import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { capturePayload, checkPayload } from "../extensions/cachewise-compact/fidelity.ts";
import { checkFallbackStatus, createHarness, olderConstraint, olderTask, recent, summary, wrappedSummary } from "./harness.ts";

for (const api of ["openai-completions", "anthropic-messages"] as const) {
  test(`${api}: a context rewrite falls back before sending a mismatched optimized prefix`, async (t) => {
    const h = await createHarness(t, {
      api,
      extensionFactories: [(pi) => {
        pi.on("context", (event) => ({
          messages: event.messages.map((message) => message.role !== "user" ? message : {
            ...message,
            content: typeof message.content === "string"
              ? message.content.replaceAll("A_ONLY_CONSTRAINT", "TRANSFORMED_A")
              : message.content.map((block) => block.type === "text"
                ? { ...block, text: block.text.replaceAll("A_ONLY_CONSTRAINT", "TRANSFORMED_A") } : block),
          }),
        }));
      }],
      replies: ["Recorded.", "Recorded.", "Recent.", summary],
    });
    await h.session.prompt(olderConstraint);
    await h.session.prompt(olderTask);
    await h.session.prompt(recent);
    assert.ok(JSON.stringify(h.requests[2]).includes("TRANSFORMED_A"));
    assert.ok(!JSON.stringify(h.requests[2]).includes("A_ONLY_CONSTRAINT"));

    await h.session.compact();

    assert.equal(h.requests.length, 4, "The mismatched optimized payload never reaches HTTP");
    assert.equal(h.requests[3].tools, undefined, "Only the native summarization request is dispatched");
    assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, false);
    const status = await checkFallbackStatus(h, "the optimized request would change the foreground prefix or request settings.");
    assert.doesNotMatch(status, /Discarded attempt usage/);
    assert.deepEqual(h.extensionErrors, []);
  });

  for (const failure of ["provider", "malformed"] as const) {
    test(`${api}: status distinguishes a ${failure} response from local rejection`, async (t) => {
      const failed = failure === "provider";
      const h = await createHarness(t, {
        api, settings: { retry: { enabled: false, provider: { maxRetries: 0 } } },
        replies: ["Recorded.", "Recorded.", "Recent.",
          failed ? { httpStatus: 503 } : { text: "PRIVATE_CANDIDATE", usage: { input: 1234, output: 56 } },
          summary],
      });
      await h.session.prompt(olderConstraint);
      await h.session.prompt(olderTask);
      await h.session.prompt(recent);
      await h.session.compact();

      assert.equal(h.requests.length, 5);
      assert.ok(h.requests[3].tools?.length);
      assert.equal(h.requests[4].tools, undefined);
      const status = await checkFallbackStatus(h, failed
        ? "the provider request for the optimized summary failed."
        : "the provider did not return a complete summary block.");
      assert.match(status, /Summary usage: input 2000, output 20/);
      if (!failed) assert.match(status, /Discarded attempt usage .*input 1234, output 56/);
      assert.deepEqual(h.extensionErrors, []);
    });
  }

  test(`${api}: image blocking also applies to maintenance over stored image history`, async (t) => {
    const image = "U1RPUkVEX0lNQUdFX0JZX0hJU1RPUlk=";
    const h = await createHarness(t, {
      api, settings: { images: { blockImages: true } },
      replies: ["Recorded.", "Recorded.", "Recent.", summary],
    });
    await h.session.prompt(olderConstraint);
    // Existing sessions can contain attachments saved before image blocking was enabled.
    // Append through Pi's public persistence API; all request conversion remains real.
    h.sessionManager.appendMessage({
      role: "user", timestamp: Date.now(), content: [
        { type: "text", text: "An older image attachment." },
        { type: "image", mimeType: "image/png", data: image },
      ],
    });
    await h.session.prompt(olderTask);
    await h.session.prompt(recent);
    assert.ok(JSON.stringify(h.requests[2]).includes("Image reading is disabled."));
    assert.ok(!JSON.stringify(h.requests[2]).includes(image));

    await h.session.compact();

    assert.equal(h.requests.length, 4, "No blocked image is dispatched as an optimized request");
    assert.equal(h.requests[3].tools, undefined);
    assert.ok(!JSON.stringify(h.requests[3]).includes(image));
    assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, false);
    assert.deepEqual(h.extensionErrors, []);
  });

  const image = {
    type: "image", mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  } as const;
  for (const source of ["user", "tool", "retained"] as const) {
    test(`${api}: enabling Block images before compaction respects the ${source} image`, async (t) => {
      const inB = source === "retained";
      const h = await createHarness(t, { api, replies: [
        ...(source === "tool" ? [{ tool: { name: "read", arguments: { path: "pixel.png" } } }] : []),
        "Recorded.", "Recorded.", { text: "Recent.", usage: { input: 5000, output: 10 } }, inB ? wrappedSummary(summary) : summary,
      ] });
      if (source === "tool") await writeFile(join(h.cwd, "pixel.png"), Buffer.from(image.data, "base64"));
      await h.session.prompt(olderConstraint, { images: source === "user" ? [image] : [] });
      await h.session.prompt(olderTask);
      await h.session.prompt(recent, { images: inB ? [image] : [] });
      const before = structuredClone(h.session.messages.slice(-2));
      assert.ok(JSON.stringify(h.requests.at(-1)).includes(image.data));

      h.settingsManager.setBlockImages(true);
      await h.session.compact();

      assert.equal(h.requests.length, source === "tool" ? 5 : 4);
      const request = h.requests.at(-1)!;
      assert.equal(Boolean(request.tools?.length), inB);
      assert.ok(!JSON.stringify(request).includes(image.data));
      assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, inB);
      assert.deepEqual(h.session.messages.slice(-2), before);
      assert.deepEqual(h.extensionErrors, []);
    });
  }

  test(`${api}: enabling Block images during maintenance discards the pending summary`, async (t) => {
    const h = await createHarness(t, { api, replies: ["Recorded.", "Recorded.", "Recent."] });
    h.replies.push({ text: wrappedSummary(summary), beforeReply: () => h.settingsManager.setBlockImages(true) });
    await h.session.prompt(olderConstraint, { images: [image] });
    await h.session.prompt(olderTask);
    await h.session.prompt(recent);
    const before = structuredClone(h.session.messages);

    await assert.rejects(h.session.compact(), /cancel|abort/i);

    assert.equal(h.requests.length, 4, "No native retry after a policy change");
    assert.ok(h.requests[3].tools?.length);
    assert.ok(JSON.stringify(h.requests[3]).includes(image.data));
    assert.deepEqual(h.session.messages, before);
    assert.ok(!h.sessionManager.getBranch().some((entry) => entry.type === "compaction"));
    assert.deepEqual(h.extensionErrors, []);
  });

  for (const block of [false, true]) {
    test(`${api}: a provider retry respects Block images set to ${block}`, async (t) => {
      const h = await createHarness(t, {
        api, settings: { retry: { enabled: false, provider: { maxRetries: 1 } } },
        replies: ["Recorded.", "Recorded.", "Recent."],
      });
      h.replies.push(
        { httpStatus: 429, beforeReply: () => h.settingsManager.setBlockImages(block) },
        wrappedSummary(summary),
      );
      await h.session.prompt(olderConstraint, { images: [image] });
      await h.session.prompt(olderTask);
      await h.session.prompt(recent);

      if (block) await assert.rejects(h.session.compact(), /cancel|abort/i);
      else await h.session.compact();

      assert.equal(h.requests.length, block ? 4 : 5);
      for (const request of h.requests.slice(3)) assert.ok(JSON.stringify(request).includes(image.data));
      const saved = h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction");
      assert.equal(saved?.fromHook, block ? undefined : true);
      assert.deepEqual(h.extensionErrors, []);
    });
  }

  test(`${api}: a split user prefix stays optimized, including a coalesced instruction block`, async (t) => {
    const retained = "B_SPLIT_ONLY: " + "Recent work. ".repeat(100);
    const h = await createHarness(t, { api, replies: [retained, wrappedSummary(summary)] });
    await h.session.prompt(olderConstraint);
    await h.session.compact();
    assert.equal(h.requests.length, 2);
    assert.ok(h.requests[1].tools?.length);
    assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, true);
    assert.ok(!JSON.stringify(h.requests[1]).includes("B_SPLIT_ONLY"));

    const blocks = (value: unknown): Array<Record<string, unknown>> =>
      typeof value === "string" ? [{ type: "text", text: value }] : value as Array<Record<string, unknown>>;
    const maintenance = h.requests[1];
    const instruction = blocks(maintenance.messages.at(-1)!.content).at(-1)!.text as string;
    const foreground = capturePayload(h.requests[0]);
    assert.doesNotThrow(() => checkPayload(foreground, maintenance, instruction));

    // Exercise the same captured wire content with adjacent user blocks coalesced.
    // Dropping the whole final message here would drop A and miss its corruption below.
    const merged = structuredClone(maintenance);
    const suffix = merged.messages.pop()!;
    const last = merged.messages.at(-1)!;
    assert.equal(last.role, "user");
    last.content = [...blocks(last.content), ...blocks(suffix.content)];
    assert.doesNotThrow(() => checkPayload(foreground, merged, instruction));
    blocks(last.content)[0].text = "The discarded user history was rewritten.";
    assert.throws(() => checkPayload(foreground, merged, instruction), /foreground prefix/);
    assert.deepEqual(h.extensionErrors, []);
  });

  test(`${api}: blocked images confined to retained history do not disqualify A`, async (t) => {
    const h = await createHarness(t, {
      api, settings: { images: { blockImages: true } },
      replies: ["Recorded.", "Recorded.", "Recent.", wrappedSummary(summary)],
    });
    await h.session.prompt(olderConstraint);
    await h.session.prompt(olderTask);
    h.sessionManager.appendMessage({
      role: "user", timestamp: Date.now(), content: [
        { type: "text", text: "B_IMAGE_ONLY: leave this attachment in retained context." },
        { type: "image", mimeType: "image/png", data: "UkVUQUlORURfSU1BR0U=" },
      ],
    });
    await h.session.prompt("Continue.");
    assert.ok(JSON.stringify(h.requests[2]).includes("Image reading is disabled."));
    await h.session.compact();
    assert.equal(h.requests.length, 4);
    assert.ok(h.requests[3].tools?.length);
    assert.ok(!JSON.stringify(h.requests[3]).includes("B_IMAGE_ONLY"));
    assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, true);
    assert.deepEqual(h.extensionErrors, []);
  });
}

test("Anthropic falls back when tight headroom changes the foreground thinking budget", async (t) => {
  const h = await createHarness(t, {
    api: "anthropic-messages", reasoning: true, contextWindow: 8500,
    settings: { thinkingBudgets: { low: 2048 } },
    replies: ["Recorded.", "Recorded.", "Recent.", summary],
  });
  h.session.setThinkingLevel("low");
  await h.session.prompt(olderConstraint);
  await h.session.prompt(olderTask);
  await h.session.prompt(recent);
  const foreground = h.requests[2].thinking as { budget_tokens: number };
  assert.ok(foreground.budget_tokens > 0 && foreground.budget_tokens < 2048);

  await h.session.compact();

  assert.equal(h.requests.length, 4, "A different serialized thinking budget must be rejected before HTTP");
  assert.equal(h.requests[3].tools, undefined);
  assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, false);
  assert.deepEqual(h.extensionErrors, []);
});

test("Anthropic falls back when the same fixed thinking budget would consume the entire response", async (t) => {
  const h = await createHarness(t, {
    api: "anthropic-messages", reasoning: true, contextWindow: 9400,
    replies: ["Recorded.", "Recorded.", "Recent.", summary],
  });
  h.session.setThinkingLevel("minimal");
  await h.session.prompt(olderConstraint);
  await h.session.prompt(olderTask);
  await h.session.prompt(recent);
  assert.equal((h.requests[2].thinking as { budget_tokens: number }).budget_tokens, 1024);

  // Pi can serialize 1024 thinking tokens even when max_tokens is smaller.
  await h.session.compact("Keep the parser streaming. ".repeat(245));

  assert.equal(h.requests.length, 4);
  assert.equal(h.requests[3].tools, undefined);
  assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, false);
  assert.deepEqual(h.extensionErrors, []);
});

test("Chat Completions rejects a changed serialized thinking-token budget", async (t) => {
  const h = await createHarness(t, {
    reasoning: true, contextWindow: 9800, settings: { thinkingBudgets: { low: 2048 } },
    replies: ["Recorded.", "Recorded.", "Recent.", summary],
  });
  h.modelRuntime.registerProvider(h.model.provider, {
    api: h.model.api, baseUrl: h.model.baseUrl, apiKey: "dummy-local-test-key",
    models: [{ ...h.model, compat: { supportsThinkingTokenBudget: true } }],
  });
  await h.session.setModel(h.modelRuntime.getModel(h.model.provider, h.model.id)!);
  h.session.setThinkingLevel("low");
  await h.session.prompt(olderConstraint);
  await h.session.prompt(olderTask);
  await h.session.prompt(recent);
  assert.equal(h.requests[2].thinking_token_budget, 2048);

  // Include the complete focus instruction when fitting the summary into context.
  await h.session.compact("Keep the parser streaming. ".repeat(100));

  assert.equal(h.requests.length, 4);
  assert.equal(h.requests[3].tools, undefined, "The smaller maintenance cap must not silently remove thinking");
  assert.equal(h.sessionManager.getBranch().findLast((entry) => entry.type === "compaction")?.fromHook, false);
  assert.deepEqual(h.extensionErrors, []);
});

test("fidelity evidence is detached and preserves cache_control inside tool schemas", () => {
  const foreground = {
    model: "fixture", tools: [{ name: "tool", input_schema: { properties: { cache_control: { type: "string" } } } }],
    messages: [{ role: "user", content: "A" }],
  };
  const evidence = capturePayload(foreground);
  const candidate = structuredClone(foreground);
  candidate.messages.push({ role: "user", content: "Summarize." });
  foreground.messages[0].content = "Later mutation";
  assert.doesNotThrow(() => checkPayload(evidence, candidate, "Summarize."));
  candidate.tools[0].input_schema.properties.cache_control.type = "number";
  assert.throws(() => checkPayload(evidence, candidate, "Summarize."), /request settings/);
});
