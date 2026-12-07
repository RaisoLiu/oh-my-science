import { createEffect, createMemo, For, Show, Suspense, lazy, onCleanup, onMount } from "solid-js"
import { taskPhase, writtenFiles, type TaskPhase } from "@synsci/ui/tool-display"
import { workspaceReceiptPath } from "@/utils/markdown-assets"
import { isContinuationCarrier } from "@synsci/ui/session-turn-carrier"
import { retry } from "@synsci/util/retry"
import { createStore, produce, reconcile } from "solid-js/store"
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
import { outputThroughput } from "./throughput"
import PendingDecisions from "./PendingDecisions"

const Markdown = lazy(() => import("./Markdown"))
const clock = (time: number) =>
  new Date(time).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })
function shown(row: SessionMessagesResponse[number]) {
  return !isContinuationCarrier(row.info, row.parts) && !(row.info.role === "assistant" && row.info.summary)
}
function object(input: unknown): Record<string, unknown> | undefined {
  return !!input && typeof input === "object" ? (input as Record<string, unknown>) : undefined
}

const phases: Record<TaskPhase, string> = {
  preparing: "準備中",
  queued: "排隊中",
  running: "執行中",
  failed_to_start: "啟動失敗",
  failed: "失敗",
  partial: "部分完成",
  timed_out: "已逾時",
  cancelled: "已停止",
  completed: "已完成",
}

