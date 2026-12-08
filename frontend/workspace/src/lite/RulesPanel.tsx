import { For, Show, createResource, createSignal } from "solid-js"
import type { ProjectRequest } from "@/utils/openscience-fetch"
import "./rules.css"

type Source = { kind: "file" | "url"; label: string }
type Root = { kind: string; path: string; skills: number }

async function read<T>(response: Promise<Response>): Promise<T> {
  const result = await response
  if (!result.ok) {
    const detail = await result.json().catch(() => undefined)
    throw new Error(detail?.error || detail?.message || `HTTP ${result.status}`)
  }
  return result.json()
}

export default function RulesPanel(props: { request: ProjectRequest; directory: string }) {
  const [catalog, { refetch }] = createResource(
    () => props.directory,
    async () => {
      const [sources, paths] = await Promise.all([
        read<Source[]>(props.request("/settings/skills/instructions")),
        read<{ roots: Root[] }>(props.request("/settings/skills/paths")),
      ])
      return { sources, roots: paths.roots }
    },
  )
  const [path, setPath] = createSignal("")
  const [persist, setPersist] = createSignal("project")
  const [busy, setBusy] = createSignal(false)
  const [status, setStatus] = createSignal("")
  async function add() {
    if (!path().trim() || busy()) return
    setBusy(true)
    setStatus("")
    try {
      const root = await read<Root>(
        props.request("/settings/skills/paths", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: path().trim(), persist: persist() }),
        }),
      )
      setPath("")
      setStatus(`Skills found in the new directory: ${root.skills}.`)
      await refetch()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="lite-rules" aria-label="Skills and rules">
      <h3>Rule loading order</h3>
      <Show when={catalog.error}>
        <p role="alert">
          Could not load settings. <button onClick={() => refetch()}>Retry</button>
        </p>
      </Show>
      <Show when={!catalog.error && catalog.loading}>
        <p>Loading…</p>
      </Show>
      <Show when={!catalog.error && catalog()}>
        {(data) => (
          <>
            <ol>
              <For each={data().sources} fallback={<li>Create AGENTS.md in the project root to add rules.</li>}>
                {(source) => (
                  <li>
                    <code>{source.label}</code>
                  </li>
                )}
              </For>
            </ol>
            <h3>Skill directories</h3>
            <ul>
              <For each={data().roots.filter((root) => root.skills > 0)} fallback={<li>No skills loaded.</li>}>
                {(root) => (
                  <li>
                    <code>{root.path}</code> · Skills: {root.skills}
                  </li>
                )}
              </For>
            </ul>
          </>
        )}
      </Show>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <label>
          Add local skill directory
          <input
            value={path()}
            onInput={(ev) => setPath(ev.currentTarget.value)}
            placeholder="~/.codex/skills/pstack/skills"
          />
        </label>
        <label>
          Scope
          <select value={persist()} onChange={(ev) => setPersist(ev.currentTarget.value)}>
            <option value="project">This project</option>
            <option value="global">All my projects</option>
          </select>
        </label>
        <button type="submit" disabled={!path().trim() || busy()}>
          Add directory
        </button>
      </form>
      <p role="status">{status()}</p>
    </section>
  )
}
