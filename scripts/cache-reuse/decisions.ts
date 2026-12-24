import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import type { Config } from "./config.ts";
import type { UsageMeasurement } from "./usage.ts";

type ObservedResponse = Pick<AssistantMessage, "stopReason" | "rawStopReason" | "content">;

export function responseDecision(
  step: "foreground" | "continuation",
  answer: ObservedResponse | undefined,
  toolCalls: number,
  errors: number,
) {
  const completed =
    toolCalls === 0 &&
    errors === 0 &&
    answer?.stopReason === "stop" &&
    answer.rawStopReason !== "pause_turn" &&
    !answer.content.some((part) => part.type === "toolCall") &&
    answer.content.some((part) => part.type === "text" && part.text.trim().length > 0);
  return { completed, reason: completed ? `${step}-completed` : `${step}-failed` };
}

interface RequestEvidence extends UsageMeasurement {
  responseModel?: string;
}

type Limits = Pick<Model<Api>, "id" | "contextWindow" | "maxTokens">;

export function usageProblem(
  usage: UsageMeasurement,
  contextTokens: number,
  model: Limits,
): string | undefined {
  const { input, output, cacheRead, cacheWrite } = usage;
  if (usage.invalidCounters) return "cache-counters-invalid";
  if (input === undefined || output === undefined) return "cache-counters-missing";
  const counts = [input, output, cacheRead ?? 0, cacheWrite ?? 0];
  if (
    counts.some((n) => !Number.isSafeInteger(n) || n < 0) ||
    input === 0 ||
    output === 0 ||
    (cacheRead ?? 0) + (cacheWrite ?? 0) > input
  ) return "cache-counters-invalid";
  if (
    input + output > Math.min(contextTokens, model.contextWindow) ||
    output > model.maxTokens
  ) return "usage-exceeds-limits";
}

/** All three requests have already passed the transport and delivery checks. */
export function cacheDecision(
  foreground: RequestEvidence,
  summary: RequestEvidence & { instructionReferenceTokens: number },
  continuation: RequestEvidence,
  config: Pick<Config, "contextTokens" | "cache">,
  model: Limits,
) {
  // Pi omits responseModel when the requested model answered.
  const identity = foreground.responseModel ?? model.id;
  for (const request of [foreground, summary, continuation]) {
    if (!identity.trim() || (request.responseModel ?? model.id) !== identity)
      return { outcome: "unverified", reason: "response-model-changed" };
    const problem = usageProblem(request, config.contextTokens, model);
    if (problem) return { outcome: "unverified", reason: problem };
  }
  if (
    summary.cacheRead === undefined ||
    summary.input === undefined ||
    foreground.input === undefined
  ) return { outcome: "unverified", reason: "cache-counters-missing" };
  // The foreground never contained the new summary instruction.
  // Treat a mismatch with the reference tokenizer as inconclusive.
  if (summary.instructionReferenceTokens <= 0 ||
      summary.input - summary.cacheRead < summary.instructionReferenceTokens)
    return { outcome: "unverified", reason: "cache-read-includes-instruction" };
  // Even a hit on the entire foreground prompt could not account for a longer prefix.
  if (summary.cacheRead > foreground.input)
    return { outcome: "unverified", reason: "cache-read-exceeds-foreground" };

  const {
    minimumPrefixTokens,
    sharedPrefixUpperBoundTokens,
    minimumHistoryCacheTokens,
  } = config.cache;
  if (
    summary.input < minimumPrefixTokens ||
    summary.cacheRead < sharedPrefixUpperBoundTokens + minimumHistoryCacheTokens
  ) return { outcome: "failed", reason: "insufficient-history-reuse" };
  return { outcome: "passed", reason: "meaningful-history-reuse" };
}
