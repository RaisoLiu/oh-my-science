import { Show, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type { ProjectAccessGetResponse } from "@synsci/sdk/v2/client"
import { failure, json, type ProjectApi } from "./api"

type Mode = ProjectAccessGetResponse["mode"]
const labels: Record<Mode, string> = { ask: "逐次詢問", approve: "高風險時詢問", full: "YOLO" }

export default function AccessMode(props: { api: ProjectApi; projectID: string }) {
  return (
    <Show when={props.projectID} keyed>
      {(id) => <ProjectMode api={props.api} id={id} />}
    </Show>
  )
}

function ProjectMode(props: { api: ProjectApi; id: string }) {
  const [status, setStatus] = createSignal<ProjectAccessGetResponse>()
  const [ui, set] = createStore({ confirm: false, busy: false, error: "" })
  const path = "/project/" + encodeURIComponent(props.id) + "/access"
  const abort = new AbortController()
  let generation = 0

  async function refresh() {
    if (ui.busy) return
    const ticket = ++generation
    try {
      const next = await json<ProjectAccessGetResponse>(await props.api.request(path, { signal: abort.signal }))
      if (!abort.signal.aborted && generation === ticket) {
        setStatus(next)
        set("error", "")
      }
    } catch (err) {
      if (!abort.signal.aborted && generation === ticket) set("error", failure(err))
    }
  }

  async function save(mode: Mode) {
    const current = status()
    if (!current || ui.busy) return
    generation++
    set("busy", true)
    set("error", "")
    try {
      const result = await json<ProjectAccessGetResponse>(
        await props.api.request(path, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode, root: current.root }),
          signal: abort.signal,
        }),
      )
      if (!abort.signal.aborted) setStatus(result)
    } catch (err) {
      if (!abort.signal.aborted) set("error", failure(err))
    } finally {
      if (!abort.signal.aborted) {
        set("busy", false)
        set("confirm", false)
      }
    }
  }

  onMount(() => {
    void refresh()
    window.addEventListener("focus", refresh)
  })
  onCleanup(() => {
    abort.abort()
    window.removeEventListener("focus", refresh)
  })
  return (
    <div class="lite-access" data-testid="lite-access">
      <label>
        專案權限
        <select
          aria-label="專案權限"
          disabled={!status() || ui.busy || ui.confirm}
          value={status()?.requestedMode ?? ""}
          onFocus={() => void refresh()}
          onChange={(e) => {
            const mode = e.currentTarget.value
            e.currentTarget.value = status()?.requestedMode ?? ""
            if (mode === "full") set("confirm", true)
            else if (mode === "ask" || mode === "approve") void save(mode)
          }}
        >
          <option value="" disabled>
            讀取中…
          </option>
          <option value="ask">{labels.ask}</option>
          <option value="approve">{labels.approve}</option>
          <option value="full">{labels.full}</option>
        </select>
      </label>
      <Show when={ui.confirm}>
        <div class="lite-access-confirm" role="group" aria-label="確認 YOLO">
          <span>此專案會停用工具沙箱，自動執行一般工具。付費運算仍可能要求授權。</span>
          <button disabled={ui.busy} onClick={() => void save("full")}>
            啟用 YOLO
          </button>
          <button disabled={ui.busy} onClick={() => set("confirm", false)}>
            取消
          </button>
        </div>
      </Show>
      <Show when={status()}>
        {(current) => (
          <Show when={current().mode !== current().requestedMode}>
            <span role="status">受專案信任或管理政策限制，目前生效的是「{labels[current().mode]}」。</span>
          </Show>
        )}
      </Show>
      <Show when={ui.error}>
        <span role="alert" class="lite-warning">
          {ui.error} <button onClick={() => void refresh()}>重新讀取權限</button>
        </span>
      </Show>
    </div>
  )
}
