import { For, Show, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { Project, SessionImportClaudeScienceResponse } from "@synsci/sdk/v2/client"
import { failure, projectApi, server } from "./api"

import "./science-migration.css"

export default function ScienceMigration(props: {
  projects: Project[]
  onOpen: (projectID: string, sessionID: string) => void
}) {
  const [s, set] = createStore({
    project: new URLSearchParams(location.search).get("project") ?? "",
    transcript: undefined as File | undefined,
    archive: undefined as File | undefined,
    files: [] as File[],
    busy: false,
    error: "",
    result: undefined as SessionImportClaudeScienceResponse | undefined,
  })
  const projects = createMemo(() => props.projects.filter((project) => !project.time.archived))
  const selected = () =>
    projects().find((project) => project.id === s.project) ?? (projects().length === 1 ? projects()[0] : undefined)
  const size = () => (s.transcript?.size ?? 0) + (s.archive?.size ?? 0) + s.files.reduce((n, f) => n + f.size, 0)
  async function copy() {
    const target = selected()
    if (!target || s.busy) return
    set({ busy: true, result: undefined, error: "" })
    try {
      const client = await projectApi(target).client()
      const { data } = await client.session.importClaudeScience(
        { transcript: s.transcript, archive: s.archive, files: s.files },
        { throwOnError: true },
      )
      set({ result: data, project: target.id })
    } catch (error) {
      set("error", failure(error))
    } finally {
      set("busy", false)
    }
  }
  function changed() {
    set({ result: undefined, error: "" })
  }
  return (
    <section class="lite-science-migration" aria-label="匯入 Claude Science">
      <h3>從 Claude Science 接續研究</h3>
      <p>
        在舊版對話選單用 Export session 下載 JSON，再用 Download artifacts 匯出產物
        ZIP。上傳檔案、舊版本及溯源程式碼可逐一下載後加入。{" "}
        <a href="https://claude.com/docs/claude-science/artifacts#download-your-work" target="_blank" rel="noreferrer">
          官方匯出說明
        </a>
      </p>
      <fieldset disabled={s.busy}>
        <label>
          目的專案
          <select
            aria-label="匯入目的專案"
            value={selected()?.id ?? ""}
            onChange={(e) => {
              set("project", e.currentTarget.value)
              changed()
            }}
          >
            <option value="" disabled>
              選擇目的專案
            </option>
            <For each={projects()}>
              {(project) => <option value={project.id}>{project.name || project.worktree}</option>}
            </For>
          </select>
        </label>
        <Show when={!projects().length}>
          <span>請先新增一個專案，再匯入檔案。</span>
        </Show>
        <label>
          對話 JSON
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              set("transcript", e.currentTarget.files?.[0])
              changed()
            }}
          />
        </label>
        <label>
          產物 ZIP
          <input
            type="file"
            accept=".zip,application/zip"
            onChange={(e) => {
              set("archive", e.currentTarget.files?.[0])
              changed()
            }}
          />
        </label>
        <label>
          其他研究檔案
          <input
            type="file"
            multiple
            onChange={(e) => {
              set("files", Array.from(e.currentTarget.files ?? []))
              changed()
            }}
          />
        </label>
      </fieldset>
      <p>
        目的伺服器 <code>{new URL(server).host}</code>。每次最多 64 MiB。原始 JSON
        會完整保留。可辨識的使用者與助理文字會成為對話。桌面程式的 orgs 資料庫格式尚未支援。
      </p>
      <Show when={size() > 64 * 1024 * 1024}>
        <p role="alert">選取的檔案超過 64 MiB，請分批匯入。</p>
      </Show>
      <button
        type="button"
        disabled={
          s.busy || !selected() || (!s.transcript && !s.archive && !s.files.length) || size() > 64 * 1024 * 1024
        }
        onClick={() => void copy()}
      >
        {s.busy ? "正在複製…" : "複製到專案"}
      </button>
      <Show when={s.error}>
        <p role="alert">{s.error}</p>
      </Show>
      <Show when={s.result}>
        {(result) => (
          <div role="status">
            <p>
              {result().reused ? "已找到相同的匯入副本" : "已建立研究對話"} · {result().turns} 則訊息 · {result().files}{" "}
              個檔案
            </p>
            <Show when={result().transcript && !result().turns}>
              <p>未辨識到對話欄位，完整 JSON 已存入對話產物，可作為後續研究的參考。</p>
            </Show>
            <Show when={result().unconverted > 0}>
              <p>{result().unconverted} 筆紀錄含有僅保存在原始 JSON 的內容。</p>
            </Show>
            <button type="button" onClick={() => props.onOpen(s.project, result().sessionID)}>
              繼續研究
            </button>
          </div>
        )}
      </Show>
    </section>
  )
}
