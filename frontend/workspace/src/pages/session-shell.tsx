import { SessionRenderProviders } from "@/components/session-render-providers"
import SessionPage from "./session"

export default function SessionShell() {
  return (
    <SessionRenderProviders>
      <SessionPage />
    </SessionRenderProviders>
  )
}
