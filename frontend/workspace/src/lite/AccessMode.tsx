import { Show, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type { ProjectAccessGetResponse } from "@synsci/sdk/v2/client"
import { LiteIcon } from "@synsci/ui/lite-icon"
import { failure, json, type ProjectApi } from "./api"

type Mode = ProjectAccessGetResponse["mode"]
const labels: Record<Mode, string> = { ask: "Ask every time", approve: "Ask for high-risk actions", full: "YOLO" }
const compact: Record<Mode, string> = { ask: "Always ask", approve: "Ask on risk", full: "YOLO" }

export default function AccessMode(props: { api: ProjectApi; projectID: string }) {
  return (
    <Show when={props.projectID} keyed>
      {(id) => <ProjectMode api={props.api} id={id} />}
    </Show>
  )
}

function ProjectMode(props: { api: ProjectApi; id: string }) {
  const [status, setStatus] = createSignal<ProjectAccessGetResponse>()
  const [ui, set] = createStore({ busy: false, error: "" })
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
      if (!abort.signal.aborted) set("busy", false)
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
    <>
      <label class="lite-access" data-testid="lite-access" title="Project access">
        <span class="lite-access-label">Project access</span>
        <span class="lite-access-value" aria-hidden="true">
          <Show when={status()?.requestedMode} keyed fallback="Loading…">
            {(mode) => compact[mode]}
          </Show>
          <LiteIcon name="ChevronDown" />
        </span>
        <select
          aria-label="Project access"
          disabled={!status() || ui.busy}
          value={status()?.requestedMode ?? ""}
          onFocus={() => void refresh()}
          onChange={(e) => {
            const mode = e.currentTarget.value
            e.currentTarget.value = status()?.requestedMode ?? ""
            if (mode === "ask" || mode === "approve" || mode === "full") void save(mode)
          }}
        >
          <option value="" disabled>
            Loading…
          </option>
          <option value="ask">{labels.ask}</option>
          <option value="approve">{labels.approve}</option>
          <option value="full">{labels.full}</option>
        </select>
      </label>
      <Show when={status()}>
        {(current) => (
          <Show when={current().mode !== current().requestedMode}>
            <span class="lite-access-feedback" role="status">
              Project trust or an administrator policy sets effective access to {labels[current().mode]}.
            </span>
          </Show>
        )}
      </Show>
      <Show when={ui.error}>
        <span role="alert" class="lite-access-feedback lite-warning">
          {ui.error}{" "}
          <button type="button" onClick={() => void refresh()}>
            Reload permissions
          </button>
        </span>
      </Show>
    </>
  )
}
