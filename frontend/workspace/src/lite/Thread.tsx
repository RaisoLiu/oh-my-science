import { batch, createEffect, createMemo, For, Show, Suspense, lazy, onCleanup, onMount } from "solid-js"
import { taskPhase, writtenFiles, type TaskPhase } from "@synsci/ui/tool-display"
import { workspaceReceiptPath } from "@/utils/markdown-assets"
import { isContinuationCarrier, wakeLabel } from "@synsci/ui/session-turn-carrier"
import { retry } from "@synsci/util/retry"
import { createStore, produce, reconcile } from "solid-js/store"
import { Portal } from "solid-js/web"
import { createOpenScienceRuntime, RuntimeEventCursorError } from "@synsci/sdk/v2/runtime"
import type {
  Message,
  PermissionRequest,
  QuestionRequest,
  Part,
  RuntimeEvent,
  Session,
  SessionMessagesResponse,
  SessionStatus,
} from "@synsci/sdk/v2/client"
import { openscienceFetch } from "@/utils/openscience-fetch"
import { failure, server, type ProjectApi } from "./api"
import { idleRate, pendingRate, replyRate, type RateDisplay } from "./throughput"
import PendingDecisions from "./PendingDecisions"
import { MessageAttachments } from "./LiteAttachments"

const Markdown = lazy(() => import("./Markdown"))
const clock = (time: number) =>
  new Date(time).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })
function shown(row: SessionMessagesResponse[number]) {
  return !isContinuationCarrier(row.info, row.parts) && !(row.info.role === "assistant" && row.info.summary)
}
function object(input: unknown): Record<string, unknown> | undefined {
  return !!input && typeof input === "object" ? (input as Record<string, unknown>) : undefined
}

const phases: Record<TaskPhase, string> = {
  preparing: "Preparing",
  queued: "Queued",
  running: "Running",
  failed_to_start: "Failed to start",
  failed: "Failed",
  partial: "Partially completed",
  timed_out: "Timed out",
  cancelled: "Stopped",
  completed: "Completed",
}

function importRecord(row: SessionMessagesResponse[number]) {
  if (row.info.role !== "user" || row.info.model.providerID !== "claude-science" || row.parts.length !== 1) return
  const part = row.parts[0]
  if (part.type !== "text" || part.ignored) return
  const label = "Claude Science import record"
  // Older imports stored the generated receipt as an unmarked text part.
  if (
    wakeLabel(part) === label ||
    /^Claude Science import record\n(?:Original conversation JSON: claude-science\/|Copied files: \d+\.)/.test(
      part.text,
    )
  )
    return part.text.slice(label.length).trimStart()
}

