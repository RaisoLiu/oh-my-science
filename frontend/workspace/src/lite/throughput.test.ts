import { expect, test } from "bun:test"
import type { StepFinishPart } from "@synsci/sdk/v2/client"
import { outputThroughput } from "./throughput"

function step(normalized: number, reported: number | null, durationMs?: number): StepFinishPart {
  return {
    type: "step-finish",
    id: "step",
    sessionID: "session",
    messageID: "message",
    cost: 0,
    reason: "stop",
    tokens: { input: 1000, output: normalized, reasoning: 4, cache: { read: 0, write: 0 } },
    usage: {
      route: "local",
      provider: "local",
      model: "fixture",
      time: 100,
      providerDurationMs: durationMs,
      reported: {
        input_tokens: 1000,
        output_tokens: reported,
        total_tokens: null,
        reasoning_tokens: 4,
        cached_input_tokens: null,
        cache_creation_input_tokens: null,
      },
    },
  }
}

test("weights by provider duration and counts normalized reasoning exactly once", () => {
  // One provider includes four reasoning tokens, the other reports them separately.
  expect(outputThroughput([step(12, 12, 100), step(24, 20, 900)])).toEqual({
    tokens: 36,
    durationMs: 1000,
    tokensPerSecond: 36,
  })
})

test("unknown measurements do not turn into zero or a partial rate", () => {
  expect(outputThroughput([])).toBeUndefined()
  for (const missing of [step(2, null, 100), step(2, 2), step(2, 2, 0), step(2, 2, NaN)]) {
    expect(outputThroughput([step(4, 4, 60), missing])).toBeUndefined()
  }
  expect(outputThroughput([step(0, 0, 100)])?.tokensPerSecond).toBe(0)
})

test("an unfinished second step does not inherit the first step's rate", () => {
  const start = { type: "step-start", id: "part", messageID: "message", sessionID: "session" } as const
  expect(outputThroughput([start, step(4, 4, 100), start])).toBeUndefined()
})
