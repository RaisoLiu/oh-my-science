import { For, Show, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type { SettingsPanelId } from "@/components/settings/registry"
import type { ProjectRequest } from "@/utils/openscience-fetch"
import "./github-panel.css"

type Props = {
  request: ProjectRequest
  directory: string
  sessionID?: string
  onSettings?: (panel: SettingsPanelId, anchor?: string) => void
}
type Status = {
  branch: string
  head: string
  revision: string
  clean: boolean
  counts: { total: number }
  files: string[]
  github: { owner: string; name: string } | null
}
type Review = { id: string; repository: string; branch: string; commit: string; bot: string; directory: string }
type Issue = { number: number; title: string; body: string | null; url: string }
type Checks = { commit: string; total: number; checks: { name: string; conclusion: string | null; status: string }[] }
type Diff = { text: string; truncated: boolean }
type Pull = { number: number; url: string; draft: boolean }

function Panel(props: Props) {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const [state, set] = createStore({
    status: undefined as Status | undefined,
    diff: undefined as Diff | undefined,
    issues: undefined as Issue[] | undefined,
    checks: undefined as Checks | undefined,
    review: undefined as Review | undefined,
    pull: undefined as Pull | undefined,
    busy: "",
    error: "",
    notice: "",
    message: "",
    title: "",
    base: "main",
    origin: "",
    branch: "",
  })
  const repository = () => {
    const source = state.status?.github
    return source && source.owner + "/" + source.name
  }
  const api = async <T,>(path: string, body?: object): Promise<T> => {
    const response = await props.request(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
    if (!response.ok) {
      const text = await response.text()
      const error = (() => {
        try {
          const data = JSON.parse(text)
          return data?.error?.message || data?.message || data?.error
        } catch {
          return text
        }
      })()
      throw new Error(typeof error === "string" && error ? error : `HTTP ${response.status}`)
    }
    return response.json() as Promise<T>
  }
  const action = async (label: string, fn: () => Promise<void>) => {
    if (state.busy) return
    set({ busy: label, error: "", notice: "" })
    try {
      await fn()
    } catch (error) {
      if (!controller.signal.aborted) set("error", error instanceof Error ? error.message : String(error))
    } finally {
      set("busy", "")
    }
  }
  const display = (status: Status) =>
    set({ status, review: undefined, checks: undefined, issues: undefined, diff: undefined, pull: undefined })
  const refresh = async () => display(await api<Status>("/api/repo/status"))
  onMount(() => void action("讀取中", refresh))
  const publishPath = () => "/session/" + encodeURIComponent(props.sessionID ?? "") + "/github"
  return (
    <section class="lite-github" aria-label="GitHub 儲存庫">
      <header>
        <div class="gh-summary">
          <Show when={state.status}>
            {(status) => (
              <>
                <h2>{repository() || "本機儲存庫"}</h2>
                <div>
                  <code>{status().branch || "HEAD"}</code> <code>{status().head || "尚無提交"}</code>
                </div>
              </>
            )}
          </Show>
        </div>
        <button onClick={() => void action("更新中", refresh)} disabled={!!state.busy}>
          重新整理
        </button>
      </header>
      <Show when={props.onSettings}>
        {(open) => (
          <button type="button" onClick={() => open()("credentials", "github-app-credential")}>
            設定 GitHub App 憑證
          </button>
        )}
      </Show>
      <Show when={state.busy}>
        <p role="status">{state.busy}…</p>
      </Show>
      <Show when={state.error}>
        <p class="gh-error" role="alert">
          {state.error}
        </p>
      </Show>
      <Show when={state.notice}>
        <p role="status">{state.notice}</p>
      </Show>
      <Show when={!state.status && /not a git repository/i.test(state.error)}>
        <button
          disabled={!!state.busy}
          onClick={() =>
            void action("建立儲存庫", async () => {
              set("status", await api<Status>("/api/repo/init", {}))
            })
          }
        >
          在此專案建立 Git 儲存庫
        </button>
      </Show>
      <Show when={state.status}>
        {(status) => (
          <>
            <details open={!status().github}>
              <summary>設定儲存庫</summary>
              <label>
                GitHub 遠端網址
                <input
                  placeholder="https://github.com/owner/repo.git"
                  value={state.origin}
                  onInput={(e) => set("origin", e.currentTarget.value)}
                />
              </label>
              <button
                disabled={!!state.busy || !state.origin.trim()}
                onClick={() =>
                  void action("設定遠端", async () => {
                    display(await api<Status>("/api/repo/remote", { url: state.origin.trim() }))
                    set("origin", "")
                  })
                }
              >
                設定 origin
              </button>
              <label>
                新分支名稱
                <input
                  placeholder="feature/report"
                  value={state.branch}
                  onInput={(e) => set("branch", e.currentTarget.value)}
                />
              </label>
              <button
                disabled={!!state.busy || !state.branch.trim()}
                onClick={() =>
                  void action("建立分支", async () => {
                    display(await api<Status>("/api/repo/branch", { branch: state.branch.trim() }))
                    set("branch", "")
                  })
                }
              >
                建立並切換分支
              </button>
              <p>
                遠端操作使用 GitHub App。讀取需 Issues、Checks 權限，推送需 Contents 寫入權限，建立 PR 需 Pull requests
                寫入權限。
              </p>
            </details>
            <section>
              <h3>工作目錄</h3>
              <p>{status().clean ? "沒有待提交的變更" : status().counts.total + " 個變更"}</p>
              <Show when={!status().clean}>
                <ul class="gh-paths">
                  <For each={status().files}>
                    {(file) => (
                      <li>
                        <code>{file}</code>
                      </li>
                    )}
                  </For>
                </ul>
                <button
                  disabled={!!state.busy}
                  onClick={() => void action("讀取差異", async () => set("diff", await api<Diff>("/api/repo/diff")))}
                >
                  查看已追蹤檔案差異
                </button>
                <Show when={state.diff}>
                  {(value) => (
                    <pre>
                      {value().text || "沒有已追蹤檔案的差異"}
                      {value().truncated ? "\n…(預覽已截斷)" : ""}
                    </pre>
                  )}
                </Show>
                <label>
                  提交訊息
                  <input value={state.message} onInput={(e) => set("message", e.currentTarget.value)} />
                </label>
                <button
                  disabled={!!state.busy || !state.message.trim()}
                  onClick={() =>
                    void action("提交中", async () => {
                      const result = await api<{ committed: boolean }>("/api/repo/commit", {
                        message: state.message.trim(),
                      })
                      set({ message: "", notice: result.committed ? "已提交工作目錄變更。" : "沒有可提交的變更。" })
                      await refresh()
                    })
                  }
                >
                  提交全部變更
                </button>
              </Show>
            </section>
            <Show when={repository()}>
              <section>
                <h3>遠端儲存庫</h3>
                <div class="gh-actions">
                  <button
                    disabled={!!state.busy}
                    onClick={() =>
                      void action("讀取 issue", async () => set("issues", await api<Issue[]>("/api/repo/issues")))
                    }
                  >
                    讀取 issues
                  </button>
                  <button
                    disabled={!!state.busy || !status().revision}
                    onClick={() =>
                      void action("讀取檢查", async () => set("checks", await api<Checks>("/api/repo/checks")))
                    }
                  >
                    讀取 checks
                  </button>
                </div>
                <Show when={state.issues}>
                  {(issues) => (
                    <div class="gh-list">
                      <For each={issues()} fallback={<p>沒有顯示中的開放 issue。</p>}>
                        {(issue) => (
                          <details>
                            <summary>
                              #{issue.number} {issue.title}
                            </summary>
                            <p>{issue.body || "未提供說明。"}</p>
                            <a href={issue.url} target="_blank" rel="noreferrer">
                              在 GitHub 查看
                            </a>
                          </details>
                        )}
                      </For>
                    </div>
                  )}
                </Show>
                <Show when={state.checks}>
                  {(v) => (
                    <div class="gh-list">
                      <small>
                        {v().commit.slice(0, 7)} · {v().total} 項檢查
                      </small>
                      <For each={v().checks}>
                        {(check) => (
                          <p>
                            {check.name} · {check.conclusion || check.status}
                          </p>
                        )}
                      </For>
                    </div>
                  )}
                </Show>
              </section>
              <section>
                <h3>推送分支</h3>
                <Show when={props.sessionID} fallback={<p>開啟專案對話後即可審核和推送。</p>}>
                  <button
                    disabled={!!state.busy || !status().revision}
                    onClick={() =>
                      void action("核對推送目標", async () => {
                        set("review", undefined)
                        set("review", await api<Review>(publishPath() + "/review", {}))
                      })
                    }
                  >
                    核對推送版本
                  </button>
                  <Show when={state.review}>
                    {(review) => (
                      <div class="gh-confirm">
                        <p>
                          {review().repository} · {review().branch}
                          <br />
                          <code>{review().commit}</code>
                          <br />
                          {review().bot} · {review().directory}
                        </p>
                        <button
                          disabled={!!state.busy}
                          onClick={() =>
                            void action("推送中", async () => {
                              const approved = review()
                              const receipt = await api<{ commit: string }>(publishPath() + "/publish", {
                                id: approved.id,
                                commit: approved.commit,
                              })
                              await refresh()
                              set("notice", "已驗證遠端提交 " + receipt.commit.slice(0, 7))
                            })
                          }
                        >
                          確認推送此提交
                        </button>
                      </div>
                    )}
                  </Show>
                </Show>
              </section>
              <section>
                <h3>建立 draft PR</h3>
                <label>
                  目標分支
                  <input value={state.base} onInput={(e) => set("base", e.currentTarget.value)} />
                </label>
                <label>
                  PR 標題
                  <input value={state.title} onInput={(e) => set("title", e.currentTarget.value)} />
                </label>
                <p>
                  <code>
                    {status().branch} @ {status().head}
                  </code>{" "}
                  → <code>{state.base}</code>
                </p>
                <button
                  disabled={
                    !!state.busy ||
                    !status().revision ||
                    !state.title.trim() ||
                    !state.base.trim() ||
                    state.base.trim() === status().branch
                  }
                  onClick={() =>
                    void action("建立草稿", async () => {
                      const pull = await api<Pull>("/api/repo/draft", {
                        repository: repository(),
                        branch: status().branch,
                        commit: status().revision,
                        base: state.base.trim(),
                        title: state.title.trim(),
                      })
                      set("pull", pull)
                    })
                  }
                >
                  確認建立草稿 PR
                </button>
                <Show when={state.pull}>
                  {(pr) => (
                    <p>
                      <a href={pr().url} target="_blank" rel="noreferrer">
                        {pr().draft ? "Draft PR" : "PR"} #{pr().number}
                      </a>
                    </p>
                  )}
                </Show>
              </section>
            </Show>
          </>
        )}
      </Show>
    </section>
  )
}

export default function GithubPanel(props: Props) {
  return (
    <Show when={props.directory + "\n" + (props.sessionID ?? "")} keyed>
      {(_scope) => <Panel {...props} />}
    </Show>
  )
}
