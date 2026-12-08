import { createEffect, createMemo, createResource, For, lazy, on, onCleanup, Show, Suspense } from "solid-js"
import { createStore } from "solid-js/store"
import { useDialog } from "@synsci/ui/context/dialog"
import { SessionTurn } from "@synsci/ui/session-turn"
import { isContinuationCarrier } from "@synsci/ui/session-turn-carrier"
import { Diff } from "@synsci/ui/diff"
import { uiStore } from "@/atlas/store/ui"
import { confirmDialog, promptDialog } from "@/atlas/dialogs"
import { SessionContextUsage } from "@/components/session-context-usage"
import { sessionCommands, runSessionCommand } from "./session-commands"
import { undoPreview, shouldConfirmUndo } from "@/pages/session-undo"
import { useLocal } from "@/context/local"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { DialogImportSession } from "@/components/dialog-import-session"
import { DialogGitHubPublication } from "@/components/dialog-github-publication"
import { SessionReviewDialog } from "@/artifacts/SessionReviewDialog"
import { failure } from "./api"
import { downloadJSON } from "./download"
import type { LiteToolsProps } from "./LiteTools"

const Composer = lazy(() => import("@/components/prompt-input").then((m) => ({ default: m.PromptInput })))

function ResearchComposer(props: { onSubmit: () => void }) {
  const sdk = useSDK()
  const local = useLocal()
  const [profile, { refetch }] = createResource(
    () => sdk.scope,
    async () =>
      (await sdk.client.config.liteRoles({}, { throwOnError: true })).data.roles.find((role) => role.id === "main"),
  )
  const reload = () => void refetch()
  window.addEventListener("openscience:lite-roles", reload)
  onCleanup(() => window.removeEventListener("openscience:lite-roles", reload))
  createEffect(
    on(
      [() => (profile.error ? undefined : profile()), () => local.agent.current()?.name, () => local.model.ready()],
      ([main, agent, ready]) => {
        if (!ready || agent !== "research" || !main?.providerID || !main.modelID) return
        local.model.set({ providerID: main.providerID, modelID: main.modelID })
        local.model.variant.set(main.variant)
      },
    ),
  )
  return (
    <Show
      when={!profile.error}
      fallback={
        <p role="alert">
          {failure(profile.error)} <button onClick={reload}>Retry</button>
        </p>
      }
    >
      <Show when={!profile.loading} fallback={<p role="status">Loading the main conversation model…</p>}>
        <Composer lite onSubmit={props.onSubmit} />
      </Show>
    </Show>
  )
}

