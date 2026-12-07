import { expect, test } from "bun:test"
import { providerTimings } from "../../src/session/provider-timing"

test("finishes on the provider stream, excluding later tools, and preserves step order", async () => {
  let now = 100
  const timings = providerTimings(() => now)
  async function response(started: number, chunks: string[]) {
    const stream = new ReadableStream<{ type: string }>({
      start(controller) {
        for (const type of chunks) controller.enqueue({ type })
        controller.close()
      },
    })
    const received: string[] = []
    for await (const event of timings.observe(stream, started)) received.push(event.type)
    expect(received).toEqual(chunks)
  }
  await response(50, ["tool-call", "finish"])
  now += 5000 // A local tool finishes after the first provider has stopped.
  await response(5000, ["text-delta"]) // Missing terminal provider evidence.
  await response(5090, ["text-delta", "finish"])
  // The public AI stream can deliver its step-finish after later calls started.
  expect(timings.take()).toBe(50)
  expect(timings.take()).toBeUndefined()
  expect(timings.take()).toBe(10)
})
