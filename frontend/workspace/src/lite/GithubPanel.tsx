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
  onMount(() => void action("Loading", refresh))
  const publishPath = () => "/session/" + encodeURIComponent(props.sessionID ?? "") + "/github"
  return (
    <section class="lite-github" aria-label="GitHub repository">
      <header>
        <div class="gh-summary">
          <Show when={state.status}>
            {(status) => (
              <>
                <h2>{repository() || "Local repository"}</h2>
                <div>
                  <code>{status().branch || "HEAD"}</code> <code>{status().head || "No commits yet"}</code>
                </div>
              </>
            )}
          </Show>
        </div>
        <button onClick={() => void action("Refreshing", refresh)} disabled={!!state.busy}>
          Refresh
        </button>
      </header>
      <Show when={props.onSettings}>
        {(open) => (
          <button type="button" onClick={() => open()("credentials", "github-app-credential")}>
            Configure GitHub App credentials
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
            void action("Creating repository", async () => {
              set("status", await api<Status>("/api/repo/init", {}))
            })
          }
        >
          Create a Git repository in this project
        </button>
      </Show>
      <Show when={state.status}>
        {(status) => (
          <>
            <details open={!status().github}>
              <summary>Repository settings</summary>
              <label>
                GitHub remote URL
                <input
                  placeholder="https://github.com/owner/repo.git"
                  value={state.origin}
                  onInput={(e) => set("origin", e.currentTarget.value)}
                />
              </label>
              <button
                disabled={!!state.busy || !state.origin.trim()}
                onClick={() =>
                  void action("Configuring remote", async () => {
                    display(await api<Status>("/api/repo/remote", { url: state.origin.trim() }))
                    set("origin", "")
                  })
                }
              >
                Set origin
              </button>
              <label>
                New branch name
                <input
                  placeholder="feature/report"
                  value={state.branch}
                  onInput={(e) => set("branch", e.currentTarget.value)}
                />
              </label>
              <button
                disabled={!!state.busy || !state.branch.trim()}
                onClick={() =>
                  void action("Creating branch", async () => {
                    display(await api<Status>("/api/repo/branch", { branch: state.branch.trim() }))
                    set("branch", "")
                  })
                }
              >
                Create and switch to branch
              </button>
              <p>
                Remote operations use a GitHub App. It needs read access to Issues and Checks, write access to Contents
                for pushes, and write access to Pull requests to create a pull request.
              </p>
            </details>
            <section>
              <h3>Working tree</h3>
              <p>{status().clean ? "Working tree clean" : "Changes: " + status().counts.total}</p>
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
                  onClick={() =>
                    void action("Loading diff", async () => set("diff", await api<Diff>("/api/repo/diff")))
                  }
                >
                  View tracked file changes
                </button>
                <Show when={state.diff}>
                  {(value) => (
                    <pre>
                      {value().text || "No tracked file changes"}
                      {value().truncated ? "\n…(preview truncated)" : ""}
                    </pre>
                  )}
                </Show>
                <label>
                  Commit message
                  <input value={state.message} onInput={(e) => set("message", e.currentTarget.value)} />
                </label>
                <button
                  disabled={!!state.busy || !state.message.trim()}
                  onClick={() =>
                    void action("Committing", async () => {
                      const result = await api<{ committed: boolean }>("/api/repo/commit", {
                        message: state.message.trim(),
                      })
                      set({
                        message: "",
                        notice: result.committed ? "Committed working tree changes." : "No changes to commit.",
                      })
                      await refresh()
                    })
                  }
                >
                  Commit all changes
                </button>
              </Show>
            </section>
            <Show when={repository()}>
              <section>
                <h3>Remote repository</h3>
                <div class="gh-actions">
                  <button
                    disabled={!!state.busy}
                    onClick={() =>
                      void action("Loading issues", async () => set("issues", await api<Issue[]>("/api/repo/issues")))
                    }
                  >
                    Load issues
                  </button>
                  <button
                    disabled={!!state.busy || !status().revision}
                    onClick={() =>
                      void action("Loading checks", async () => set("checks", await api<Checks>("/api/repo/checks")))
                    }
                  >
                    Load checks
                  </button>
                </div>
                <Show when={state.issues}>
                  {(issues) => (
                    <div class="gh-list">
                      <For each={issues()} fallback={<p>No open issues to display.</p>}>
                        {(issue) => (
                          <details>
                            <summary>
                              #{issue.number} {issue.title}
                            </summary>
                            <p>{issue.body || "No description provided."}</p>
                            <a href={issue.url} target="_blank" rel="noreferrer">
                              View on GitHub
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
                        {v().commit.slice(0, 7)} · Checks: {v().total}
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
                <h3>Push branch</h3>
                <Show when={props.sessionID} fallback={<p>Open a project conversation to review and push changes.</p>}>
                  <button
                    disabled={!!state.busy || !status().revision}
                    onClick={() =>
                      void action("Checking push target", async () => {
                        set("review", undefined)
                        set("review", await api<Review>(publishPath() + "/review", {}))
                      })
                    }
                  >
                    Review commit to push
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
                            void action("Pushing", async () => {
                              const approved = review()
                              const receipt = await api<{ commit: string }>(publishPath() + "/publish", {
                                id: approved.id,
                                commit: approved.commit,
                              })
                              await refresh()
                              set("notice", "Verified remote commit " + receipt.commit.slice(0, 7))
                            })
                          }
                        >
                          Confirm push
                        </button>
                      </div>
                    )}
                  </Show>
                </Show>
              </section>
              <section>
                <h3>Create a draft pull request</h3>
                <label>
                  Base branch
                  <input value={state.base} onInput={(e) => set("base", e.currentTarget.value)} />
                </label>
                <label>
                  PR title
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
                    void action("Creating draft", async () => {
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
                  Confirm draft pull request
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
