import type { Part } from "@synsci/sdk/v2/client"

export function outputThroughput(parts: readonly Part[]) {
  let tokens = 0
  let durationMs = 0
  let starts = 0
  let finishes = 0
  for (const part of parts) {
    if (part.type === "step-start") starts++
    if (part.type !== "step-finish") continue
    finishes++
    const reported = part.usage?.reported?.output_tokens
    const elapsed = part.usage?.providerDurationMs
    // A partially measured message would look complete. Older transcripts
    // and providers that omit output usage therefore have no rate.
    if (reported == null || !Number.isSafeInteger(reported) || reported < 0) return
    if (elapsed === undefined || !Number.isFinite(elapsed) || elapsed <= 0) return
    if (!Number.isSafeInteger(part.tokens.output) || part.tokens.output < 0) return
    // Session.getUsage normalizes providers that count reasoning separately.
    tokens += part.tokens.output
    durationMs += elapsed
  }
  if (!durationMs || starts > finishes) return
  return { tokens, durationMs, tokensPerSecond: (tokens * 1000) / durationMs }
}
