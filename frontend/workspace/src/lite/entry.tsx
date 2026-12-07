import {
  createEffect,
  createMemo,
  ErrorBoundary,
  For,
  lazy,
  Match,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { render } from "solid-js/web"
import { createStore, reconcile } from "solid-js/store"
import type { Project, Session } from "@synsci/sdk/v2/client"
import { LiteIcon } from "@synsci/ui/lite-icon"
import { Identifier } from "@/utils/id"
import { projectHref } from "@/utils/project-route"
import {
  failure,
  globalProjects,
  createManagedProject,
  json,
  mainProfile,
  projectApi,
  setRoute,
  type MainProfile,
} from "./api"
const Thread = lazy(() => import("./Thread"))
import "./lite.css"

const panels = { files: "檔案", roles: "角色設定", rules: "技能與規則", github: "GitHub" } as const
type Panel = keyof typeof panels
const Files = lazy(() => import("./Files"))
const RoleSettings = lazy(() => import("./RoleSettings"))
const Rules = lazy(() => import("./RulesPanel"))
const GitHub = lazy(() => import("./GithubPanel"))

function App() {
  const [state, set] = createStore({
    projects: [] as Project[],
    projectID: "",
    sessionID: "",
    sessions: [] as Session[],
    recentLimit: 16,
    moreRecent: false,
    drafts: {} as Record<string, string>,
    error: "",
    status: "就緒",
    sending: false,
    loading: true,
    resolving: true,
    run: "",
    ack: "",
    projectForm: false,
    projectName: "",
    source: "",
    creating: false,
    submitAfterCreate: false,
    fileScope: "project" as "project" | "session",
    fileOwner: undefined as string | undefined,
    resolvingFile: false,
    panel: undefined as Panel | undefined,
    preview: undefined as string | undefined,
    mobileNav: false,
    profile: undefined as MainProfile | undefined,
  })
  const project = createMemo(() => state.projects.find((item) => item.id === state.projectID))
  const api = createMemo(() => {
    const p = project()
    return p && projectApi(p)
  })
  const session = createMemo(() => state.sessions.find((s) => s.id === state.sessionID))
  const full = () => {
    const p = project()
    return p ? projectHref(p, p.worktree, state.sessionID || undefined) : "/?workspace=classic"
  }
  const currentKey = () => `${state.projectID}:${state.sessionID || "new"}`
  const draft = () => state.drafts[currentKey()] ?? ""
  const setDraft = (v: string) => set("drafts", currentKey(), v)
  // The pending request survives reloads and is cleared when we have a server receipt.
  type Pending = { sessionID: string; messageID: string; text: string }
  const pending = new Map<string, Pending>()
  function pendingKey(pid: string, id: string) {
    return "openscience.lite.pending:" + pid + ":" + (id || "new")
  }
  function getPending(key: string): Pending | undefined {
    if (pending.has(key)) return pending.get(key)
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? "null")
      if (
        value &&
        typeof value.text === "string" &&
        typeof value.sessionID === "string" &&
        typeof value.messageID === "string"
      )
        return value
    } catch {}
  }
  function putPending(key: string, value?: Pending) {
    if (value) pending.set(key, value)
    else pending.delete(key)
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value))
      else sessionStorage.removeItem(key)
    } catch {}
  }
  let textarea!: HTMLTextAreaElement
  let transcript!: HTMLDivElement
  let follow = true
  let generation = 0
  let navigation = 0
  let fileTicket = 0
  async function roles() {
    const a = api()
    if (!a) return
    try {
      const role = await mainProfile(a.request)
      if (a === api()) set("profile", role)
    } catch {
      if (a === api()) set("profile", undefined)
    }
  }
  async function recent() {
    const a = api()
    if (!a) return []
    const limit = state.recentLimit
    const data = await json<Session[]>(await a.request("/session", undefined, { roots: true, limit }))
    if (a === api() && limit === state.recentLimit) {
      const active = session()
      const rows = active && !data.some((row) => row.id === active.id) ? [active, ...data] : data
      set("sessions", reconcile(rows))
      set("moreRecent", data.length === limit)
    }
    return data
  }
  function chooseSession(id: string, push = true) {
    navigation++
    fileTicket++
    set({
      fileScope: "project",
      fileOwner: undefined,
      resolvingFile: false,
      sessionID: id,
      run: "",
      status: "就緒",
      error: "",
      mobileNav: false,
      ack: "",
      preview: undefined,
    })
    const retry = getPending(pendingKey(state.projectID, id))
    if (retry && !draft()) setDraft(retry.text)
    follow = true
    setRoute(state.projectID, id || "new", push)
    textarea?.focus({ preventScroll: true })
  }
  async function chooseProject(id: string, preferred?: string, push = true) {
    navigation++
    const gen = ++generation
    const before = draft()
    const wasLoading = !state.projectID
    set({
      resolving: true,
      projectID: id,
      sessionID: "",
      sessions: [],
      recentLimit: 16,
      moreRecent: false,
      panel: undefined,
      profile: undefined,
      run: "",
      ack: "",
      status: "就緒",
      error: "",
      mobileNav: false,
    })
    if (wasLoading && before) {
      set("drafts", ":new", "")
      setDraft(before)
    }
    setRoute(id, preferred, push)
    void roles()
    try {
      if (preferred) {
        void recent().catch((err) => {
          if (gen === generation) set("error", failure(err))
        })
        if (preferred !== "new") {
          const row = await json<Session>(await api()!.request("/session/" + encodeURIComponent(preferred)))
          if (gen !== generation || row.projectID !== id) return
          set("sessions", (rows) => [row, ...rows.filter((other) => other.id !== row.id)])
        }
      }
      const list = preferred ? [] : await recent()
      if (gen !== generation) return
      const choice = preferred === "new" ? "" : preferred || list[0]?.id || ""
      const typed = draft()
      chooseSession(choice, false)
      if (typed && !draft()) setDraft(typed)
    } catch (err) {
      if (gen === generation) set("error", failure(err))
    } finally {
      if (gen === generation) set("resolving", false)
    }
  }
  async function load() {
    set("loading", true)
    try {
      const data = await globalProjects()
      const projects = data.filter((p) => !p.time.archived)
      set("projects", projects)
      const query = new URLSearchParams(location.search)
      const id = query.get("project")
      const target = projects.find((p) => p.id === id) ?? projects[0]
      if (target)
        await chooseProject(target.id, id === target.id ? (query.get("session") ?? undefined) : undefined, false)
      else set({ resolving: false })
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("loading", false)
    }
  }
  async function createProject() {
    if (state.creating || !state.projectName.trim()) return
    set({ creating: true, error: "" })
    try {
      const source = state.source.trim()
      const data = await createManagedProject(state.projectName.trim(), source)
      set("projects", (list) => [...list.filter((s) => s.id !== data.id), data])
      set({ projectForm: false, projectName: "", source: "" })
      const deliver = state.submitAfterCreate
      set("submitAfterCreate", false)
      await chooseProject(data.id, "new")
      if (deliver && state.projectID === data.id && draft().trim()) await send()
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("creating", false)
    }
  }
  async function send() {
    const text = draft().trim()
    const a = api()
    if (!text || state.resolving || state.sending || state.run) return
    if (!a) {
      set({ submitAfterCreate: true, projectForm: true })
      return
    }
    const route = navigation
    const pid = state.projectID
    const key = currentKey()
    const initial = state.sessionID
    const originalKey = pendingKey(pid, initial)
    const saved = getPending(originalKey)
    const attempt =
      saved?.text === text
        ? saved
        : { sessionID: initial || Identifier.descending("session"), messageID: Identifier.ascending("message"), text }
    const id = attempt.sessionID
    putPending(originalKey, attempt)
    const canonicalKey = pendingKey(pid, id)
    putPending(canonicalKey, attempt)
    set({ sending: true, error: "", status: "正在送出", ack: text })
    try {
      if (!initial) {
        const row = (
          await (
            await a.client()
          ).session.create({ id, workspace: "project", title: text.slice(0, 76) }, { throwOnError: true })
        ).data
        if (route === navigation && pid === state.projectID && !state.sessionID) {
          set("sessions", (list) => [row, ...list.filter((item) => item.id !== id)])
          set("sessionID", id)
          setRoute(pid, id)
        }
      }
      const { messageID } = attempt
      const res = await a.request("/runtime/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionID: id,
          requestID: messageID,
          messageID,
          effort: "normal",
          lite: true,
          parts: [{ type: "text", text }],
        }),
      })
      const receipt = await json<{ runID: string }>(res)
      putPending(originalKey)
      putPending(canonicalKey)
      if (getPending(pendingKey(pid, ""))?.messageID === messageID) putPending(pendingKey(pid, ""))
      if ((state.drafts[key] ?? "").trim() === text) set("drafts", key, "")
      if ((state.drafts[pid + ":" + id] ?? "").trim() === text) set("drafts", pid + ":" + id, "")
      if (pid === state.projectID && id === state.sessionID) {
        set({ run: receipt.runID, status: "已接單", ack: "" })
        void a
          .client()
          .then((client) => client.runtime.snapshot({ sessionID: id }, { throwOnError: true }))
          .then(({ data }) => {
            const run = data.runs.find((r) => r.runID === receipt.runID)
            if (
              run &&
              pid === state.projectID &&
              id === state.sessionID &&
              state.run === run.runID &&
              !["accepted", "running"].includes(run.state)
            ) {
              set({
                run: "",
                status: run.state === "completed" ? "已完成" : run.state === "cancelled" ? "已停止" : "執行中斷",
              })
            }
          })
          .catch(() => undefined)
      }
    } catch (err) {
      if (route === navigation && pid === state.projectID) {
        set({ error: failure(err), status: "送出狀態待確認", ack: "" })
        if (state.sessionID === id) set("drafts", currentKey(), text)
      }
    } finally {
      set("sending", false)
    }
  }
  async function stop() {
    const a = api(),
      id = state.sessionID,
      runID = state.run
    if (!a || !id || !runID) return
    try {
      await (await a.client()).runtime.cancel({ sessionID: id, runID }, { throwOnError: true })
      if (id === state.sessionID) set("status", "正在停止")
    } catch (err) {
      set("error", failure(err))
    }
  }
  function openPanel(panel: Panel) {
    fileTicket++
    set({ panel, mobileNav: false, resolvingFile: false })
    if (panel === "files") set({ preview: undefined, fileScope: "project", fileOwner: undefined })
  }
  async function openFile(path: string, owner: string) {
    const current = api()
    if (!current) return
    const ticket = ++fileTicket
    set({ panel: "files", resolvingFile: true, mobileNav: false, error: "" })
    try {
      const response = await current.request("/file/resolve", undefined, { path, sessionID: owner })
      const file = await json<{ path: string | null; scope: "session" | "project" | null }>(response)
      if (ticket !== fileTicket || current !== api() || state.panel !== "files") return
      if (!file.path || !file.scope) throw new Error("找不到檔案，或此對話沒有讀取權限。")
      set({ preview: file.path, fileScope: file.scope, fileOwner: owner })
    } catch (err) {
      if (ticket === fileTicket && current === api()) set("error", failure(err))
    } finally {
      if (ticket === fileTicket) set("resolvingFile", false)
    }
  }
  onMount(() => {
    textarea.focus({ preventScroll: true })
    void load()
    function restoreLocation() {
      const params = new URLSearchParams(location.search)
      const projectID = params.get("project")
      const sessionID = params.get("session")
      if (
        projectID === state.projectID &&
        sessionID &&
        (sessionID === "new" || state.sessions.some((s) => s.id === sessionID))
      ) {
        chooseSession(sessionID === "new" ? "" : sessionID, false)
      } else void load()
    }
    window.addEventListener("popstate", restoreLocation)
    window.addEventListener("openscience:lite-roles", roles)
    const observer = new MutationObserver(() => {
      if (follow && transcript) transcript.scrollTop = transcript.scrollHeight
    })
    observer.observe(transcript, { childList: true, subtree: true, characterData: true })
    onCleanup(() => {
      observer.disconnect()
      window.removeEventListener("popstate", restoreLocation)
      window.removeEventListener("openscience:lite-roles", roles)
    })
  })
  createEffect(() => {
    document.title = `${session()?.title || "研究工作區"} · OpenScience Lite`
  })
  return (
    <div class="lite-shell" classList={{ "panel-open": !!state.panel, "nav-open": state.mobileNav }}>
      <aside class="lite-nav" aria-label="工作區導覽">
        <div class="lite-brand">
          <span class="lite-brand-mark" aria-hidden="true" />
          <span>OpenScience</span>
          <small>Lite</small>
          <button class="lite-mobile-close" onClick={() => set("mobileNav", false)} aria-label="關閉導覽">
            <LiteIcon name="X" />
          </button>
        </div>
        <div class="lite-project-wrap">
          <LiteIcon name="Folder" />
          <select
            aria-label="選擇專案"
            value={state.projectID}
            disabled={state.sending}
            onChange={(e) => void chooseProject(e.currentTarget.value)}
          >
            <Show when={!state.projects.length}>
              <option value="">選擇專案</option>
            </Show>
            <For each={state.projects}>
              {(p) => <option value={p.id}>{p.name || p.worktree.split("/").pop()}</option>}
            </For>
          </select>
          <LiteIcon name="ChevronDown" />
        </div>
        <button
          class="lite-new"
          onClick={() => chooseSession("")}
          disabled={state.resolving || state.sending || !project()}
        >
          <LiteIcon name="Plus" /> 新對話
        </button>
        <h2 class="lite-nav-label">最近對話</h2>
        <div class="lite-recents">
          <For each={state.sessions} fallback={<p class="lite-nav-empty">尚無對話</p>}>
            {(s) => (
              <button
                disabled={state.sending}
                class="lite-nav-row"
                aria-current={s.id === state.sessionID ? "page" : undefined}
                onClick={() => chooseSession(s.id)}
              >
                <LiteIcon name="MessageSquare" />
                <span>{s.title}</span>
              </button>
            )}
          </For>
          <Show when={state.moreRecent}>
            <button
              class="lite-nav-row"
              onClick={() => {
                set("recentLimit", (limit) => limit + 16)
                void recent().catch((err) => set("error", failure(err)))
              }}
            >
              載入更多對話
            </button>
          </Show>
        </div>
        <div class="lite-nav-tools">
          <h2 class="lite-nav-label">專案工具</h2>
          <button class="lite-nav-row" aria-pressed={state.panel === "files"} onClick={() => openPanel("files")}>
            <LiteIcon name="Folder" />
            檔案
          </button>
          <button class="lite-nav-row" aria-pressed={state.panel === "roles"} onClick={() => openPanel("roles")}>
            <LiteIcon name="Cpu" />
            角色設定
          </button>
          <button class="lite-nav-row" aria-pressed={state.panel === "rules"} onClick={() => openPanel("rules")}>
            <LiteIcon name="BookOpen" />
            技能與規則
          </button>
          <button class="lite-nav-row" aria-pressed={state.panel === "github"} onClick={() => openPanel("github")}>
            <LiteIcon name="Link" />
            GitHub
          </button>
        </div>
        <footer>
          <button
            class="lite-nav-row"
            onClick={() => {
              set({ projectForm: true, submitAfterCreate: false })
              set("mobileNav", false)
            }}
          >
            <LiteIcon name="Plus" />
            建立專案
          </button>
          <a class="lite-nav-row" href={full()}>
            <LiteIcon name="LayoutGrid" />
            完整工作區 <span aria-hidden="true">↗</span>
          </a>
        </footer>
      </aside>
      <main class="lite-main">
        <div class="lite-top">
          <button class="lite-mobile-menu" onClick={() => set("mobileNav", true)} aria-label="開啟導覽">
            ☰
          </button>
          <span class="lite-breadcrumb">
            <LiteIcon name="Folder" />
            {project()?.name || "工作區"} <i>/</i> 主對話
          </span>
          <span class="lite-state" data-testid="lite-status" role="status">
            <b classList={{ busy: state.sending || !!state.run }} />
            {state.sending ? "正在送出" : state.status}
          </span>
        </div>
        <div class="lite-heading">
          <div>
            <span class="lite-context">研究工作區</span>
            <h1>{session()?.title || "新對話"}</h1>
          </div>
          <button class="lite-roles-shortcut" title="配置角色與模型" onClick={() => openPanel("roles")}>
            <LiteIcon name="Settings" />
            模型
          </button>
        </div>
        <div
          class="lite-scroll"
          ref={transcript}
          onScroll={() => {
            follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90
          }}
        >
          <Show when={state.error}>
            <p role="alert" class="lite-warning">
              {state.error} <button onClick={() => void load()}>重新連線</button>
            </p>
          </Show>
          <Show
            when={state.sessionID && api()}
            fallback={
              <div class="lite-empty">
                <div class="lite-empty-mark" aria-hidden="true" />
                <h2>今天要研究什麼？</h2>
                <p>在主對話提問，或開啟專案檔案繼續工作。</p>
                <div>
                  <button onClick={() => openPanel("files")}>
                    <LiteIcon name="Folder" />
                    瀏覽檔案 <LiteIcon name="ArrowRight" />
                  </button>
                  <button onClick={() => openPanel("roles")}>
                    <LiteIcon name="Cpu" />
                    配置研究團隊 <LiteIcon name="ArrowRight" />
                  </button>
                </div>
              </div>
            }
          >
            <Show when={state.sessionID} keyed>
              {(id) => (
                <Thread
                  api={api()!}
                  project={state.projectID}
                  directory={project()!.worktree}
                  sessionID={id}
                  full={full()}
                  onFile={openFile}
                  onState={(v) => {
                    if (id === state.sessionID) set("status", v)
                  }}
                  onRun={(v) => {
                    if (id === state.sessionID) set("run", v || "")
                  }}
                  onChange={() => void recent().catch(() => undefined)}
                />
              )}
            </Show>
          </Show>
          <Show when={state.ack}>
            <p class="lite-ack" role="status">
              正在送出 · {state.ack}
            </p>
          </Show>
        </div>
        <div class="lite-composer-wrap">
          <form
            class="lite-composer"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <textarea
              aria-label="訊息"
              placeholder="輸入訊息，或說明你要完成的任務…"
              ref={textarea}
              rows={2}
              value={draft()}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div class="lite-compose-actions">
              <button type="button" class="lite-model" onClick={() => openPanel("roles")}>
                <LiteIcon name="Cpu" />
                {state.profile?.modelID || "主對話模型"}
                <Show when={state.profile?.variant}> · {state.profile!.variant}</Show>
                <LiteIcon name="ChevronDown" />
              </button>
              <span>Shift + Enter 換行</span>
              <Show
                when={state.run && !state.sending}
                fallback={
                  <button
                    class="lite-send"
                    aria-label="送出"
                    type="submit"
                    disabled={!draft().trim() || state.sending || state.resolving}
                  >
                    <LiteIcon name="ArrowUp" />
                  </button>
                }
              >
                <button type="button" class="lite-send" aria-label="停止" onClick={() => void stop()}>
                  ■
                </button>
              </Show>
            </div>
          </form>
        </div>
      </main>
      <Show when={state.panel}>
        {(panel) => (
          <aside class="lite-drawer" aria-label={panels[panel()]}>
            <header>
              <h2>{panels[panel()]}</h2>
              <button aria-label="關閉面板" onClick={() => set("panel", undefined)}>
                <LiteIcon name="X" />
              </button>
            </header>
            <div class="lite-drawer-body">
              <Show when={api()} fallback={<p>請先建立或選擇專案。</p>}>
                {(a) => (
                  <ErrorBoundary
                    fallback={(err, reset) => (
                      <p role="alert" class="lite-warning">
                        {failure(err)} <button onClick={reset}>重試</button>
                      </p>
                    )}
                  >
                    <Suspense fallback={<p>載入中…</p>}>
                      <Switch>
                        <Match when={panel() === "files"}>
                          <Show when={!state.resolvingFile} fallback={<p>正在開啟檔案…</p>}>
                            <Files
                              api={a()}
                              directory={project()!.worktree}
                              sessionID={state.fileOwner || state.sessionID || undefined}
                              scope={state.fileScope}
                              onScope={(scope) => set({ fileScope: scope, fileOwner: undefined })}
                              path={state.preview}
                              onOpen={(p) => set("preview", p)}
                            />
                          </Show>
                        </Match>
                        <Match when={panel() === "roles"}>
                          <RoleSettings
                            request={a().request}
                            directory={project()!.worktree}
                            sessionID={state.sessionID || undefined}
                            onRunning={(id) => {
                              if (id !== state.sessionID) chooseSession(id)
                              set("panel", undefined)
                            }}
                          />
                        </Match>
                        <Match when={panel() === "rules"}>
                          <Rules request={a().request} directory={project()!.worktree} />
                        </Match>
                        <Match when={panel() === "github"}>
                          <GitHub
                            request={a().request}
                            directory={project()!.worktree}
                            sessionID={state.sessionID || undefined}
                          />
                        </Match>
                      </Switch>
                    </Suspense>
                  </ErrorBoundary>
                )}
              </Show>
            </div>
          </aside>
        )}
      </Show>
      <Show when={state.projectForm}>
        <div class="lite-backdrop">
          <form
            class="lite-project-form"
            aria-label="建立專案"
            onSubmit={(e) => {
              e.preventDefault()
              void createProject()
            }}
          >
            <header>
              <h2>建立專案</h2>
              <button
                type="button"
                aria-label="關閉"
                onClick={() => {
                  set({ projectForm: false, submitAfterCreate: false })
                  textarea.focus()
                }}
              >
                <LiteIcon name="X" />
              </button>
            </header>
            <label>
              專案名稱
              <input
                required
                autofocus
                value={state.projectName}
                onInput={(e) => set("projectName", e.currentTarget.value)}
              />
            </label>
            <label>
              來源資料夾（選填）
              <input
                placeholder="/path/to/project"
                value={state.source}
                onInput={(e) => set("source", e.currentTarget.value)}
              />
            </label>
            <Show when={state.error}>
              <p role="alert">{state.error}</p>
            </Show>
            <button class="lite-new" type="submit" disabled={state.creating}>
              {state.creating ? "建立中…" : state.submitAfterCreate ? "建立並送出" : "建立"}
            </button>
          </form>
        </div>
      </Show>
    </div>
  )
}
document.documentElement.lang = "zh-Hant"
render(() => <App />, document.getElementById("root")!)
