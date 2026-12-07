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
      setStatus("已匯出 " + paths().length + " 個研究檔案。")
    } catch (err) {
      if (!controller.signal.aborted) setError(failure(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="重現與匯出">
      <div class="research-heading">
        <h3>研究封存包</h3>
        <small>ZIP · SHA-256</small>
      </div>
      <p>選取資料、程式、環境檔及成果。封存包會附上各檔案的來源紀錄、專案檢查結果與 SHA256SUMS。</p>
      <fieldset disabled={busy()} class="research-file-picker">
        <legend>選擇檔案</legend>
        <label>
          檔案來源{" "}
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
            <option value="project">專案檔案</option>
            <Show when={props.sessionID}>
              <option value="session">對話產物</option>
            </Show>
          </select>
        </label>
        <div class="research-actions">
          <small>/{folder()}</small>
          <Show when={folder()}>
            <button onClick={() => setFolder(folder().split("/").slice(0, -1).join("/"))}>上一層</button>
          </Show>
          <button onClick={() => void refetch()}>重新整理</button>
        </div>
        <Show when={!files.error} fallback={<p role="alert">{failure(files.error)}</p>}>
          <ul class="research-files">
            <For each={files()} fallback={<li>{files.loading ? "載入中…" : "沒有檔案"}</li>}>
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
          {busy() ? "封存中…" : "匯出研究包"}（{paths().length}）
        </button>
      </fieldset>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={status()}>
        <p role="status">{status()}</p>
      </Show>
      <div class="research-heading">
        <h3>專案重現性</h3>
        <button onClick={() => (inspect() ? void review() : setInspect(true))}>執行檢查</button>
      </div>
      <Show when={audit.error}>
        <p role="alert">{failure(audit.error)}</p>
      </Show>
      <Show when={audit.loading}>
        <p role="status">檢查中…</p>
      </Show>
      <Show when={!audit.error && audit()}>
        {(report) => (
          <ul class="research-checks">
            <For each={report().checks}>
              {(check) => (
                <li>
                  <strong>{check.label}</strong>
                  <span>{{ pass: "通過", warn: "需檢查", fail: "未通過" }[check.status]}</span>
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
