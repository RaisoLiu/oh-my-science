import type { useSDK } from "@/context/sdk"
import type { useSync } from "@/context/sync"

export const sessionCommands = [
  ["status", "狀態"],
  ["compact", "壓縮上下文"],
  ["handoff", "交接並壓縮"],
  ["checkpoint", "儲存檢查點"],
  ["stop", "停止工作"],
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
