import type { useSDK } from "@/context/sdk"
import type { useSync } from "@/context/sync"

export const sessionCommands = [
  ["status", "Status"],
  ["compact", "Compact context"],
  ["handoff", "Hand off and compact"],
  ["checkpoint", "Save checkpoint"],
  ["stop", "Stop work"],
] as const

export async function runSessionCommand(
  sdk: ReturnType<typeof useSDK>,
  sync: ReturnType<typeof useSync>,
  sessionID: string,
  command: string,
) {
  const last = sync.data.message[sessionID]?.findLast((message) => message.role === "user")
  await sdk.client.session.command(
    {
      sessionID,
      command,
      arguments: "",
      effort: last?.effort ?? "normal",
      delegation: last?.delegation ?? true,
    },
    { throwOnError: true },
  )
}
