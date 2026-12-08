import type { AssistantMessage, Part } from "@synsci/sdk/v2/client"
import { Token } from "@synsci/util/token"

export type RateDisplay = {
  kind: "idle" | "pending" | "measured" | "average" | "estimate" | "unavailable"
  text: string
  title: string
}

export const idleRate: RateDisplay = {
  kind: "idle",
  text: "— token/s",
  title: "Output speed appears here when a reply starts.",
}
export const pendingRate: RateDisplay = {
  kind: "pending",
  text: "Measuring token/s…",
  title: "Waiting for model output and timing.",
}

const format = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3, useGrouping: false })

function recordedOutput(part: Extract<Part, { type: "step-finish" }>) {
  const tokens = part.tokens.output
  if (!Number.isSafeInteger(tokens) || tokens < 0) return
  // Old transcripts can contain normalized counts without raw usage. Only an
  // explicitly reported zero distinguishes an empty response from missing usage.
  if (tokens > 0 || part.usage?.reported?.output_tokens === 0) return tokens
}

function stepUsage(parts: readonly Part[]): { tokens?: number; durationMs?: number } | undefined {
  let tokens: number | undefined = 0
  let durationMs: number | undefined = 0
  let starts = 0
  let finishes = 0
  for (const part of parts) {
    if (part.type === "step-start") starts++
    if (part.type !== "step-finish") continue
    finishes++
    const count = recordedOutput(part)
    const elapsed = part.usage?.providerDurationMs
    tokens = count === undefined || tokens === undefined ? undefined : tokens + count
    durationMs =
      elapsed === undefined || !Number.isFinite(elapsed) || elapsed <= 0 || durationMs === undefined
        ? undefined
        : durationMs + elapsed
  }
  if (!starts && !finishes) return
  if (starts > finishes) return {}
  return { tokens, durationMs }
}

export function replyRate(input: {
  info: Pick<AssistantMessage, "time" | "tokens">
  parts: readonly Part[]
  active?: boolean
  sampledAt?: number
}): RateDisplay {
  const usage = stepUsage(input.parts)
  if (usage?.tokens !== undefined && usage.durationMs !== undefined) {
    return {
      kind: "measured",
      text: `${format.format((usage.tokens * 1000) / usage.durationMs)} token/s`,
      title: `${usage.tokens} output tokens in ${(usage.durationMs / 1000).toFixed(2)} s of model requests, including the wait for the first token. Tool time between requests is excluded.`,
    }
  }

  const { created, completed } = input.info.time
  const end = completed ?? (input.active ? input.sampledAt : undefined)
  const seconds = end === undefined ? 0 : (end - created) / 1000
  if (Number.isFinite(seconds) && seconds > 0) {
    if (completed !== undefined) {
      const messageTokens = input.info.tokens.output
      const tokens = usage
        ? usage.tokens
        : Number.isSafeInteger(messageTokens) && messageTokens > 0
          ? messageTokens
          : undefined
      if (tokens !== undefined) {
        return {
          kind: "average",
          text: `${format.format(tokens / seconds)} token/s avg.`,
          title: `Reply average: ${tokens} recorded output tokens over ${seconds.toFixed(2)} s from start to finish, including tool time.`,
        }
      }
    }
    const tokens = input.parts.reduce((sum, part) => {
      if (part.type === "reasoning" || (part.type === "text" && !part.ignored && !part.synthetic)) {
        return sum + Token.estimate(part.text)
      }
      return sum
    }, 0)
    if (tokens > 0) {
      return {
        kind: "estimate",
        text: `${format.format(tokens / seconds)} token/s est.`,
        title: `${completed === undefined ? "Live estimate" : "Estimated reply average"} from the length of the text and reasoning received over ${seconds.toFixed(2)} s. Model tokenization varies.`,
      }
    }
  }
  if (input.active && completed === undefined) return pendingRate
  return {
    kind: "unavailable",
    text: "— token/s",
    title: "This reply has insufficient timing or output data to calculate its speed.",
  }
}