function Messages(props: {
  worker?: "Reviewer" | "Worker"
  rows: SessionMessagesResponse
  activeReplyID?: string
  sample?: { messageID: string; time: number }
  api: ProjectApi
  directory: string
  sessionID: string
  onFile: (path: string, ownerSession: string) => void
}) {
  const outputs = createMemo(() =>
    writtenFiles(
      props.rows.filter((row) => row.info.role === "assistant").flatMap((row) => row.parts),
      { canonicalOnly: true, resolve: workspaceReceiptPath },
    ),
  )
  const FileButtons = () => (
    <For each={outputs()}>
      {(path) => (
        <button title={path} onClick={() => props.onFile(path, props.sessionID)}>
          {path.split(/[\\/]/).at(-1)}
        </button>
      )}
    </For>
  )
  return (
    <>
      <For
        each={props.rows.filter(
          (row) =>
            (props.worker !== "Reviewer" || row.info.role === "assistant") &&
            (importRecord(row) ||
              (shown(row) &&
                (row.parts.some(
                  (part) =>
                    (part.type === "text" && !part.ignored && !part.synthetic && part.text.trim()) ||
                    (row.info.role === "user" && part.type === "file"),
                ) ||
                  (row.info.role === "assistant" && row.info.error)))),
        )}
      >
        {(row) => {
          const record = importRecord(row)
          if (record)
            return (
              <details class="lite-muted">
                <summary>Claude Science import record</summary>
                <p class="lite-user-text">{record}</p>
              </details>
            )
          const author = () => {
            if (row.info.role === "user") return props.worker ? "Worker input" : "Your message"
            return props.worker ?? "Assistant reply"
          }
          const rate = () => {
            if (row.info.role !== "assistant") return
            const value = replyRate({
              info: row.info,
              parts: row.parts,
              active: row.info.id === props.activeReplyID,
              sampledAt: props.sample?.messageID === row.info.id ? props.sample.time : undefined,
            })
            if (value.kind === "measured" || value.kind === "average" || value.kind === "estimate") return value
          }
          return (
            <article
              class="lite-turn"
              classList={{ "lite-user-message": row.info.role === "user" && !props.worker }}
              data-role={row.info.role}
              aria-label={author()}
              title={clock(row.info.time.created)}
            >
              <div class="lite-turn-body">
                <Show when={props.worker}>
                  <small class="lite-worker-author">{author()}</small>
                </Show>
                <For
                  each={row.parts.filter(
                    (p): p is Extract<Part, { type: "text" }> => p.type === "text" && !p.ignored && !p.synthetic,
                  )}
                >
                  {(part) => (
                    <Show when={row.info.role === "assistant"} fallback={<p class="lite-user-text">{part.text}</p>}>
                      <Suspense fallback={<p class="lite-user-text">{part.text}</p>}>
                        <Markdown
                          text={part.text}
                          request={props.api.request}
                          directory={props.directory}
                          sessionID={props.sessionID}
                          onFile={(path) => props.onFile(path, props.sessionID)}
                        />
                      </Suspense>
                    </Show>
                  )}
                </For>
                <Show when={row.info.role === "user"}>
                  <MessageAttachments
                    files={row.parts.filter((p): p is Extract<Part, { type: "file" }> => p.type === "file")}
                    directory={props.directory}
                    onFile={(path) => props.onFile(path, props.sessionID)}
                  />
                </Show>
                <Show when={row.info.role === "assistant" && row.info.error}>
                  {(err) => <p class="lite-warning">{failure(err())}</p>}
                </Show>
                <Show when={rate()}>
                  {(value) => (
                    <small class="lite-turn-rate" title={value().title}>
                      {value().text}
                    </small>
                  )}
                </Show>
              </div>
            </article>
          )
        }}
      </For>
      <Show when={outputs().length}>
        <section class="lite-outputs" aria-label="Files written">
          <Show
            when={outputs().length > 3}
            fallback={
              <>
                <h3>Files written</h3>
                <FileButtons />
              </>
            }
          >
            <details>
              <summary>Files written ({outputs().length})</summary>
              <FileButtons />
            </details>
          </Show>
        </section>
      </Show>
    </>
  )
}

type HistoryRow = SessionMessagesResponse[number] & { id: string }
const historyPageSize = 36

