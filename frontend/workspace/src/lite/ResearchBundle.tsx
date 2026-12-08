import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { downloadBlob } from "./download"
import { failure, type ProjectApi } from "./api"

export default function ResearchBundle(props: { api: ProjectApi; sessionID?: string }) {
  const [scope, setScope] = createSignal<"project" | "session">("project")
  const [folder, setFolder] = createSignal("")
  const [paths, setPaths] = createSignal<string[]>([])
  const [busy, setBusy] = createSignal(false)
  const [status, setStatus] = createSignal("")
  const [error, setError] = createSignal("")
  const [inspect, setInspect] = createSignal(false)
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const sessionID = () => (scope() === "session" ? props.sessionID : undefined)
  const [files, { refetch }] = createResource(
    () => [folder(), sessionID()] as const,
    async ([path, sessionID]) =>
      (
        await (
          await props.api.client()
        ).file.list({ path: path || ".", sessionID }, { throwOnError: true, signal: controller.signal })
      ).data,
  )
  const [audit, { refetch: review }] = createResource(
    inspect,
    async () =>
      (await (await props.api.client()).file.reproducibility({}, { throwOnError: true, signal: controller.signal }))
        .data,
  )
  const selected = createMemo(() => new Set(paths()))
  function toggle(path: string) {
    setPaths((current) => (current.includes(path) ? current.filter((item) => item !== path) : [...current, path]))
    setStatus("")
  }
  async function save() {
    if (busy()) return
    setBusy(true)
    setError("")
    setStatus("")
    try {
      const { researchBundle } = await import("./research-bundle")
      const bundle = await researchBundle(props.api, paths(), sessionID(), controller.signal)
      controller.signal.throwIfAborted()
      downloadBlob("research-bundle.zip", bundle)
      setStatus("Research files exported: " + paths().length)
    } catch (err) {
      if (!controller.signal.aborted) setError(failure(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Reproducibility and export">
      <div class="research-heading">
        <h3>Research archive</h3>
        <small>ZIP · SHA-256</small>
      </div>
      <p>
        Select data, code, environment files, and results. The archive includes each file’s provenance, project checks,
        and SHA256SUMS.
      </p>
      <fieldset disabled={busy()} class="research-file-picker">
        <legend>Choose files</legend>
        <label>
          File source{" "}
          <select
            value={scope()}
            onChange={(e) => {
              setScope(e.currentTarget.value === "project" ? "project" : "session")
              setFolder("")
              setPaths([])
              setStatus("")
              setError("")
            }}
          >
            <option value="project">Project files</option>
            <Show when={props.sessionID}>
              <option value="session">Conversation artifacts</option>
            </Show>
          </select>
        </label>
        <div class="research-actions">
          <small>/{folder()}</small>
          <Show when={folder()}>
            <button onClick={() => setFolder(folder().split("/").slice(0, -1).join("/"))}>Up one level</button>
          </Show>
          <button onClick={() => void refetch()}>Refresh</button>
        </div>
        <Show when={!files.error} fallback={<p role="alert">{failure(files.error)}</p>}>
          <ul class="research-files">
            <For each={files()} fallback={<li>{files.loading ? "Loading…" : "No files"}</li>}>
              {(file) => (
                <li>
                  <Show
                    when={file.type === "file"}
                    fallback={<button onClick={() => setFolder(file.path)}>{file.name} /</button>}
                  >
                    <label>
                      <input type="checkbox" checked={selected().has(file.path)} onChange={() => toggle(file.path)} />{" "}
                      {file.name}
                    </label>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <button disabled={!paths().length || busy()} onClick={() => void save()}>
          {busy() ? "Archiving…" : "Export research archive"} ({paths().length})
        </button>
      </fieldset>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={status()}>
        <p role="status">{status()}</p>
      </Show>
      <div class="research-heading">
        <h3>Project reproducibility</h3>
        <button onClick={() => (inspect() ? void review() : setInspect(true))}>Run checks</button>
      </div>
      <Show when={audit.error}>
        <p role="alert">{failure(audit.error)}</p>
      </Show>
      <Show when={audit.loading}>
        <p role="status">Checking…</p>
      </Show>
      <Show when={!audit.error && audit()}>
        {(report) => (
          <ul class="research-checks">
            <For each={report().checks}>
              {(check) => (
                <li>
                  <strong>{check.label}</strong>
                  <span>{{ pass: "Passed", warn: "Needs review", fail: "Failed" }[check.status]}</span>
                  <p>{check.detail}</p>
                </li>
              )}
            </For>
          </ul>
        )}
      </Show>
    </section>
  )
}
