import { expect, test } from "bun:test"
import type { Part, StepFinishPart } from "@synsci/sdk/v2/client"
import { replyRate } from "./throughput"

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

const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
function rate(parts: Part[]) {
  return replyRate({ info: { time: { created: 1000 }, tokens }, parts })
}

test("weights by provider duration and counts normalized reasoning exactly once", () => {
  // One provider includes four reasoning tokens, the other reports them separately.
  const measured = rate([step(12, 12, 100), step(24, 20, 900)])
  expect(measured.text).toBe("36 token/s")
  expect(measured.title).toContain("36 output tokens in 1.00 s")
})

test("unknown measurements do not turn into zero or a partial rate", () => {
  expect(rate([]).kind).toBe("unavailable")
  for (const missing of [step(0, null, 100), step(2, 2), step(2, 2, 0), step(2, 2, NaN)]) {
    expect(rate([step(4, 4, 60), missing]).kind).toBe("unavailable")
  }
  expect(rate([step(0, 0, 100)]).text).toBe("0 token/s")
})

test("an unfinished second step does not inherit the first step's rate", () => {
  const start = { type: "step-start", id: "part", messageID: "message", sessionID: "session" } as const
  const parts = [start, step(4, 4, 100), start]
  expect(rate(parts).kind).toBe("unavailable")
  const info = { time: { created: 1000, completed: 3000 }, tokens: { ...tokens, output: 4 } }
  expect(replyRate({ info, parts }).kind).toBe("unavailable")
})

const output = {
  id: "part",
  messageID: "message",
  sessionID: "session",
  type: "text",
  text: "Research",
} as const

test("a live estimate uses text and server timestamps before provider usage is available", () => {
  const info = { time: { created: 1000 }, tokens }
  expect(replyRate({ info, parts: [], active: true }).kind).toBe("pending")
  expect(replyRate({ info, parts: [output], active: true, sampledAt: 2000 }).text).toBe("2 token/s est.")
  expect(replyRate({ info, parts: [{ ...output, text: "中文" }], active: true, sampledAt: 3000 }).text).toBe(
    "1 token/s est.",
  )
  expect(replyRate({ info, parts: [output], active: false, sampledAt: 2000 }).kind).toBe("unavailable")
})

test("archived output without a provider duration gets a labelled reply average or estimate", () => {
  const info = { time: { created: 1000, completed: 3000 }, tokens }
  expect(replyRate({ info, parts: [step(12, 12), step(6, 6)] }).text).toBe("9 token/s avg.")
  expect(replyRate({ info: { ...info, tokens: { ...tokens, output: 14 } }, parts: [] }).text).toBe("7 token/s avg.")
  expect(replyRate({ info, parts: [output] }).text).toBe("1 token/s est.")
  expect(replyRate({ info, parts: [{ ...output, synthetic: true }] }).kind).toBe("unavailable")
  expect(replyRate({ info: { ...info, time: { created: 3000, completed: 3000 } }, parts: [output] }).kind).toBe(
    "unavailable",
  )
})

test("recorded counts survive missing raw telemetry and override the estimate", () => {
  const info = { time: { created: 1000 }, tokens }
  expect(replyRate({ info, parts: [output, step(24, null, 1500)], active: true, sampledAt: 3000 }).text).toBe(
    "16 token/s",
  )
})