export default function Thread(props: {
  api: ProjectApi
  project: string
  directory: string
  sessionID: string
  scroller: HTMLDivElement
  onBrowseHistory: () => void
  workersMount: HTMLDivElement
  workersOpen: boolean
  onFile: (path: string, ownerSession: string) => void
  runMessageID: string
  active: boolean
  onRate: (rate: RateDisplay) => void
  onPhase: (phase: string) => void
  onRun: (id?: string, messageID?: string) => void
  onState: (value: string) => void
  onChange: () => void
}) {
  const [s, set] = createStore({
    rows: [] as HistoryRow[],
    children: undefined as Session[] | undefined,
    reviews: {} as Record<string, { model: string; status: string }>,
    status: {} as Record<string, SessionStatus>,
    details: {} as Record<string, HistoryRow[]>,
    expanded: "",
    permissions: [] as PermissionRequest[],
    questions: [] as QuestionRequest[],
    decisionOwners: {} as Record<string, string>,
    error: "",
    initial: true,
    more: false,
    limit: historyPageSize,
    loadingOlder: false,
    olderError: "",
    sample: { messageID: "", time: 0 },
  })
  const activeReply = createMemo(() => {
    if (!props.active || !props.runMessageID) return
    const start = s.rows.findIndex((row) => row.info.id === props.runMessageID)
    // Joined messages share the original run receipt. Later assistant steps
    // can therefore have a different parent from that receipt's message.
    return s.rows.findLast(
      (row, index) =>
        row.info.role === "assistant" &&
        shown(row) &&
        (row.info.parentID === props.runMessageID || (start >= 0 ? index > start : !row.info.time.completed)),
    )
  })
  createEffect(() => {
    const last = activeReply()
    const waiting = s.permissions.length || s.questions.length
    const part = last?.parts.findLast(
      (p) =>
        p.type === "tool" ||
        p.type === "reasoning" ||
        (p.type === "text" && !p.ignored && !p.synthetic && !!p.text.trim()),
    )
    const phase = waiting
      ? "Waiting for your reply"
      : part?.type === "tool" && (part.state.status === "running" || part.state.status === "pending")
        ? "Running a tool"
        : part?.type === "text"
          ? "Responding"
          : "Thinking"
    props.onPhase(phase)
  })
  createEffect(() => {
    const row = props.active ? activeReply() : s.rows.findLast((row) => row.info.role === "assistant" && shown(row))
    if (!row || row.info.role !== "assistant") {
      props.onRate(props.active ? pendingRate : idleRate)
      return
    }
    props.onRate(
      replyRate({
        info: row.info,
        parts: row.parts,
        active: props.active,
        sampledAt: s.sample.messageID === row.info.id ? s.sample.time : undefined,
      }),
    )
  })
  const recordedWorkers = createMemo(() => {
    const records = new Map(Object.entries(s.reviews))
    for (const row of s.rows) {
      for (const part of row.parts) {
        if (part.type !== "tool" || part.tool !== "task" || part.state.status === "pending") continue
        const metadata = part.state.metadata
        if (!metadata || typeof metadata.sessionId !== "string") continue
        const profile = object(metadata.profile)
        const model = object(metadata.model)
        const label = [model?.modelID, profile?.variant].filter((v): v is string => typeof v === "string").join(" · ")
        const state = taskPhase({
          status: part.state.status,
          metadata,
          error: part.state.status === "error" ? part.state.error : undefined,
          childBusy: s.status[metadata.sessionId]?.type === "busy",
        })
        records.set(metadata.sessionId, { model: label, status: phases[state] })
      }
    }
    return records
  })
  const abort = new AbortController()
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let epoch = 0
  let eventStream: AbortController | undefined
  const runtime = createOpenScienceRuntime({
    baseUrl: server,
    projectID: props.project,
    directory: props.directory,
    fetch: openscienceFetch,
  })
  async function historyRows(id: string, limit: number) {
    const { data } = await (
      await props.api.client()
    ).session.messages({ sessionID: id, limit }, { throwOnError: true, signal: abort.signal })
    // Stable row and part IDs preserve the browser's text selection across history refreshes.
    return data.map((row) => ({ ...row, id: row.info.id }))
  }
  let historyVersion = 0
  async function refreshHistory() {
    const version = ++historyVersion
    const limit = Math.max(s.limit, s.rows.length)
    const rows = await historyRows(props.sessionID, limit + 1)
    if (abort.signal.aborted || historyVersion !== version) return
    const recent = rows.slice(-limit)
    // A shorter refresh can finish after the reader has expanded the window.
    const prefix = rows.length > limit ? s.rows.filter((row) => row.id < recent[0].id) : []
    batch(() => {
      set("rows", reconcile([...prefix, ...recent]))
      if (!prefix.length) set("more", rows.length > limit)
      set("limit", Math.max(s.limit, limit))
    })
  }
  async function loadChildren() {
    const [children, status] = await Promise.all([
      (await props.api.client()).session.children(
        { sessionID: props.sessionID },
        { throwOnError: true, signal: abort.signal },
      ),
      (await props.api.client()).session.status(undefined, { throwOnError: true, signal: abort.signal }),
    ])
    if (abort.signal.aborted) return
    set("children", reconcile(children.data))
    set("status", reconcile(status.data))
    if (props.workersOpen && s.expanded) await showDetail(s.expanded)
  }
  async function showDetail(id: string) {
    try {
      const rows = await historyRows(id, 36)
      if (!abort.signal.aborted) set("details", id, reconcile(rows))
    } catch (err) {
      if (!abort.signal.aborted) set("error", failure(err))
    }
  }
  createEffect(() => {
    if (props.workersOpen && s.expanded) void showDetail(s.expanded)
  })
  const loadingOwners = new Set<string>()
  async function loadDecisionOwner(id: string) {
    if (
      id === props.sessionID ||
      s.decisionOwners[id] ||
      s.children?.some((child) => child.id === id) ||
      loadingOwners.has(id)
    )
      return
    loadingOwners.add(id)
    try {
      const client = await props.api.client()
      const { data } = await client.session.get({ sessionID: id }, { throwOnError: true, signal: abort.signal })
      if (!abort.signal.aborted) set("decisionOwners", id, data.title)
    } catch {
      // Show the session ID when a worker title is unavailable.
    } finally {
      loadingOwners.delete(id)
    }
  }
  let snapshotGeneration = 0
  async function readState() {
    const generation = ++snapshotGeneration
    const snapshot = await runtime.snapshot({ sessionID: props.sessionID })
    if (abort.signal.aborted || generation !== snapshotGeneration) return snapshot.latestSequence
    set(
      "reviews",
      reconcile(
        Object.fromEntries(
          snapshot.runs.flatMap((run) =>
            run.review
              ? [
                  [
                    run.review.sessionID,
                    {
                      model: [run.review.modelID, run.review.variant].filter(Boolean).join(" · "),
                      status: run.reviewError ? "Stopped" : run.review.completed ? "Completed" : "Reviewing",
                    },
                  ],
                ]
              : [],
          ),
        ),
      ),
    )
    const last = [...snapshot.runs].sort((a, b) => b.acceptedAt - a.acceptedAt)[0]
    props.onRun(
      last && ["accepted", "running"].includes(last.state) ? last.runID : undefined,
      last && ["accepted", "running"].includes(last.state) ? last.messageID : undefined,
    )
    props.onState(
      !last
        ? "Ready"
        : {
            accepted: "Accepted",
            running: "Running",
            completed: "Completed",
            failed: "Run failed",
            cancelled: "Stopped",
            interrupted: "Interrupted",
          }[last.state],
    )
    if (last?.error && (last.state === "failed" || last.state === "interrupted")) set("error", last.error.message)
    else if (last?.reviewError) set("error", last.reviewError)
    set("permissions", reconcile(snapshot.permissions))
    set("questions", reconcile(snapshot.questions))
    for (const request of [...snapshot.permissions, ...snapshot.questions]) void loadDecisionOwner(request.sessionID)
    return snapshot.latestSequence
  }
  async function baseline() {
    const cursor = await readState()
    await refreshHistory()
    if (abort.signal.aborted) return cursor
    set("initial", false)
    await loadChildren()
    return cursor
  }
  function scheduleRefresh() {
    if (refreshTimer || abort.signal.aborted) return
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      void Promise.all([readState(), loadChildren()]).catch((err) => {
        if (!abort.signal.aborted) set("error", failure(err))
      })
    }, 160)
  }
  function event(item: RuntimeEvent) {
    const { type, properties } = item
    if (type === "message.updated") {
      const info = object(properties.info)
      if (
        !info ||
        info.sessionID !== props.sessionID ||
        (info.role !== "assistant" && info.role !== "user") ||
        typeof info.id !== "string"
      )
        return
      const message = info as Message
      const index = s.rows.findIndex((row) => row.info.id === message.id)
      if (index < 0) set("rows", s.rows.length, { id: message.id, info: message, parts: [] })
      else set("rows", index, "info", message)
      return
    }
    if (type === "message.part.updated") {
      const part = object(properties.part)
      if (!part) return
      if (part.type === "tool" && part.tool === "task") scheduleRefresh()
      if (part.sessionID !== props.sessionID || typeof part.id !== "string" || typeof part.messageID !== "string")
        return
      const row = s.rows.findIndex((row) => row.info.id === part.messageID)
      if (row < 0) return
      if (part.type === "text" || part.type === "reasoning")
        set("sample", { messageID: part.messageID, time: item.time })
      const target = s.rows[row].parts.findIndex((p) => p.id === part.id)
      if (target < 0) set("rows", row, "parts", s.rows[row].parts.length, part as Part)
      else set("rows", row, "parts", target, part as Part)
      return
    }
    if (type === "message.part.removed" && properties.sessionID === props.sessionID) {
      set(
        "rows",
        produce((rows) => {
          const row = rows.find((r) => r.info.id === properties.messageID)
          if (row) row.parts = row.parts.filter((p) => p.id !== properties.partID)
        }),
      )
      return
    }
    if (type === "message.removed" && properties.sessionID === props.sessionID) {
      set(
        "rows",
        s.rows.filter((row) => row.info.id !== properties.messageID),
      )
      return
    }
    if (type === "lite.review.updated") {
      if (typeof properties.error === "string" && properties.error) set("error", properties.error)
      scheduleRefresh()
      return
    }
    if (type === "session.status") {
      scheduleRefresh()
      return
    }
    if (type.startsWith("permission.") || type.startsWith("question.")) {
      scheduleRefresh()
      return
    }
    if (type.startsWith("runtime.")) {
      scheduleRefresh()
      if (type === "runtime.accepted") {
        props.onRun(item.runID)
        props.onState("Accepted")
      } else {
        props.onChange()
        void refreshHistory().catch(() => undefined)
      }
    }
  }
  async function listen() {
    const gen = ++epoch
    eventStream?.abort()
    const active = new AbortController()
    eventStream = active
    try {
      while (!abort.signal.aborted && epoch === gen) {
        const cursor = await retry(
          () => {
            active.signal.throwIfAborted()
            return baseline()
          },
          { delay: 180 },
        )
        if (abort.signal.aborted || epoch !== gen) return
        try {
          for await (const item of runtime.events({
            sessionID: props.sessionID,
            afterSequence: cursor,
            signal: active.signal,
          })) {
            if (abort.signal.aborted || epoch !== gen) return
            event(item)
          }
        } catch (err) {
          if (err instanceof RuntimeEventCursorError) continue
          throw err
        }
        break
      }
    } catch (err) {
      if (!active.signal.aborted && !abort.signal.aborted) {
        set("error", failure(err))
        set("initial", false)
      }
    }
  }
  onMount(() => {
    const scroller = props.scroller
    let previous = scroller.scrollTop
    const scroll = () => {
      const top = Math.max(0, scroller.scrollTop)
      const up = top < previous
      previous = top
      if (up && top <= 160 && !s.olderError) void older()
    }
    const wheel = (e: WheelEvent) => {
      // A page of hidden tool steps can fit without emitting a scroll event.
      if (scroller.scrollTop <= 0 && e.deltaY < 0 && !e.ctrlKey && !s.olderError) void older()
    }
    scroller.addEventListener("scroll", scroll, { passive: true })
    scroller.addEventListener("wheel", wheel, { passive: true })
    onCleanup(() => {
      scroller.removeEventListener("scroll", scroll)
      scroller.removeEventListener("wheel", wheel)
    })
    void listen()
  })
  onCleanup(() => {
    abort.abort()
    eventStream?.abort()
    clearTimeout(refreshTimer)
  })
  async function older() {
    const first = s.rows[0]?.id
    if (!s.more || !first) return
    props.onBrowseHistory()
    if (s.loadingOlder) return
    set({ loadingOlder: true, olderError: "" })
    const limit = Math.max(s.rows.length, s.limit) + historyPageSize
    try {
      const rows = await historyRows(props.sessionID, limit + 1)
      if (abort.signal.aborted) return
      const scroller = props.scroller
      const top = scroller.getBoundingClientRect().top
      const anchor = Array.from(scroller.querySelectorAll(".lite-turn, .lite-transcript > details")).find(
        (element) => element.getBoundingClientRect().bottom > top,
      )
      const offset = anchor?.getBoundingClientRect().top
      // The tail may have streamed more parts while this page was in flight.
      const oldest = s.rows[0]?.id ?? first
      const earlier = rows.slice(-limit).filter((row) => row.id < first && row.id < oldest)
      batch(() => {
        set("rows", [...earlier, ...s.rows])
        set("limit", Math.max(s.limit, limit))
        set("more", rows.length > limit)
      })
      if (anchor?.isConnected && offset !== undefined) scroller.scrollTop += anchor.getBoundingClientRect().top - offset
    } catch (err) {
      if (!abort.signal.aborted) set("olderError", failure(err))
    } finally {
      if (!abort.signal.aborted) set("loadingOlder", false)
    }
  }
  return (
    <div data-testid="lite-transcript" class="lite-transcript">
      <Show when={s.more}>
        <Show when={s.olderError}>
          {(error) => (
            <p role="alert" class="lite-warning">
              {error()}
            </p>
          )}
        </Show>
        <button class="lite-link" disabled={s.loadingOlder} onClick={() => void older()}>
          {s.loadingOlder
            ? "Loading earlier messages…"
            : s.olderError
              ? "Retry loading earlier messages"
              : "Load earlier messages"}
        </button>
      </Show>
      <Show when={s.initial}>
        <p class="lite-muted">Opening conversation…</p>
      </Show>
      <Show when={s.error}>
        <p role="alert" class="lite-warning">
          {s.error}{" "}
          <button
            onClick={() => {
              set("error", "")
              void listen()
            }}
          >
            Reconnect
          </button>
        </p>
      </Show>
      <Messages
        rows={s.rows}
        activeReplyID={activeReply()?.info.id}
        sample={s.sample}
        api={props.api}
        sessionID={props.sessionID}
        directory={props.directory}
        onFile={props.onFile}
      />
      <Portal mount={props.workersMount}>
        <Show when={props.workersOpen}>
          <Show when={s.children} fallback={<p class="lite-muted">{s.error || "Loading workers…"}</p>}>
            <For each={s.children} fallback={<p class="lite-muted">No workers in this conversation.</p>}>
              {(child) => (
                <div class="lite-worker" data-testid="lite-child">
                  <div class="lite-worker-line">
                    <button
                      aria-expanded={s.expanded === child.id}
                      onClick={() => set("expanded", s.expanded === child.id ? "" : child.id)}
                    >
                      <span aria-hidden="true">{s.expanded === child.id ? "⌄" : "›"}</span> {child.title}
                    </button>
                    <Show when={recordedWorkers().get(child.id)?.model}>
                      {(label) => (
                        <small class="lite-worker-model" title={label()}>
                          {label()}
                        </small>
                      )}
                    </Show>
                    <small>
                      {s.status[child.id]?.type === "busy"
                        ? "Running"
                        : s.status[child.id]?.type === "retry"
                          ? "Retrying"
                          : recordedWorkers().get(child.id)?.status || "Idle"}
                    </small>
                    <Show when={s.status[child.id] && s.status[child.id]?.type !== "idle"}>
                      <button
                        onClick={() =>
                          void props.api
                            .client()
                            .then((client) => client.session.abort({ sessionID: child.id }, { throwOnError: true }))
                            .then(loadChildren)
                            .catch((err) => set("error", failure(err)))
                        }
                      >
                        Stop
                      </button>
                    </Show>
                  </div>
                  <Show when={s.expanded === child.id}>
                    <Messages
                      worker={s.reviews[child.id] ? "Reviewer" : "Worker"}
                      rows={s.details[child.id] ?? []}
                      api={props.api}
                      sessionID={child.id}
                      directory={props.directory}
                      onFile={props.onFile}
                    />
                    <Show when={s.reviews[child.id] && s.details[child.id]?.length}>
                      <details class="lite-review-input">
                        <summary>Review input</summary>
                        <For each={s.details[child.id]?.filter((row) => row.info.role === "user")}>
                          {(row) => (
                            <For each={row.parts}>
                              {(part) => (
                                <Show when={part.type === "text" && !part.ignored && !part.synthetic && part.text}>
                                  {(text) => <pre>{text()}</pre>}
                                </Show>
                              )}
                            </For>
                          )}
                        </For>
                      </details>
                    </Show>
                  </Show>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </Portal>
      <PendingDecisions
        permissions={s.permissions}
        questions={s.questions}
        owner={(id) =>
          id === props.sessionID
            ? "Main conversation"
            : "Worker · " + (s.children?.find((c) => c.id === id)?.title ?? s.decisionOwners[id] ?? id)
        }
        decide={(input) => runtime.decide(input)}
        refresh={readState}
      />
    </div>
  )
}
