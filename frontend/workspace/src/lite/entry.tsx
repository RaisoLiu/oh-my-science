import {
  createEffect,
  createMemo,
  ErrorBoundary,
  For,
  lazy,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { render } from "solid-js/web"
import { createStore, reconcile } from "solid-js/store"
import type { Project, Session } from "@synsci/sdk/v2/client"
import { LiteIcon, type LiteIconName } from "@synsci/ui/lite-icon"
import { createSessionTabs } from "@/atlas/store/sessionTabs"
import { Identifier } from "@/utils/id"
import { draftMessage, isConversationDraft, type ConversationDraft } from "./quote-draft"
import type { SettingsPanelId } from "@/components/settings/registry"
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
const TabStrip = lazy(() => import("@/pages/session-tabs").then((m) => ({ default: m.SessionTabStrip })))
const Thread = lazy(() => import("./Thread"))
const QuoteNotes = lazy(() => import("./QuoteNotes"))
const DraftNotes = lazy(() => import("./DraftNotes"))
import { conversationIcon } from "./conversation-icon"
import { idleRate, type RateDisplay } from "./throughput"
import "./lite.css"
import "./speed.css"

const panels = {
  files: "Files",
  roles: "Roles",
  rules: "Skills and rules",
  github: "GitHub",
  tools: "Workbench",
  settings: "Settings",
  projects: "Project manager",
  research: "Research",
} as const
type Panel = keyof typeof panels
const toolPanels = ["research", "tools", "files", "roles", "rules", "github"] as const
const toolIcons = {
  research: "FlaskConical",
  tools: "LayoutGrid",
  files: "Folder",
  roles: "Cpu",
  rules: "BookOpen",
  github: "GitPullRequest",
} satisfies Record<(typeof toolPanels)[number], LiteIconName>
const Files = lazy(() => import("./Files"))
const FilesDivider = lazy(() => import("./FilesDivider"))
const RoleSettings = lazy(() => import("./RoleSettings"))
const Rules = lazy(() => import("./RulesPanel"))
const GitHub = lazy(() => import("./GithubPanel"))

const Research = lazy(() => import("./Research"))
const Workspace = lazy(() => import("./Workspace"))
const AccessMode = lazy(() => import("./AccessMode"))

function App() {
  const [state, set] = createStore({
    projects: [] as Project[],
    projectID: "",
    sessionID: "",
    sessions: [] as Session[],
    recentLimit: 16,
    moreRecent: false,
    drafts: {} as Record<string, ConversationDraft>,
    error: "",
    status: "Ready",
    workersOpen: false,
    rate: idleRate as RateDisplay,
    sending: false,
    loading: true,
    resolving: true,
    run: "",
    runMessageID: "",
    phase: "Thinking",
    settingsPanel: undefined as SettingsPanelId | undefined,
    settingsAnchor: undefined as string | undefined,
    ack: "",
    projectForm: false,
    projectName: "",
    source: "",
    creating: false,
    submitAfterCreate: false,
    fileScope: "project" as "project" | "session",
    filesWidth: 0,
    fileOwner: undefined as string | undefined,
    resolvingFile: false,
    panel: undefined as Panel | undefined,
    preview: undefined as string | undefined,
    mobileNav: false,
    navHovered: false,
    profile: undefined as MainProfile | undefined,
  })
  const tabs = createSessionTabs()
  const project = createMemo(() => state.projects.find((item) => item.id === state.projectID))
  const api = createMemo(() => {
    const p = project()
    return p && projectApi(p)
  })
  const session = createMemo(() => state.sessions.find((s) => s.id === state.sessionID))
  const conversationTitle = () => session()?.title || "New conversation"
  const advanced = () => {
    const panel = state.panel
    return panel === "settings" || panel === "projects" || panel === "tools" ? panel : undefined
  }
  function openSettings(settingsPanel?: SettingsPanelId, settingsAnchor?: string) {
    set({ settingsPanel, settingsAnchor })
    openPanel("settings")
  }
  async function refreshProjects() {
    const projects = (await globalProjects()).filter((p) => !p.time.archived)
    set("projects", reconcile(projects))
    if (state.projectID && !project()) {
      if (projects[0]) await chooseProject(projects[0].id)
      else {
        set({
          projectID: "",
          sessions: [],
          sessionID: "",
          run: "",
          ack: "",
          status: "Ready",
          rate: idleRate,
          profile: undefined,
          resolving: false,
        })
        setRoute(undefined, undefined, false)
      }
    }
  }
  async function openWorkspaceSession(id: string, session?: string) {
    if (!state.projects.some((p) => p.id === id)) await refreshProjects()
    if (id !== state.projectID) await chooseProject(id, session || "new")
    else if (session !== state.sessionID) chooseSession(session || "")
    if (state.panel === "projects") set("panel", undefined)
    void recent().catch((err) => set("error", failure(err)))
  }
  const openTabs = createMemo(() =>
    tabs.tabs().flatMap((id) => {
      const row = state.sessions.find((item) => item.id === id && !item.time.archived)
      return row
        ? [
            {
              id,
              title: row.title,
              working: id === state.sessionID && !!state.run,
              dirty: hasContent(state.drafts[state.projectID + ":" + id]),
              unread: tabs.unread(id, row.time.updated),
            },
          ]
        : []
    }),
  )
  const currentKey = () => `${state.projectID}:${state.sessionID || "new"}`
  const emptyDraft: ConversationDraft = { text: "", notes: [] }
  const draft = () => state.drafts[currentKey()] ?? emptyDraft
  function hasContent(value: ConversationDraft | undefined) {
    return !!value && (!!value.text.trim() || value.notes.length > 0)
  }
  const setDraft = (text: string) => set("drafts", currentKey(), { text, notes: draft().notes })
  // The pending request survives reloads and is cleared when we have a server receipt.
  type Pending = { sessionID: string; messageID: string; text: string; draft?: ConversationDraft }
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
        return {
          sessionID: value.sessionID,
          messageID: value.messageID,
          text: value.text,
          ...(isConversationDraft(value.draft) && { draft: value.draft }),
        }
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
  let shell!: HTMLDivElement
  let drawerHeading!: HTMLDivElement
  let workersTrigger!: HTMLButtonElement
  let workersPanel!: HTMLElement
  let workersList!: HTMLDivElement
  let conversation!: HTMLElement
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
    const data = await json<Session[]>(
      await a.request("/session", undefined, { roots: true, archive: "active", limit }),
    )
    data.sort((a, b) => (b.time.pinned || 0) - (a.time.pinned || 0) || b.time.updated - a.time.updated)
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
      runMessageID: "",
      phase: "Thinking",
      status: "Ready",
      rate: idleRate,
      error: "",
      navHovered: false,
      mobileNav: false,
      ack: "",
      preview: undefined,
    })
    if (id) {
      tabs.open(id)
      tabs.markRead(id, Date.now())
    }
    const retry = getPending(pendingKey(state.projectID, id))
    if (retry && !hasContent(draft()))
      set("drafts", currentKey(), retry.draft ? structuredClone(retry.draft) : { text: retry.text, notes: [] })
    follow = true
    setRoute(state.projectID, id || "new", push)
    textarea?.focus({ preventScroll: true })
  }
  async function chooseProject(id: string, preferred?: string, push = true) {
    navigation++
    tabs.activateProject(id)
    const gen = ++generation
    const before = draft().text
    const wasLoading = !state.projectID
    set({
      resolving: true,
      projectID: id,
      sessionID: "",
      sessions: [],
      recentLimit: 16,
      moreRecent: false,
      ...(push ? { panel: undefined } : {}),
      profile: undefined,
      run: "",
      runMessageID: "",
      phase: "Thinking",
      ack: "",
      status: "Ready",
      rate: idleRate,
      error: "",
      navHovered: false,
      mobileNav: false,
    })
    if (wasLoading && before) {
      set("drafts", ":new", { text: "", notes: [] })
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
      const typed = draft().text
      chooseSession(choice, false)
      if (typed && !hasContent(draft())) setDraft(typed)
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
      else
        set({
          projectID: "",
          sessionID: "",
          sessions: [],
          resolving: false,
          run: "",
          ack: "",
          status: "Ready",
          rate: idleRate,
          profile: undefined,
        })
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
      if (deliver && state.projectID === data.id && hasContent(draft())) await send()
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("creating", false)
    }
  }
  async function send() {
    const submitted = { text: draft().text, notes: draft().notes.map((note) => ({ ...note })) }
    const text = draftMessage(submitted)
    const a = api()
    if (!text || state.resolving || state.sending) return
    if (!a) {
      set({ submitAfterCreate: true, projectForm: true })
      return
    }
    const route = navigation
    const pid = state.projectID
    const key = currentKey()
    const initial = state.sessionID
    const activeRun = state.run
    const originalKey = pendingKey(pid, initial)
    const saved = getPending(originalKey)
    const retry = saved?.text === text ? saved : undefined
    const attempt: Pending = {
      sessionID: retry?.sessionID || initial || Identifier.descending("session"),
      messageID: retry?.messageID || Identifier.ascending("message"),
      text,
      draft: submitted.notes.length ? submitted : undefined,
    }
    const id = attempt.sessionID
    putPending(originalKey, attempt)
    const canonicalKey = pendingKey(pid, id)
    putPending(canonicalKey, attempt)
    set({
      sending: true,
      ...(!activeRun && { runMessageID: attempt.messageID, phase: "Thinking", status: "Sending" }),
      error: "",
      ack: text,
    })
    try {
      if (!initial) {
        const row = (
          await (
            await a.client()
          ).session.create({ id, workspace: "project", title: text.slice(0, 76) }, { throwOnError: true })
        ).data
        if (route === navigation && pid === state.projectID && !state.sessionID) {
          // Typing can continue while the server allocates the conversation.
          const current = draft()
          if (!hasContent(state.drafts[pid + ":" + id])) {
            set("drafts", pid + ":" + id, { text: current.text, notes: [...current.notes] })
            set("drafts", key, { text: "", notes: [] })
          }
          set("sessions", (list) => [row, ...list.filter((item) => item.id !== id)])
          set("sessionID", id)
          tabs.open(id)
          tabs.markRead(id, Date.now())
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
      const sent = new Map(submitted.notes.map((note) => [note.id, note.comment]))
      for (const owner of new Set([key, pid + ":" + id])) {
        const current = state.drafts[owner]
        if (!current) continue
        set("drafts", owner, {
          text: current.text === submitted.text ? "" : current.text,
          notes: current.notes.filter((note) => sent.get(note.id) !== note.comment),
        })
      }
      if (pid === state.projectID && id === state.sessionID) {
        set("ack", "")
        if (receipt.runID !== activeRun) {
          set({ run: receipt.runID, runMessageID: attempt.messageID, status: "Queued" })
        }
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
                status: run.state === "completed" ? "Completed" : run.state === "cancelled" ? "Stopped" : "Interrupted",
              })
            }
          })
          .catch(() => undefined)
      }
    } catch (err) {
      if (route === navigation && pid === state.projectID) {
        set({ error: failure(err), ...(!state.run && { status: "Delivery unconfirmed" }), ack: "" })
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
      if (id === state.sessionID) set("status", "Stopping")
    } catch (err) {
      set("error", failure(err))
    }
  }
  function openPanel(panel: Panel) {
    fileTicket++
    set({ panel, navHovered: false, mobileNav: false, resolvingFile: false })
    if (panel === "files") set({ preview: undefined, fileScope: "project", fileOwner: undefined })
  }
  async function openFile(path: string, owner: string) {
    const current = api()
    if (!current) return
    const ticket = ++fileTicket
    set({ panel: "files", resolvingFile: true, mobileNav: false, workersOpen: false, error: "" })
    try {
      const response = await current.request("/file/resolve", undefined, { path, sessionID: owner })
      const file = await json<{ path: string | null; scope: "session" | "project" | null }>(response)
      if (ticket !== fileTicket || current !== api() || state.panel !== "files") return
      if (!file.path || !file.scope) throw new Error("This file is missing or this conversation cannot read it.")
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
      set("panel", undefined)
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
    document.title = `${session()?.title || "Research workspace"} · OpenScience Lite`
  })
  createEffect(on(currentKey, () => set("workersOpen", false), { defer: true }))
  createEffect(() => {
    if (!state.workersOpen) return
    workersPanel.focus({ preventScroll: true })
    function dismiss(event: Event) {
      const path = event.composedPath()
      if (!path.includes(workersPanel) && !path.includes(workersTrigger)) set("workersOpen", false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      event.preventDefault()
      set("workersOpen", false)
      workersTrigger.focus({ preventScroll: true })
    }
    document.addEventListener("pointerdown", dismiss, true)
    document.addEventListener("focusin", dismiss)
    document.addEventListener("keydown", escape)
    onCleanup(() => {
      document.removeEventListener("pointerdown", dismiss, true)
      document.removeEventListener("focusin", dismiss)
      document.removeEventListener("keydown", escape)
    })
  })
  return (
    <div
      ref={shell}
      class="lite-shell"
      style={{
        "--lite-files-width": state.panel === "files" && state.filesWidth ? state.filesWidth + "px" : undefined,
      }}
      classList={{
        "panel-open": !!state.panel,
        "nav-open": state.mobileNav,
        "advanced-open": !!advanced() || state.panel === "research",
      }}
    >
      <aside
        class="lite-nav"
        classList={{ "nav-hovered": state.navHovered }}
        aria-label="Workspace navigation"
        onPointerEnter={(event) => set("navHovered", event.pointerType !== "touch")}
        onPointerLeave={() => set("navHovered", false)}
      >
        <div class="lite-brand">
          <span class="lite-brand-mark" aria-hidden="true" />
          <span>OpenScience</span>
          <small>Lite</small>
          <button class="lite-mobile-close" onClick={() => set("mobileNav", false)} aria-label="Close navigation">
            <LiteIcon name="X" />
          </button>
        </div>
        <div class="lite-project-wrap">
          <LiteIcon name="Folder" />
          <select
            title={project()?.name || "Choose project"}
            aria-label="Choose project"
            value={state.projectID}
            disabled={state.sending}
            onChange={(e) => void chooseProject(e.currentTarget.value)}
          >
            <Show when={!state.projects.length}>
              <option value="">Choose project</option>
            </Show>
            <For each={state.projects}>
              {(p) => <option value={p.id}>{p.name || p.worktree.split("/").pop()}</option>}
            </For>
          </select>
          <LiteIcon name="ChevronDown" />
        </div>
        <button
          class="lite-new"
          title="New conversation"
          onClick={() => {
            set("panel", undefined)
            chooseSession("")
          }}
          disabled={state.resolving || state.sending || !project()}
        >
          <LiteIcon name="Plus" /> <span>New conversation</span>
        </button>
        <h2 class="lite-nav-label">Recent conversations</h2>
        <div class="lite-recents">
          <For each={state.sessions} fallback={<p class="lite-nav-empty">No conversations yet</p>}>
            {(s) => (
              <button
                disabled={state.sending}
                class="lite-nav-row"
                title={s.title}
                aria-current={s.id === state.sessionID ? "page" : undefined}
                onClick={() => {
                  set("panel", undefined)
                  chooseSession(s.id)
                }}
              >
                <LiteIcon name={conversationIcon(s.title)} />
                <span>{s.title}</span>
              </button>
            )}
          </For>
          <Show when={state.moreRecent}>
            <button
              class="lite-nav-row"
              title="Load more conversations"
              onClick={() => {
                set("recentLimit", (limit) => limit + 16)
                void recent().catch((err) => set("error", failure(err)))
              }}
            >
              <LiteIcon name="Ellipsis" />
              <span>Load more conversations</span>
            </button>
          </Show>
        </div>
        <div class="lite-nav-tools">
          <h2 class="lite-nav-label">Project tools</h2>
          <For each={toolPanels}>
            {(panel) => (
              <button
                class="lite-nav-row"
                title={panels[panel]}
                aria-pressed={state.panel === panel}
                onClick={() => openPanel(panel)}
              >
                <LiteIcon name={toolIcons[panel]} />
                <span>{panels[panel]}</span>
              </button>
            )}
          </For>
        </div>
        <footer>
          <button
            class="lite-nav-row"
            title="Create project"
            onClick={() => {
              set({ projectForm: true, submitAfterCreate: false, navHovered: false })
              set("mobileNav", false)
            }}
          >
            <LiteIcon name="FolderPlus" />
            <span>Create project</span>
          </button>
          <button
            class="lite-nav-row"
            title="Project manager"
            aria-pressed={state.panel === "projects"}
            onClick={() => openPanel("projects")}
          >
            <LiteIcon name="Folders" />
            <span>Project manager</span>
          </button>
          <button
            class="lite-nav-row"
            title="Settings"
            aria-pressed={state.panel === "settings"}
            onClick={() => openSettings()}
          >
            <LiteIcon name="Settings" />
            <span>Settings</span>
          </button>
        </footer>
      </aside>
      <main ref={conversation} class="lite-main" id="lite-conversation">
        <header class="lite-top">
          <button class="lite-mobile-menu" onClick={() => set("mobileNav", true)} aria-label="Open navigation">
            ☰
          </button>
          <div class="lite-breadcrumb">
            <LiteIcon name="Folder" />
            <span class="lite-project-name" title={project()?.name}>
              {project()?.name || "Workspace"}
            </span>
            <i aria-hidden="true">/</i>
            <h1 title={conversationTitle()}>{conversationTitle()}</h1>
          </div>
          <span class="lite-state" data-testid="lite-status" role="status">
            <b classList={{ busy: state.sending || !!state.run }} />
            {state.sending && !state.run ? "Sending" : state.status}
          </span>
          <button
            ref={workersTrigger}
            type="button"
            class="lite-workers-trigger"
            aria-label="Workers"
            title="Workers"
            aria-haspopup="dialog"
            aria-expanded={state.workersOpen}
            aria-controls="lite-workers"
            onClick={() => set("workersOpen", (open) => !open)}
          >
            <LiteIcon name="Network" />
          </button>
          <section
            ref={workersPanel}
            id="lite-workers"
            class="lite-workers"
            role="dialog"
            aria-labelledby="lite-workers-title"
            tabIndex={-1}
            hidden={!state.workersOpen}
          >
            <h2 id="lite-workers-title">Workers</h2>
            <Show when={!state.sessionID}>
              <p class="lite-muted">No workers in this conversation.</p>
            </Show>
            <div ref={workersList} />
          </section>
        </header>
        <Show when={openTabs().length > 1 || (openTabs().length && !state.sessionID)}>
          <div class="lite-session-tabs">
            <Suspense>
              <TabStrip
                tabs={openTabs()}
                active={state.sessionID || "new"}
                onSelect={(id) => chooseSession(id)}
                onClose={(id) => {
                  const next = tabs.close(id)
                  if (id === state.sessionID) chooseSession(next || "")
                  return next
                }}
                onReorder={(id, index) => tabs.move(id, index)}
                onRename={async (id, title) => {
                  try {
                    await (await api()!.client()).session.update({ sessionID: id, title }, { throwOnError: true })
                    await recent()
                    return true
                  } catch (err) {
                    set("error", failure(err))
                    return false
                  }
                }}
              />
            </Suspense>
          </div>
        </Show>
        <div
          class="lite-scroll"
          ref={transcript}
          tabIndex={-1}
          onScroll={() => {
            follow = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 90
          }}
        >
          <Show when={state.error}>
            <p role="alert" class="lite-warning">
              {state.error} <button onClick={() => void load()}>Reconnect</button>
            </p>
          </Show>
          <Show
            when={state.sessionID && api()}
            fallback={
              <div class="lite-empty">
                <div class="lite-empty-mark" aria-hidden="true" />
                <h2>What would you like to research?</h2>
                <p>Ask a question or open a project file to continue.</p>
                <div>
                  <button onClick={() => openPanel("files")}>
                    <LiteIcon name="Folder" />
                    Browse files <LiteIcon name="ArrowRight" />
                  </button>
                  <button onClick={() => openPanel("roles")}>
                    <LiteIcon name="Cpu" />
                    Set up research team <LiteIcon name="ArrowRight" />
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
                  workersMount={workersList}
                  workersOpen={state.workersOpen}
                  runMessageID={state.runMessageID}
                  active={!!state.run || state.sending}
                  onRate={(rate) => {
                    if (id === state.sessionID) set("rate", rate)
                  }}
                  onPhase={(phase) => {
                    if (id === state.sessionID) set("phase", phase)
                  }}
                  onFile={openFile}
                  onState={(v) => {
                    if (id === state.sessionID) set("status", v)
                  }}
                  onRun={(v, messageID) => {
                    if (id === state.sessionID) {
                      set("run", v || "")
                      if (messageID) set("runMessageID", messageID)
                    }
                  }}
                  onChange={() => void recent().catch(() => undefined)}
                />
              )}
            </Show>
          </Show>
          <Show when={state.run || (state.sending && state.ack)}>
            <div class="lite-activity" role="status" data-phase={state.run ? state.phase : "Sending"}>
              <span class="lite-activity-icon" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              {!state.run ? "Sending" : state.status === "Stopping" ? "Stopping" : state.phase}
            </div>
          </Show>
          <Show when={state.ack}>
            <p class="lite-ack" role="status">
              Sending · {state.ack}
            </p>
          </Show>
        </div>
        <Show when={state.sessionID && currentKey()} keyed>
          {(key) => (
            <Suspense>
              <QuoteNotes
                transcript={transcript}
                onAdd={(note) => {
                  const current = state.drafts[key] ?? emptyDraft
                  set("drafts", key, {
                    text: current.text,
                    notes: [...current.notes, { ...note, id: Identifier.ascending("part") }],
                  })
                  textarea.focus({ preventScroll: true })
                }}
              />
            </Suspense>
          )}
        </Show>
        <div class="lite-composer-wrap">
          <Show when={draft().notes.length ? currentKey() : undefined} keyed>
            {(key) => (
              <Suspense>
                <DraftNotes
                  notes={state.drafts[key].notes}
                  onEdit={(id, comment) => set("drafts", key, "notes", (note) => note.id === id, "comment", comment)}
                  onRemove={(id) => set("drafts", key, "notes", (notes) => notes.filter((note) => note.id !== id))}
                />
              </Suspense>
            )}
          </Show>
          <form
            class="lite-composer"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <textarea
              aria-label="Message"
              placeholder={state.run ? "Send a follow-up to this conversation…" : "Ask a question or describe a task…"}
              ref={textarea}
              rows={2}
              value={draft().text}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div class="lite-compose-actions">
              <button
                type="button"
                class="lite-model"
                title="Configure roles and models"
                onClick={() => openPanel("roles")}
              >
                <LiteIcon name="Cpu" />
                <span>
                  {state.profile?.modelID || "Main model"}
                  <Show when={state.profile?.variant}> · {state.profile!.variant}</Show>
                </span>
                <LiteIcon name="ChevronDown" />
              </button>
              <Show when={api()}>
                {(a) => (
                  <Suspense>
                    <AccessMode api={a()} projectID={state.projectID} />
                  </Suspense>
                )}
              </Show>
              <span
                class="lite-speed-meter"
                data-testid="lite-speed-meter"
                data-kind={state.rate.kind}
                title={state.rate.title}
              >
                {state.rate.text}
              </span>
              <span class="lite-shortcut-hint">Shift + Enter for a new line</span>
              <div class="lite-send-actions">
                <Show when={state.run}>
                  <button
                    type="button"
                    class="lite-stop"
                    aria-label="Stop"
                    title="Stop response"
                    onClick={() => void stop()}
                  >
                    ■
                  </button>
                </Show>
                <button
                  class="lite-send"
                  aria-label="Send"
                  title={state.run ? "Send follow-up" : "Send"}
                  type="submit"
                  disabled={!hasContent(draft()) || state.sending || state.resolving}
                >
                  <LiteIcon name="ArrowUp" />
                </button>
              </div>
            </div>
          </form>
        </div>
      </main>
      <Show when={state.panel}>
        {(panel) => (
          <aside
            class="lite-drawer"
            id={panel() === "files" ? "lite-files-viewer" : undefined}
            aria-label={panels[panel()]}
          >
            <Show when={panel() === "files"}>
              <Suspense>
                <FilesDivider shell={shell} conversation={conversation} onWidth={(width) => set("filesWidth", width)} />
              </Suspense>
            </Show>
            <header>
              <div class="lite-drawer-heading" ref={drawerHeading}>
                <h2>{panels[panel()]}</h2>
              </div>
              <button
                aria-label="Close panel"
                onClick={() => {
                  if (advanced()) {
                    void refreshProjects().catch((err) => set("error", failure(err)))
                    void roles()
                  }
                  set("panel", undefined)
                }}
              >
                <LiteIcon name="X" />
              </button>
            </header>
            <Show
              when={advanced()}
              fallback={
                <div class={panel() === "research" ? "lite-workspace-body" : "lite-drawer-body"}>
                  <Show when={api()} fallback={<p>Create or choose a project first.</p>}>
                    {(a) => (
                      <ErrorBoundary
                        fallback={(err, reset) => (
                          <p role="alert" class="lite-warning">
                            {failure(err)} <button onClick={reset}>Retry</button>
                          </p>
                        )}
                      >
                        <Suspense fallback={<p>Loading…</p>}>
                          <Switch>
                            <Match when={panel() === "research"}>
                              <Research
                                api={a()}
                                directory={project()!.worktree}
                                sessionID={state.sessionID || undefined}
                                onFile={(path) => {
                                  openPanel("files")
                                  set("preview", path)
                                }}
                                onDraft={(value) => {
                                  set("panel", undefined)
                                  setDraft([draft().text.trimEnd(), value].filter(Boolean).join("\n\n"))
                                  textarea?.focus()
                                }}
                              />
                            </Match>
                            <Match when={panel() === "files"}>
                              <Show when={!state.resolvingFile} fallback={<p>Opening file…</p>}>
                                <Files
                                  api={a()}
                                  heading={drawerHeading}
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
                                onSettings={openSettings}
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
                                onSettings={openSettings}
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
              }
            >
              {(panel) => (
                <div class="lite-workspace-body">
                  <ErrorBoundary
                    fallback={(err, reset) => (
                      <p class="lite-warning" role="alert">
                        {failure(err)} <button onClick={reset}>Retry</button>
                      </p>
                    )}
                  >
                    <Show when={panel() !== "tools" || project()} fallback={<p>Create or choose a project first.</p>}>
                      <Suspense fallback={<p class="lite-muted">Loading…</p>}>
                        <Workspace
                          panel={panel()}
                          project={project()}
                          sessionID={state.sessionID || undefined}
                          initialPanel={state.settingsPanel}
                          anchor={state.settingsAnchor}
                          onSettings={openSettings}
                          onProjects={() => openPanel("projects")}
                          onSelect={(id, session) =>
                            void openWorkspaceSession(id, session).catch((err) => set("error", failure(err)))
                          }
                          onRefresh={() => {
                            void refreshProjects()
                              .then(recent)
                              .catch((err) => set("error", failure(err)))
                            void roles()
                          }}
                        />
                      </Suspense>
                    </Show>
                  </ErrorBoundary>
                </div>
              )}
            </Show>
          </aside>
        )}
      </Show>
      <Show when={state.projectForm}>
        <div class="lite-backdrop">
          <form
            class="lite-project-form"
            aria-label="Create project"
            onSubmit={(e) => {
              e.preventDefault()
              void createProject()
            }}
          >
            <header>
              <h2>Create project</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  set({ projectForm: false, submitAfterCreate: false })
                  textarea.focus()
                }}
              >
                <LiteIcon name="X" />
              </button>
            </header>
            <label>
              Project name
              <input
                required
                autofocus
                value={state.projectName}
                onInput={(e) => set("projectName", e.currentTarget.value)}
              />
            </label>
            <label>
              Source folder (optional)
              <input
                placeholder="/path/to/project"
                value={state.source}
                onInput={(e) => set("source", e.currentTarget.value)}
              />
            </label>
            <Show when={state.error}>
              <p role="alert">{state.error}</p>
            </Show>
            <button class="lite-new" title="New conversation" type="submit" disabled={state.creating}>
              {state.creating ? "Creating…" : state.submitAfterCreate ? "Create and send" : "Create"}
            </button>
          </form>
        </div>
      </Show>
    </div>
  )
}
document.documentElement.lang = "en"
render(() => <App />, document.getElementById("root")!)
