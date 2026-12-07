// The AI SDK can finish a tool before its public finish-step event, and can
// begin the next request before that event is consumed. Keep each HTTP
// response's timing on its own slot, including responses without a finish.
export function providerTimings(now = () => performance.now()) {
  const steps: { durationMs?: number }[] = []
  return {
    observe<T extends { type: string }>(stream: ReadableStream<T>, started: number) {
      const step: { durationMs?: number } = {}
      steps.push(step)
      return stream.pipeThrough(
        new TransformStream<T, T>({
          transform(chunk, controller) {
            if (chunk.type === "finish" && step.durationMs === undefined) {
              const elapsed = now() - started
              if (Number.isFinite(elapsed) && elapsed > 0) step.durationMs = elapsed
            }
            controller.enqueue(chunk)
          },
        }),
      )
    },
    take: () => steps.shift()?.durationMs,
  }
}
