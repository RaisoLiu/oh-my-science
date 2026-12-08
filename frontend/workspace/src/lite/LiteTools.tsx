import { For, Show, Suspense, createEffect, lazy, on, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { CommandPalette } from "@/atlas/CommandPalette"
import { HelpOverlay } from "@/atlas/HelpOverlay"
import { useGlobalKeys } from "@/atlas/useGlobalKeys"
import { useCommand } from "@/context/command"
import { useSync } from "@/context/sync"
import { toast } from "@/atlas/Toast"
import { failure } from "./api"
import { sessionCommands, runSessionCommand } from "./session-commands"
import { RightPane } from "@/atlas/RightPane"
import { uiStore, type ContextTab } from "@/atlas/store/ui"
import { SessionRenderProviders } from "@/components/session-render-providers"
import "./tools.css"

const Provenance = lazy(() => import("./Provenance"))
const SessionTools = lazy(() => import("./LiteSessionTools"))
const surfaces = [
  { key: "files", label: "Files and results" },
  { key: "terminal", label: "Terminal" },
  { key: "kernels", label: "Compute" },
  { key: "references", label: "Browser references" },
  { key: "autoresearch", label: "Autoresearch" },
] as const satisfies readonly { key: ContextTab; label: string }[]

export type LiteToolsProps = {
  sessionID?: string
  onSession: (id: string) => void
  onRefresh: () => void
  onSettings?: () => void
}

export default function LiteTools(props: LiteToolsProps) {
  const sdk = useSDK()
  const commands = useCommand()
  const sync = useSync()
  const [state, set] = createStore<{
    view: "inspector" | "session" | "provenance"
    focusSession: string
    focusMessage: string
    creating: boolean
  }>({ view: "inspector", focusSession: "", focusMessage: "", creating: false })
  let live = true
  onCleanup(() => {
    live = false
  })
  const hasSession = () => !!props.sessionID && props.sessionID !== "new"
  const createSession = async (tool?: ContextTab) => {
    if (state.creating) return
    set("creating", true)
    try {
      const scope = sdk.scope
      const { data } = await sdk.client.session.create({ workspace: "project" }, { throwOnError: true })
      if (!live || sdk.scope !== scope || hasSession()) return
      props.onSession(data.id)
      if (tool) {
        set("view", "inspector")
        uiStore.openContext(tool)
      }
    } catch (err) {
      if (live) toast.error("Could not create research conversation", failure(err))
    } finally {
      if (live) set("creating", false)
    }
  }

  const showTool = (key: ContextTab) => {
    if (!hasSession() && (key === "terminal" || key === "references")) {
      void createSession(key)
      return
    }
    set("view", "inspector")
    uiStore.openContext(key)
  }
  const selectSession = (id: string, messageID?: string) => {
    props.onSession(id)
    set({ view: "session", focusSession: id, focusMessage: messageID ?? "" })
  }
  useGlobalKeys({ onNew: () => selectSession("") })
  commands.register(() => [
    {
      id: "lite.provenance",
      title: "Research provenance",
      category: "Workbench",
      onSelect: () => set("view", "provenance"),
    },
    ...surfaces.map((item) => ({
      id: "lite." + item.key,
      title: item.label,
      category: "Workbench",
      onSelect: () => showTool(item.key),
    })),
    { id: "lite.conversation", title: "Conversation tools and advanced input", onSelect: () => set("view", "session") },
    { id: "lite.new", title: "New conversation", onSelect: () => selectSession("") },
    ...(props.onSettings ? [{ id: "lite.settings", title: "Settings", onSelect: props.onSettings }] : []),
    ...(props.sessionID && props.sessionID !== "new"
      ? sessionCommands.map(([name, title]) => ({
          id: "lite." + name,
          title,
          slash: name,
          category: "Conversation commands",
          description: "/" + name,
          onSelect: () => {
            void runSessionCommand(sdk, sync, props.sessionID!, name)
              .then(props.onRefresh)
              .catch((err) => toast.error("Command failed", failure(err)))
          },
        }))
      : []),
  ])

  onMount(() => {
    if (!uiStore.rightPaneOpen()) uiStore.openContext("files")
  })
  createEffect(() => {
    if (uiStore.prefill()) set("view", "session")
  })
  // File links in the transcript and the composer open in this same inspector.
  createEffect(
    on(
      uiStore.activeWorkTab,
      (tab) => {
        if (tab?.startsWith("file:")) set("view", "inspector")
      },
      { defer: true },
    ),
  )
  return (
    <SessionRenderProviders>
      <section class="lite-workbench" aria-label="Research tools">
        <CommandPalette
          open={uiStore.paletteOpen()}
          onClose={() => uiStore.setPaletteOpen(false)}
          directory={sdk.directory}
          projectID={sdk.projectID}
          onSession={selectSession}
          onFile={(directory, path) => {
            set("view", "inspector")
            uiStore.openFile(directory, path)
          }}
        />
        <HelpOverlay open={uiStore.helpOpen()} onClose={() => uiStore.setHelpOpen(false)} />
        <nav class="lite-workbench-nav" aria-label="Workbench tools">
          <Show when={!hasSession()}>
            <button disabled={state.creating} onClick={() => void createSession()}>
              Create research conversation
            </button>
          </Show>
          <button type="button" onClick={() => uiStore.setPaletteOpen(true)}>
            Search projects and commands
          </button>
          <For each={surfaces}>
            {(item) => (
              <button
                type="button"
                aria-pressed={state.view === "inspector" && uiStore.rightPaneOpen() && uiStore.context() === item.key}
                onClick={() => {
                  showTool(item.key)
                }}
              >
                {item.label}
              </button>
            )}
          </For>
          <button type="button" aria-pressed={state.view === "provenance"} onClick={() => set("view", "provenance")}>
            Research provenance
          </button>
          <button type="button" aria-pressed={state.view === "session"} onClick={() => set("view", "session")}>
            Conversation tools and advanced input
          </button>
        </nav>
        <Show when={state.view === "inspector"}>
          <div class="lite-workbench-inspector">
            <RightPane embedded project={sdk.scope} session={props.sessionID || "new"} />
          </div>
        </Show>
        <Show when={state.view === "provenance"}>
          <div class="lite-workbench-session">
            <Suspense fallback={<p role="status">Loading provenance…</p>}>
              <Provenance
                onSession={selectSession}
                onFile={(path) => {
                  set("view", "inspector")
                  uiStore.openFile(sdk.directory, path, { scope: "auto" })
                }}
              />
            </Suspense>
          </div>
        </Show>
        <Show when={state.view === "session"}>
          <div class="lite-workbench-session">
            <Suspense fallback={<p role="status">Loading conversation tools…</p>}>
              <SessionTools {...props} focusSession={state.focusSession} focusMessage={state.focusMessage} />
            </Suspense>
          </div>
        </Show>
      </section>
    </SessionRenderProviders>
  )
}
