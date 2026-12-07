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
      setStatus(`已加入技能目錄，找到 ${root.skills} 個技能。`)
      await refetch()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="lite-rules" aria-label="技能與規則">
      <h3>規則讀取順序</h3>
      <Show when={catalog.error}>
        <p role="alert">
          無法讀取設定。<button onClick={() => refetch()}>再試一次</button>
        </p>
      </Show>
      <Show when={!catalog.error && catalog.loading}>
        <p>讀取中…</p>
      </Show>
      <Show when={!catalog.error && catalog()}>
        {(data) => (
          <>
            <ol>
              <For each={data().sources} fallback={<li>在專案根目錄建立 AGENTS.md 即可加入規則。</li>}>
                {(source) => (
                  <li>
                    <code>{source.label}</code>
                  </li>
                )}
              </For>
            </ol>
            <h3>技能目錄</h3>
            <ul>
              <For each={data().roots.filter((root) => root.skills > 0)} fallback={<li>尚未載入技能。</li>}>
                {(root) => (
                  <li>
                    <code>{root.path}</code> · {root.skills} 個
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
          加入本機技能目錄
          <input
            value={path()}
            onInput={(ev) => setPath(ev.currentTarget.value)}
            placeholder="~/.codex/skills/pstack/skills"
          />
        </label>
        <label>
          套用範圍
          <select value={persist()} onChange={(ev) => setPersist(ev.currentTarget.value)}>
            <option value="project">這個專案</option>
            <option value="global">我的所有專案</option>
          </select>
        </label>
        <button type="submit" disabled={!path().trim() || busy()}>
          加入目錄
        </button>
      </form>
      <p role="status">{status()}</p>
    </section>
  )
}
