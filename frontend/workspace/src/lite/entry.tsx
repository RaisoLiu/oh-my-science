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
import { createStore, produce, reconcile } from "solid-js/store"
import type { Project, Session } from "@synsci/sdk/v2/client"
import { LiteIcon, type LiteIconName } from "@synsci/ui/lite-icon"
import { createSessionTabs } from "@/atlas/store/sessionTabs"
import { Identifier } from "@/utils/id"
import { draftMessage, isQuoteDraft, type ConversationDraft, type QuoteDraft } from "./quote-draft"
import {
  deletePendingAttachments,
  loadPendingAttachments,
  readAttachment,
  savePendingAttachments,
} from "./attachment-draft"
import { AttachmentList, AttachmentPicker } from "./LiteAttachments"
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
import { loadNewSettings, storeNewSettings, type ConversationSettings } from "./conversation-settings"
const ConversationSettingsDialog = lazy(() => import("./ConversationSettings"))
const UsagePanel = lazy(() => import("./UsagePanel"))
import type { ConversationManagement, ConversationChange } from "./ConversationManager"
const ConversationManager = lazy(() => import("./ConversationManager"))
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
    management: undefined as ConversationManagement | undefined,
    editingSettings: false,
    managingConnections: false,
    newSettings: {} as Record<string, ConversationSettings | undefined>,
    drafts: {} as Record<string, ConversationDraft>,
    resolvingDraft: "",
    readOwners: {} as Record<string, string | undefined>,
    fileErrors: {} as Record<string, string | undefined>,
    draggingFiles: false,
    error: "",
    status: "Ready",
    headerPanel: undefined as "workers" | "usage" | undefined,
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
  const settings = () => (state.sessionID ? session()?.liteSettings : state.newSettings[state.projectID])
  const mainModel = () => settings()?.model ?? state.profile

  async function saveSettings(projectID: string, id: string, value: ConversationSettings) {
    const a = api()
    if (!a || projectID !== state.projectID || id !== state.sessionID)
      throw new Error("The conversation changed. Reopen its settings.")
    if (!id) {
      const draft = Object.keys(value).length ? value : undefined
      set("newSettings", projectID, reconcile(draft))
      storeNewSettings(projectID, draft)
      return
    }
    const updated = (
      await (await a.client()).session.update({ sessionID: id, liteSettings: value }, { throwOnError: true })
    ).data
    if (projectID === state.projectID) {
      ++recentRequest
      set("sessions", (row) => row.id === id, reconcile(updated))
    }
  }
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
  const currentKey = () => `${state.projectID}:${state.resolvingDraft || state.sessionID || "new"}`
  const emptyDraft: ConversationDraft = { text: "", notes: [], attachments: [] }
  const draft = () => state.drafts[currentKey()] ?? emptyDraft
  function hasContent(value: ConversationDraft | undefined) {
    return !!value && (!!value.text.trim() || value.notes.length > 0 || value.attachments.length > 0)
  }
  const setDraft = (text: string) => set("drafts", currentKey(), { ...draft(), text })
  const readingFiles = () => Object.values(state.readOwners).includes(currentKey())
  function moveDraft(from: string, to: string) {
    if (from === to) return
    const source = state.drafts[from]
    if (hasContent(source)) {
      const target = state.drafts[to] ?? emptyDraft
      set("drafts", to, {
        text: [target.text, source.text].filter(Boolean).join("\n"),
        notes: [...target.notes, ...source.notes],
        attachments: [...target.attachments, ...source.attachments],
      })
      set("drafts", from, emptyDraft)
    }
    for (const [read, owner] of Object.entries(state.readOwners)) {
      if (owner === from) set("readOwners", read, to)
    }
    if (state.fileErrors[from]) {
      set("fileErrors", to, state.fileErrors[from])
      set("fileErrors", from, undefined)
    }
  }
  async function attachFiles(files: File[]) {
    if (!files.length) return
    const read = Identifier.ascending("part")
    set("readOwners", read, currentKey())
    set("fileErrors", currentKey(), undefined)
    const results = await Promise.allSettled(files.map(readAttachment))
    const key = state.readOwners[read]
    set("readOwners", read, undefined)
    if (!key) return
    const current = state.drafts[key] ?? emptyDraft
    const added = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
    set("drafts", key, { ...current, attachments: [...current.attachments, ...added] })
    const errors = results.flatMap((result) => (result.status === "rejected" ? [failure(result.reason)] : []))
    if (errors.length) set("fileErrors", key, errors.join(" "))
  }
  // The pending request survives reloads and is cleared when we have a server receipt.
  type Pending = { sessionID: string; messageID: string; text: string; draft?: QuoteDraft; fileIDs: string[] }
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
          fileIDs:
            Array.isArray(value.fileIDs) && value.fileIDs.every((id: unknown) => typeof id === "string")
              ? value.fileIDs
              : [],
          ...(isQuoteDraft(value.draft) && { draft: value.draft }),
        }
    } catch {}
  }
  function putPending(key: string, value?: Pending) {
    if (value) pending.set(key, value)
    else pending.delete(key)
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value))
      else sessionStorage.removeItem(key)
      return true
    } catch {
      return false
    }
  }
  function discardConversationDraft(pid: string, id: string) {
    const owner = `${pid}:${id}`
    set(
      "drafts",
      produce((drafts) => {
        delete drafts[owner]
      }),
    )
    set("fileErrors", owner, undefined)
    for (const [read, key] of Object.entries(state.readOwners)) {
      if (key === owner) set("readOwners", read, undefined)
    }
    const messages = new Set<string>()
    for (const key of [pendingKey(pid, id), pendingKey(pid, "")]) {
      const retry = getPending(key)
      if (retry?.sessionID !== id) continue
      if (retry.fileIDs.length) messages.add(retry.messageID)
      putPending(key)
    }
    for (const message of messages) void deletePendingAttachments(message).catch(() => {})
  }
  async function restorePending(key: string, retry: Pending) {
    set("drafts", key, {
      text: retry.draft?.text ?? retry.text,
      notes: retry.draft?.notes.map((note) => ({ ...note })) ?? [],
      attachments: [],
    })
    if (!retry.fileIDs.length) return
    const read = "restore:" + retry.messageID
    if (state.readOwners[read]) return
    set("readOwners", read, key)
    try {
      const files = await loadPendingAttachments(retry.messageID, retry.fileIDs)
      const owner = state.readOwners[read]
      if (owner) set("drafts", owner, "attachments", (added) => [...files, ...added])
    } catch {
      const owner = state.readOwners[read]
      if (owner) set("fileErrors", owner, "Reattach the files from the unconfirmed message before retrying.")
    } finally {
      set("readOwners", read, undefined)
    }
  }
  let textarea!: HTMLTextAreaElement
  let transcript!: HTMLDivElement
  let shell!: HTMLDivElement
  let drawerHeading!: HTMLDivElement
  let workersTrigger!: HTMLButtonElement
  let workersPanel!: HTMLElement
  let usageTrigger!: HTMLButtonElement
  let usagePanel!: HTMLElement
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
  let recentRequest = 0
  async function recent() {
    const ticket = ++recentRequest
    const a = api()
    if (!a) return []
    const limit = state.recentLimit
    const data = await json<Session[]>(
      await a.request("/session", undefined, { roots: true, archive: "active", limit }),
    )
    data.sort((a, b) => (b.time.pinned || 0) - (a.time.pinned || 0) || b.time.updated - a.time.updated)
    const current = () => ticket === recentRequest && a === api() && limit === state.recentLimit
    if (!current()) return data
    let rows = data
    const active = session()
    if (active && !data.some((row) => row.id === active.id)) {
      // An active conversation can be outside the page, archived, or deleted in another tab.
      const response = await a.request("/session/" + encodeURIComponent(active.id))
      const live = response.status === 404 ? undefined : await json<Session>(response)
      if (!current() || active.id !== state.sessionID) return data
      if (live && !live.time.archived) rows = [live, ...data]
      else {
        if (!live) discardConversationDraft(state.projectID, active.id)
        removeListedSession(active.id, data)
        set("moreRecent", data.length === limit)
        return data
      }
    }
    set("sessions", reconcile(rows))
    set("moreRecent", data.length === limit)
    return data
  }
  function removeListedSession(id: string, remaining: Session[]) {
    const next = tabs.close(id)
    set("sessions", reconcile(remaining))
    if (id === state.sessionID) {
      const preferred = remaining.find((row) => row.id === next) ?? remaining[0]
      chooseSession(preferred?.id ?? "", false)
    }
  }
  function conversationChanged(projectID: string, change: ConversationChange) {
    const id = change.kind === "deleted" ? change.id : change.session.id
    if (change.kind === "deleted") discardConversationDraft(projectID, id)
    if (projectID !== state.projectID) return
    set("management", undefined)
    ++recentRequest
    if (change.kind === "restored") {
      set("sessions", (rows) => [change.session, ...rows.filter((row) => row.id !== id)])
      set("panel", undefined)
      chooseSession(id)
    } else {
      removeListedSession(
        id,
        state.sessions.filter((row) => row.id !== id),
      )
    }
    void recent().catch((err) => {
      if (projectID === state.projectID) set("error", failure(err))
    })
  }
  function chooseSession(id: string, push = true) {
    navigation++
    fileTicket++
    set({
      fileScope: "project",
      fileOwner: undefined,
      resolvingFile: false,
      sessionID: id,
      resolvingDraft: "",
      editingSettings: false,
      managingConnections: false,
      draggingFiles: false,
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
    if (retry && !state.drafts[currentKey()]) void restorePending(currentKey(), retry)
    follow = true
    setRoute(state.projectID, id || "new", push)
    textarea?.focus({ preventScroll: true })
  }
  async function chooseProject(id: string, preferred?: string, push = true) {
    navigation++
    tabs.activateProject(id)
    if (!state.newSettings[id]) set("newSettings", id, loadNewSettings(id))
    const gen = ++generation
    const before = currentKey()
    const wasLoading = !state.projectID
    set({
      resolving: true,
      projectID: id,
      sessionID: "",
      resolvingDraft: preferred || "loading",
      draggingFiles: false,
      sessions: [],
      recentLimit: 16,
      moreRecent: false,
      management: undefined,
      editingSettings: false,
      managingConnections: false,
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
    if (wasLoading) moveDraft(before, currentKey())
    setRoute(id, preferred, push)
    void roles()
    try {
      if (preferred) {
        void recent().catch((err) => {
          if (gen === generation) set("error", failure(err))
        })
        if (preferred !== "new") {
          const response = await api()!.request("/session/" + encodeURIComponent(preferred))
          const row = response.status === 404 ? undefined : await json<Session>(response)
          if (gen !== generation) return
          if (!row || row.projectID !== id || row.time.archived) {
            tabs.close(preferred)
            if (!row) discardConversationDraft(id, preferred)
            set("resolvingDraft", "new")
            preferred = "new"
          } else set("sessions", (rows) => [row, ...rows.filter((other) => other.id !== row.id)])
        }
      }
      const list = preferred ? [] : await recent()
      if (gen !== generation) return
      const choice = preferred === "new" ? "" : preferred || list[0]?.id || ""
      moveDraft(currentKey(), `${id}:${choice || "new"}`)
      chooseSession(choice, false)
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
    if (state.resolving || state.sending || readingFiles() || !hasContent(draft())) return
    const submitted: ConversationDraft = {
      text: draft().text,
      notes: draft().notes.map((note) => ({ ...note })),
      attachments: draft().attachments.map((file) => ({ ...file })),
    }
    const text = draftMessage(submitted)
    const label = text || submitted.attachments.map((file) => file.filename).join(", ")
    const a = api()
    if (!a) {
      set({ submitAfterCreate: true, projectForm: true })
      return
    }
    const route = navigation
    const pid = state.projectID
    const key = currentKey()
    const initial = state.sessionID
    const activeRun = state.run
    const initialSettings = state.newSettings[pid]
    const originalKey = pendingKey(pid, initial)
    const saved = getPending(originalKey)
    const fileIDs = submitted.attachments.map((file) => file.id)
    const retry =
      saved?.text === text &&
      saved.fileIDs.length === fileIDs.length &&
      saved.fileIDs.every((id, i) => fileIDs[i] === id)
        ? saved
        : undefined
    const attempt: Pending = {
      sessionID: retry?.sessionID || initial || Identifier.descending("session"),
      messageID: retry?.messageID || Identifier.ascending("message"),
      text,
      draft: submitted.notes.length ? { text: submitted.text, notes: submitted.notes } : undefined,
      fileIDs,
    }
    const id = attempt.sessionID
    const canonicalKey = pendingKey(pid, id)
    set({
      sending: true,
      ...(!activeRun && { runMessageID: attempt.messageID, phase: "Thinking", status: "Sending" }),
      error: "",
      ack: label,
    })
    let recoveryAvailable = true
    try {
      if (fileIDs.length) {
        try {
          await savePendingAttachments(attempt.messageID, submitted.attachments)
        } catch {
          recoveryAvailable = false
        }
      }
      if (!putPending(originalKey, attempt)) recoveryAvailable = false
      if (canonicalKey !== originalKey && !putPending(canonicalKey, attempt)) recoveryAvailable = false
      if (saved?.sessionID === id && !retry && saved.fileIDs.length) {
        if (getPending(pendingKey(pid, ""))?.messageID === saved.messageID) putPending(pendingKey(pid, ""))
        void deletePendingAttachments(saved.messageID).catch(() => {})
      }
      if (!initial) {
        const row = (
          await (
            await a.client()
          ).session.create(
            { id, workspace: "project", title: label.slice(0, 76), liteSettings: initialSettings },
            { throwOnError: true },
          )
        ).data
        set("newSettings", pid, undefined)
        storeNewSettings(pid)
        if (route === navigation && pid === state.projectID && !state.sessionID) {
          // Typing can continue while the server allocates the conversation.
          moveDraft(key, pid + ":" + id)
          set("sessions", (list) => [row, ...list.filter((item) => item.id !== id)])
          set("sessionID", id)
          tabs.open(id)
          tabs.markRead(id, Date.now())
          setRoute(pid, id)
          putPending(originalKey)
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
          parts: [
            ...(text ? [{ type: "text", text }] : []),
            ...submitted.attachments.map(({ mime, filename, url }) => ({ type: "file", mime, filename, url })),
          ],
        }),
      })
      const receipt = await json<{ runID: string }>(res)
      if (getPending(originalKey)?.messageID === messageID) putPending(originalKey)
      putPending(canonicalKey)
      if (fileIDs.length) void deletePendingAttachments(messageID).catch(() => {})
      if (getPending(pendingKey(pid, ""))?.messageID === messageID) putPending(pendingKey(pid, ""))
      const sent = new Map(submitted.notes.map((note) => [note.id, note.comment]))
      for (const owner of new Set([key, pid + ":" + id])) {
        const current = state.drafts[owner]
        if (!current) continue
        set("drafts", owner, {
          text: current.text === submitted.text ? "" : current.text,
          notes: current.notes.filter((note) => sent.get(note.id) !== note.comment),
          attachments: current.attachments.filter((file) => !fileIDs.includes(file.id)),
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
        const error = failure(err) + (recoveryAvailable ? "" : " Keep this tab open to retry this message.")
        set({ error, ...(!state.run && { status: "Delivery unconfirmed" }), ack: "" })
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
    set({ panel: "files", resolvingFile: true, mobileNav: false, headerPanel: undefined, error: "" })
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
  createEffect(on(currentKey, () => set("headerPanel", undefined), { defer: true }))
  createEffect(() => {
    if (!state.headerPanel) return
    const panel = state.headerPanel === "usage" ? usagePanel : workersPanel
    const trigger = state.headerPanel === "usage" ? usageTrigger : workersTrigger
    panel.focus({ preventScroll: true })
    function dismiss(event: Event) {
      const path = event.composedPath()
      if (!path.includes(panel) && !path.includes(trigger)) set("headerPanel", undefined)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      event.preventDefault()
      set("headerPanel", undefined)
      trigger.focus({ preventScroll: true })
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
              <div class="lite-recent-item">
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
                <button
                  class="lite-recent-actions"
                  aria-label={`Actions for ${s.title}`}
                  title="Conversation actions"
                  aria-haspopup="dialog"
                  disabled={state.sending || state.resolving}
                  onClick={() => set("management", { kind: "actions", session: s })}
                >
                  <LiteIcon name="Ellipsis" />
                </button>
              </div>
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
        <button
          class="lite-nav-row lite-archive-toggle"
          title="Archived conversations"
          aria-haspopup="dialog"
          disabled={!api() || state.resolving || state.sending}
          onClick={() => set("management", { kind: "archives" })}
        >
          <LiteIcon name="Archive" />
          <span>Archived conversations</span>
        </button>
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
      <Show when={state.management} keyed>
        {(target) => {
          const owner = state.projectID
          const current = api()
          return (
            current && (
              <Suspense>
                <ConversationManager
                  api={current}
                  target={target}
                  onClose={() => set("management", undefined)}
                  onChanged={(change) => conversationChanged(owner, change)}
                />
              </Suspense>
            )
          )
        }}
      </Show>
      <Show when={state.editingSettings && api()} keyed>
        {(a) => {
          const projectID = state.projectID
          const id = state.sessionID
          const route = navigation
          return (
            <Suspense>
              <ConversationSettingsDialog
                api={a}
                initial={settings() ?? {}}
                projectModel={state.profile}
                managing={state.managingConnections && state.panel === "settings"}
                onManage={(panel) => {
                  set("managingConnections", true)
                  openSettings(panel, panel === "compute" ? "compute-remote-hosts" : undefined)
                }}
                onClose={() => {
                  if (navigation === route) set({ editingSettings: false, managingConnections: false })
                }}
                onSave={(value) => saveSettings(projectID, id, value)}
              />
            </Suspense>
          )
        }}
      </Show>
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
            aria-expanded={state.headerPanel === "workers"}
            aria-controls="lite-workers"
            onClick={() => set("headerPanel", (open) => (open === "workers" ? undefined : "workers"))}
          >
            <LiteIcon name="Network" />
          </button>
          <button
            ref={usageTrigger}
            type="button"
            class="lite-workers-trigger"
            aria-label="Usage"
            title="Codex usage and SSH GPU memory"
            aria-haspopup="dialog"
            aria-expanded={state.headerPanel === "usage"}
            aria-controls="lite-usage"
            onClick={() => set("headerPanel", (open) => (open === "usage" ? undefined : "usage"))}
          >
            <LiteIcon name="ChartColumn" />
          </button>
          <section
            ref={usagePanel}
            id="lite-usage"
            class="lite-workers lite-usage"
            role="dialog"
            aria-label="Usage"
            tabIndex={-1}
            hidden={state.headerPanel !== "usage"}
          >
            <Show when={state.headerPanel === "usage"}>
              <Suspense fallback={<p class="lite-muted">Loading usage…</p>}>
                <UsagePanel
                  api={api()}
                  hostID={settings()?.sshHostID}
                  onSettings={() => {
                    set("headerPanel", undefined)
                    if (api()) set({ editingSettings: true, managingConnections: false })
                    else set("projectForm", true)
                  }}
                />
              </Suspense>
            </Show>
          </section>
          <section
            ref={workersPanel}
            id="lite-workers"
            class="lite-workers"
            role="dialog"
            aria-labelledby="lite-workers-title"
            tabIndex={-1}
            hidden={state.headerPanel !== "workers"}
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
                  scroller={transcript}
                  onBrowseHistory={() => (follow = false)}
                  workersMount={workersList}
                  workersOpen={state.headerPanel === "workers"}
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
                    ...current,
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
            data-dragging-files={state.draggingFiles}
            onDragOver={(e) => {
              if (!e.dataTransfer?.types.includes("Files")) return
              e.preventDefault()
              e.dataTransfer.dropEffect = "copy"
              set("draggingFiles", true)
            }}
            onDragLeave={(e) => {
              if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
                set("draggingFiles", false)
            }}
            onDrop={(e) => {
              set("draggingFiles", false)
              if (!e.dataTransfer?.types.includes("Files")) return
              e.preventDefault()
              void attachFiles(Array.from(e.dataTransfer.files))
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData?.files ?? [])
              if (!files.length) return
              e.preventDefault()
              void attachFiles(files)
            }}
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <AttachmentList
              files={draft().attachments}
              onRemove={(id) =>
                set("drafts", currentKey(), "attachments", (files) => files.filter((file) => file.id !== id))
              }
            />
            <Show when={readingFiles()}>
              <p class="lite-attachment-status" role="status">
                Reading attachments…
              </p>
            </Show>
            <Show when={state.fileErrors[currentKey()]}>
              {(error) => (
                <p class="lite-attachment-error" role="alert">
                  {error()}
                </p>
              )}
            </Show>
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
                title="Conversation settings"
                aria-label="Conversation settings"
                aria-haspopup="dialog"
                disabled={state.resolving || state.sending}
                onClick={() => {
                  if (!api()) {
                    set("projectForm", true)
                    return
                  }
                  set({ editingSettings: true, managingConnections: false })
                }}
              >
                <LiteIcon name="Cpu" />
                <span>
                  {mainModel()?.modelID || "Main model"}
                  <Show when={mainModel()?.variant}>{(v) => " · " + v()}</Show>
                  <Show when={settings()?.sshHostID}> · SSH</Show>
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
                <AttachmentPicker onFiles={(files) => void attachFiles(files)} />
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
                  disabled={!hasContent(draft()) || state.sending || state.resolving || readingFiles()}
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