function Messages(props: {
  rows: SessionMessagesResponse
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
  return (
    <>
      <For
        each={props.rows.filter(
          (row) =>
            shown(row) &&
            (row.parts.some((part) => part.type === "text" && !part.ignored && !part.synthetic && part.text.trim()) ||
              (row.info.role === "assistant" && row.info.error)),
        )}
      >
        {(row) => (
          <article class="lite-turn" data-role={row.info.role}>
            <div class="lite-avatar" aria-hidden="true">
              {row.info.role === "assistant" ? <img src="/synthetic-sciences.svg" alt="" /> : "你"}
            </div>
            <div class="lite-turn-body">
              <header>
                <strong>{row.info.role === "assistant" ? "OpenScience" : "你"}</strong>
                <time>{clock(row.info.time.created)}</time>
                <Show when={row.info.role === "assistant" && outputThroughput(row.parts)}>
                  {(rate) => (
                    <small
                      class="lite-turn-rate"
                      title={`${rate().tokens} 個輸出 token ÷ ${(rate().durationMs / 1000).toFixed(2)} 秒。含推理 token 與首 token 等待，扣除步驟間的工具執行時間。`}
                    >
                      {rate().tokensPerSecond.toLocaleString("en-US", {
                        maximumSignificantDigits: 3,
                        useGrouping: false,
                      })}{" "}
                      token/s
                    </small>
                  )}
                </Show>
              </header>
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
              <Show when={row.info.role === "assistant" && row.info.error}>
                {(err) => <p class="lite-warning">{failure(err())}</p>}
              </Show>
            </div>
          </article>
        )}
      </For>
      <Show when={outputs().length}>
        <section class="lite-outputs" aria-label="寫入的檔案">
          <h3>寫入的檔案</h3>
          <For each={outputs()}>
            {(path) => (
              <button title={path} onClick={() => props.onFile(path, props.sessionID)}>
                {path.split(/[\\/]/).at(-1)}
              </button>
            )}
          </For>
        </section>
      </Show>
    </>
  )
}

export default function Thread(props: {
  api: ProjectApi
  project: string
  directory: string
  sessionID: string
  onFile: (path: string, ownerSession: string) => void
  runMessageID: string
  onPhase: (phase: string) => void
  onRun: (id?: string, messageID?: string) => void
  onState: (value: string) => void
  onChange: () => void
}) {
  const [s, set] = createStore({
    rows: [] as SessionMessagesResponse,
    children: [] as Session[],
    status: {} as Record<string, SessionStatus>,
    details: {} as Record<string, SessionMessagesResponse>,
    expanded: "",
    permissions: [] as PermissionRequest[],
    questions: [] as QuestionRequest[],
    decisionOwners: {} as Record<string, string>,
    error: "",
    initial: true,
    more: false,
    limit: 36,
  })
  createEffect(() => {
    const last = s.rows.findLast((row) => row.info.role === "assistant" && row.info.parentID === props.runMessageID)
    const waiting = s.permissions.length || s.questions.length
    const part = last?.parts.findLast(
      (p) =>
        p.type === "tool" ||
        p.type === "reasoning" ||
        (p.type === "text" && !p.ignored && !p.synthetic && !!p.text.trim()),
    )
    const phase = waiting
      ? "等待你的回覆"
      : part?.type === "tool" && (part.state.status === "running" || part.state.status === "pending")
        ? "正在執行工具"
        : part?.type === "text"
          ? "正在回覆"
          : "LLM 正在思考"
    props.onPhase(phase)
  })
  const recordedWorkers = createMemo(() => {
    const records = new Map<string, { model: string; status: string }>()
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
  async function historyRows(id = props.sessionID, limit = s.limit) {
    return (
      await (
        await props.api.client()
      ).session.messages({ sessionID: id, limit }, { throwOnError: true, signal: abort.signal })
    ).data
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
    if (s.expanded) await showDetail(s.expanded)
  }
  async function showDetail(id: string) {
    try {
      const rows = await historyRows(id, 36)
      if (!abort.signal.aborted) set("details", id, reconcile(rows, { key: null }))
    } catch (err) {
      if (!abort.signal.aborted) set("error", failure(err))
    }
  }
  const loadingOwners = new Set<string>()
  async function loadDecisionOwner(id: string) {
    if (
      id === props.sessionID ||
      s.decisionOwners[id] ||
      s.children.some((child) => child.id === id) ||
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
    const last = [...snapshot.runs].sort((a, b) => b.acceptedAt - a.acceptedAt)[0]
    props.onRun(
      last && ["accepted", "running"].includes(last.state) ? last.runID : undefined,
      last && ["accepted", "running"].includes(last.state) ? last.messageID : undefined,
    )
    props.onState(
      !last
        ? "就緒"
        : {
            accepted: "已接單",
            running: "執行中",
            completed: "已完成",
            failed: "執行失敗",
            cancelled: "已停止",
            interrupted: "執行已中斷",
          }[last.state],
    )
    if (last?.error && (last.state === "failed" || last.state === "interrupted")) set("error", last.error.message)
    set("permissions", reconcile(snapshot.permissions))
    set("questions", reconcile(snapshot.questions))
    for (const request of [...snapshot.permissions, ...snapshot.questions]) void loadDecisionOwner(request.sessionID)
    return snapshot.latestSequence
  }
  async function baseline() {
    const cursor = await readState()
    const rows = await historyRows()
    if (abort.signal.aborted) return cursor
    set("rows", reconcile(rows, { key: null }))
    set("more", rows.length === s.limit)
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
      if (index < 0) set("rows", s.rows.length, { info: message, parts: [] })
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
        props.onState("已接單")
      } else {
        props.onChange()
        void historyRows()
          .then((rows) => {
            if (!abort.signal.aborted) set("rows", reconcile(rows, { key: null }))
          })
          .catch(() => undefined)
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
  onMount(() => void listen())
  onCleanup(() => {
    abort.abort()
    eventStream?.abort()
    clearTimeout(refreshTimer)
  })
  async function older() {
    const rows = await historyRows(props.sessionID, s.limit + 36)
    if (abort.signal.aborted) return
    set("limit", s.limit + 36)
    // Preserve any newer parts delivered while reading the longer history.
    const previous = new Set(s.rows.map((r) => r.info.id))
    set("rows", [...rows.filter((r) => !previous.has(r.info.id)), ...s.rows])
    set("more", rows.length === s.limit)
  }
  return (
    <div data-testid="lite-transcript" class="lite-transcript">
      <Show when={s.more}>
        <button class="lite-link" onClick={() => void older().catch((err) => set("error", failure(err)))}>
          載入較早訊息
        </button>
      </Show>
      <Show when={s.initial}>
        <p class="lite-muted">正在開啟對話…</p>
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
            重新連線
          </button>
        </p>
      </Show>
      <Messages
        rows={s.rows}
        api={props.api}
        sessionID={props.sessionID}
        directory={props.directory}
        onFile={props.onFile}
      />
      <Show when={s.children.length}>
        <section class="lite-workers">
          <h3>
            子任務 <span>{s.children.length}</span>
          </h3>
          <For each={s.children}>
            {(child) => (
              <div class="lite-worker" data-testid="lite-child">
                <div class="lite-worker-line">
                  <button
                    aria-expanded={s.expanded === child.id}
                    onClick={() => {
                      set("expanded", s.expanded === child.id ? "" : child.id)
                      if (s.expanded) void showDetail(child.id)
                    }}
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
                      ? "執行中"
                      : s.status[child.id]?.type === "retry"
                        ? "重試中"
                        : recordedWorkers().get(child.id)?.status || "閒置"}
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
                      停止
                    </button>
                  </Show>
                </div>
                <Show when={s.expanded === child.id}>
                  <Messages
                    rows={s.details[child.id] ?? []}
                    api={props.api}
                    sessionID={child.id}
                    directory={props.directory}
                    onFile={props.onFile}
                  />
                </Show>
              </div>
            )}
          </For>
        </section>
      </Show>
      <PendingDecisions
        permissions={s.permissions}
        questions={s.questions}
        owner={(id) =>
          id === props.sessionID
            ? "主對話"
            : "子任務 · " + (s.children.find((c) => c.id === id)?.title ?? s.decisionOwners[id] ?? id)
        }
        decide={(input) => runtime.decide(input)}
        refresh={readState}
      />
    </div>
  )
}
