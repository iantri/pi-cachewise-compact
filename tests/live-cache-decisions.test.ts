import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheDecision } from "../scripts/cache-reuse/decisions.ts";
import {
  recordUsage,
  totalUsage,
  type UsageMeasurement,
} from "../scripts/cache-reuse/usage.ts";

const config = {
  contextTokens: 20000,
  cache: {
    minimumPrefixTokens: 8000,
    sharedPrefixUpperBoundTokens: 4000,
    minimumHistoryCacheTokens: 3000,
    retentionSeconds: 300,
  },
};
const model = { id: "fictional", contextWindow: 24000, maxTokens: 2000 };
const foreground = { input: 12000, output: 30 };
const summary = { input: 8100, output: 100, cacheRead: 7000 };
const continuation = { input: 1200, output: 30 };

test("cache reads and writes count once, including a final Anthropic usage update", () => {
  const chat: UsageMeasurement = {};
  recordUsage(chat, {
    usage: {
      prompt_tokens: 8100,
      prompt_tokens_details: { cached_tokens: 7000, cache_write_tokens: 100 },
      completion_tokens: 100,
      total_tokens: 8200,
    },
  }, "openai-completions");
  const messages: UsageMeasurement = {};
  recordUsage(messages, {
    message: {
      usage: {
        input_tokens: 1000,
        cache_read_input_tokens: 6000,
        cache_creation_input_tokens: 100,
        output_tokens: 0,
      },
    },
  }, "anthropic-messages");
  recordUsage(messages, {
    usage: { cache_read_input_tokens: 7000, output_tokens: 100 },
  }, "anthropic-messages");
  const expected = { ...summary, cacheWrite: 100 };
  assert.deepEqual(totalUsage(messages, "anthropic-messages"), expected);
  assert.deepEqual(totalUsage(chat, "openai-completions"), expected);

  const missing = { ...messages, cacheWrite: undefined };
  assert.equal(totalUsage(missing, "anthropic-messages").input, undefined);
});

test("contradictory Chat Completions counters and excess output invalidate usage", () => {
  for (const change of [{ total_tokens: 9000 }, { cached_tokens: 0 }]) {
    const raw: UsageMeasurement = {};
    recordUsage(raw, {
      usage: {
        prompt_tokens: 8100,
        completion_tokens: 100,
        prompt_tokens_details: { cached_tokens: 7000 },
        ...change,
      },
    }, "openai-completions");
    assert.equal(raw.invalidCounters, true);
  }
  assert.equal(totalUsage(summary, "openai-completions", 99).invalidCounters, true);
});

test("the measured reuse threshold includes only reads beyond system and tools", () => {
  const decision = cacheDecision(foreground, summary, continuation, config, model);
  assert.deepEqual(decision, { outcome: "passed", reason: "meaningful-history-reuse" });
  for (const change of [{ cacheRead: 6999 }, { cacheRead: 0 }, { input: 7999 }]) {
    const result = cacheDecision(foreground, { ...summary, ...change }, continuation, config, model);
    assert.deepEqual(result, { outcome: "failed", reason: "insufficient-history-reuse" });
  }
});

test("missing or impossible usage cannot establish a cache hit or a miss", () => {
  for (const change of [
    { cacheRead: undefined },
    { input: undefined },
    { output: undefined },
    { cacheRead: -1 },
    { cacheRead: 7000.5 },
    { cacheWrite: 1101 },
    { input: 19901 },
    { output: 2001 },
    { input: 15000, cacheRead: 12001 },
  ]) {
    const result = cacheDecision(foreground, { ...summary, ...change }, continuation, config, model);
    assert.equal(result.outcome, "unverified", JSON.stringify(change));
  }
  const limited = { ...model, contextWindow: 12029 };
  assert.equal(cacheDecision(foreground, summary, continuation, config, limited).reason, "usage-exceeds-limits");
});

test("Pi can omit the requested response model or report the same alias throughout", () => {
  const alias = { responseModel: "fictional-alias" };
  const direct = { ...summary, responseModel: model.id };
  assert.equal(cacheDecision(foreground, direct, continuation, config, model).outcome, "passed");
  const aliased = cacheDecision(
    { ...foreground, ...alias },
    { ...summary, ...alias },
    { ...continuation, ...alias },
    config,
    model,
  );
  assert.equal(aliased.outcome, "passed");
  const switched = cacheDecision(foreground, summary, { ...continuation, ...alias }, config, model);
  assert.deepEqual(switched, { outcome: "unverified", reason: "response-model-changed" });
});