export default function LiteSessionTools(props: LiteToolsProps & { focusSession: string; focusMessage: string }) {
  const sdk = useSDK()
  const sync = useSync()
  const dialog = useDialog()
  const [state, set] = createStore({
    busy: false,
    note: "",
    error: "",
    composer: false,
    activity: false,
    changes: false,
    expanded: {} as Record<string, boolean>,
  })
  let composerDetails: HTMLDetailsElement | undefined
  createEffect(() => {
    if (!uiStore.prefill() || !composerDetails) return
    composerDetails.open = true
    set("composer", true)
  })
  const id = () => (props.sessionID && props.sessionID !== "new" ? props.sessionID : undefined)
  const [ready, { refetch: hydrate }] = createResource(id, async (sessionID) => {
    await sync.session.sync(sessionID, { refresh: true })
    return sessionID
  })
  const [sessions, { refetch: list }] = createResource(
    () => sdk.scope,
    async () => (await sdk.client.session.list({ roots: true }, { throwOnError: true })).data,
  )
  const [diffs, { refetch: refreshDiff }] = createResource(
    () => state.changes && id(),
    async (sessionID) => (await sdk.client.session.diff({ sessionID }, { throwOnError: true })).data,
  )
  const session = createMemo(() => (id() ? sync.session.get(id()!) : undefined))
  const turns = createMemo(() => {
    const sessionID = id()
    if (!sessionID) return []
    return (sync.data.message[sessionID] ?? []).filter(
      (message) =>
        message.role === "user" &&
        !isContinuationCarrier(message, sync.data.part[message.id]) &&
        (!session()?.revert || message.id < session()!.revert!.messageID),
    )
  })
  createEffect(
    on([() => props.focusSession, id], ([focus, selected]) => {
      if (focus && focus === selected) set("activity", true)
    }),
  )
  const [focusTurn] = createResource(
    () =>
      props.focusSession === id() && props.focusMessage
        ? ([props.focusSession, props.focusMessage] as const)
        : undefined,
    async ([sessionID, messageID]) => {
      set("activity", true)
      await sync.session.sync(sessionID)
      while (
        id() === sessionID &&
        sync.session.history.more(sessionID) &&
        (sync.data.message[sessionID]?.[0]?.id ?? "") > messageID
      ) {
        await sync.session.history.loadMore(sessionID)
      }
      if (id() !== sessionID) return
      const found = turns().findLast((turn) => turn.id <= messageID)
      return found?.id
    },
  )
  createEffect(() => {
    const target = !focusTurn.error && focusTurn()
    if (target)
      requestAnimationFrame(() => document.getElementById("lite-turn-" + target)?.scrollIntoView({ block: "center" }))
  })
  const archived = () => (sessions.error ? [] : (sessions()?.filter((item) => item.time.archived) ?? []))
  const running = () => {
    const sessionID = id()
    return sessionID && (sync.data.session_status[sessionID]?.type ?? "idle") !== "idle"
  }
  async function action(work: () => Promise<void>, note?: string) {
    if (state.busy) return
    set({ busy: true, error: "", note: "" })
    try {
      await work()
      if (note) set("note", note)
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("busy", false)
    }
  }
  async function refresh() {
    await list()
    props.onRefresh()
  }
  async function openSession(sessionID: string) {
    await refresh()
    props.onSession(sessionID)
  }
  function importSession() {
    const client = sdk.client.session
    dialog.show(() => (
      <DialogImportSession
        api={{
          runProject: async () => {
            const { data } = await client.importProject({}, { throwOnError: true })
            await refresh()
            return data
          },
          list: (source) => client.importList({ source }, { throwOnError: true }).then((r) => r.data),
          folder: (source, sourceID) =>
            client.importFolder({ source, sourceID }, { throwOnError: true }).then((r) => r.data),
          run: (source, sourceID, folderAccess) =>
            client.import({ source, sourceID, folderAccess }, { throwOnError: true }).then((r) => r.data),
        }}
        onImported={(result) => void action(() => openSession(result.sessionID))}
      />
    ))
  }
  function fork(sessionID: string, messageID?: string) {
    return action(async () => {
      const { data } = await sdk.client.session.fork({ sessionID, messageID }, { throwOnError: true })
      await openSession(data.id)
    })
  }
  function undo(sessionID: string, messageID: string) {
    return action(async () => {
      const preview = undoPreview(sync.data.message[sessionID] ?? [], sync.data.part, messageID, sdk.directory)
      if (
        shouldConfirmUndo(preview) &&
        !(await confirmDialog(dialog, {
          title: "Revert from this turn?",
          message: (
            <>
              <p>
                This will hide {preview.turns} turns and revert {preview.files.length} files. You can undo this before
                sending another message.
              </p>
              <Show when={preview.files.length}>
                <ul>
                  <For each={preview.files}>{(file) => <li>{file}</li>}</For>
                </ul>
              </Show>
            </>
          ),
          confirmLabel: "Revert",
        }))
      )
        return
      await sync.session.revert(sessionID, messageID)
      await hydrate()
      await refreshDiff()
      props.onRefresh()
    })
  }
  async function exportSession(sessionID: string) {
    const client = sdk.client.session
    const [info, messages] = await Promise.all([
      client.get({ sessionID }, { throwOnError: true }),
      client.messages({ sessionID }, { throwOnError: true }),
    ])
    downloadJSON(sessionID + ".json", { session: info.data, messages: messages.data })
  }
  return (
    <section class="lite-session-tools">
      <h2>{session()?.title || "Conversation tools"}</h2>
      <Show when={id()}>
        <SessionContextUsage variant="header" />
      </Show>
      <div class="lite-session-buttons">
        <button type="button" onClick={importSession}>
          Import a Codex or Claude Code conversation
        </button>
      </div>
      <Show when={state.error}>
        <p role="alert">{state.error}</p>
      </Show>
      <Show when={state.note}>
        <p role="status">{state.note}</p>
      </Show>
      <Show when={sessions.error}>
        <p role="alert">
          {failure(sessions.error)}{" "}
          <button type="button" onClick={() => void list()}>
            Retry
          </button>
        </p>
      </Show>
      <Show when={archived().length}>
        <details>
          <summary>Archived conversations ({archived().length})</summary>
          <ul class="lite-archive-list">
            <For each={archived()}>
              {(item) => (
                <li>
                  {item.title}
                  <button
                    disabled={state.busy}
                    onClick={() =>
                      void action(async () => {
                        await sdk.client.session.update(
                          { sessionID: item.id, time: { archived: 0 } },
                          { throwOnError: true },
                        )
                        await openSession(item.id)
                      })
                    }
                  >
                    Restore conversation
                  </button>
                </li>
              )}
            </For>
          </ul>
        </details>
      </Show>
      <Show when={ready.error}>
        <p role="alert">
          {failure(ready.error)} <button onClick={() => void hydrate()}>Retry</button>
        </p>
      </Show>
      <Show when={id()} keyed>
        {(sessionID) => (
          <>
            <div class="lite-session-buttons">
              <button
                disabled={state.busy}
                onClick={() =>
                  void action(async () => {
                    const title = await promptDialog(dialog, {
                      title: "Rename conversation",
                      initial: session()?.title,
                    })
                    if (!title?.trim()) return
                    await sync.session.rename(sessionID, title.trim())
                    await refresh()
                  })
                }
              >
                Rename
              </button>
              <button
                disabled={state.busy}
                onClick={() =>
                  void action(async () => {
                    await sync.session.pin(sessionID, !session()?.time.pinned)
                    await refresh()
                  })
                }
              >
                {session()?.time.pinned ? "Unpin" : "Pin"}
              </button>
              <button disabled={state.busy} onClick={() => void fork(sessionID)}>
                Fork conversation
              </button>
              <button
                onClick={() =>
                  dialog.show(() => <SessionReviewDialog id={sessionID} title={session()?.title || "Session review"} />)
                }
              >
                Peer review
              </button>
              <button
                onClick={() =>
                  dialog.show(() => (
                    <DialogGitHubPublication sessionID={sessionID} title={session()?.title || "Session"} sdk={sdk} />
                  ))
                }
              >
                Publish task submission
              </button>
              <button disabled={state.busy} onClick={() => void action(() => exportSession(sessionID))}>
                Export JSON
              </button>
              <button
                disabled={state.busy}
                onClick={() =>
                  void action(async () => {
                    await sync.session.archive(sessionID)
                    await openSession("")
                  })
                }
              >
                Archive
              </button>
              <button
                disabled={state.busy}
                onClick={() =>
                  void action(async () => {
                    if (
                      !(await confirmDialog(dialog, {
                        title: "Permanently delete this conversation?",
                        message: session()?.title,
                        danger: true,
                        confirmLabel: "Delete",
                      }))
                    )
                      return
                    await sync.session.delete(sessionID)
                    await openSession("")
                  })
                }
              >
                Delete conversation
              </button>
            </div>
            <details>
              <summary>Conversation commands</summary>
              <div class="lite-session-buttons">
                <For each={sessionCommands}>
                  {([command, label]) => (
                    <button
                      disabled={state.busy}
                      onClick={() =>
                        void action(async () => {
                          await runSessionCommand(sdk, sync, sessionID, command)
                          await hydrate()
                          props.onRefresh()
                        }, "Ran /" + command)
                      }
                    >
                      {label}
                    </button>
                  )}
                </For>
              </div>
            </details>
            <details onToggle={(event) => set("changes", event.currentTarget.open)}>
              <summary>Files changed in this conversation</summary>
              <Show when={diffs.error}>
                <p role="alert">{failure(diffs.error)}</p>
              </Show>
              <Show
                when={state.changes && !diffs.loading && !diffs.error}
                fallback={<p role="status">Loading changes…</p>}
              >
                <button onClick={() => void refreshDiff()}>Refresh changes</button>
                <For each={diffs()} fallback={<p>No file changes.</p>}>
                  {(diff) => (
                    <details>
                      <summary>
                        {diff.file}　+{diff.additions} −{diff.deletions}
                      </summary>
                      <Diff
                        before={{ name: diff.file, contents: diff.before }}
                        after={{ name: diff.file, contents: diff.after }}
                      />
                    </details>
                  )}
                </For>
              </Show>
            </details>
            <details open={state.activity} onToggle={(event) => set("activity", event.currentTarget.open)}>
              <summary>Turn history, tool calls, and revert</summary>
              <Show when={state.activity}>
                <Show when={session()?.revert}>
                  <div class="lite-session-buttons">
                    <button
                      disabled={state.busy || !!running()}
                      onClick={() =>
                        void action(async () => {
                          await sync.session.unrevert(sessionID)
                          await hydrate()
                          await refreshDiff()
                          props.onRefresh()
                        })
                      }
                    >
                      Restore reverted conversation and files
                    </button>
                  </div>
                </Show>
                <Show when={sync.session.history.more(sessionID)}>
                  <button
                    disabled={sync.session.history.loading(sessionID)}
                    onClick={() => void action(() => sync.session.history.loadMore(sessionID))}
                  >
                    Load earlier turns
                  </button>
                </Show>
                <For
                  each={turns()}
                  fallback={<p>{ready.loading ? "Loading history…" : "No conversation history yet."}</p>}
                >
                  {(turn, index) => (
                    <article
                      class="lite-tool-turn"
                      id={"lite-turn-" + turn.id}
                      data-search-match={(!focusTurn.error && focusTurn() === turn.id) || undefined}
                    >
                      <SessionTurn
                        sessionID={sessionID}
                        messageID={turn.id}
                        lastUserMessageID={turns().at(-1)?.id}
                        stepsExpanded={state.expanded[turn.id] ?? false}
                        onStepsExpandedToggle={() => set("expanded", turn.id, (v) => !v)}
                      />
                      <div class="lite-session-buttons">
                        <button
                          disabled={state.busy || !!running() || !!session()?.revert}
                          onClick={() => void undo(sessionID, turn.id)}
                        >
                          Revert from this turn
                        </button>
                        <button disabled={state.busy} onClick={() => void fork(sessionID, turns()[index() + 1]?.id)}>
                          Fork from this turn
                        </button>
                      </div>
                    </article>
                  )}
                </For>
              </Show>
            </details>
          </>
        )}
      </Show>
      <Show when={!session()?.parentID}>
        <details
          ref={(el) => {
            composerDetails = el
          }}
          onToggle={(event) => {
            set("composer", event.currentTarget.open)
          }}
        >
          <summary>Advanced messages and attachments</summary>
          <Show when={state.composer}>
            <Suspense fallback={<p role="status">Loading message editor…</p>}>
              <ResearchComposer onSubmit={props.onRefresh} />
            </Suspense>
          </Show>
        </details>
      </Show>
    </section>
  )
}
