import type { Session } from "@synsci/sdk/v2/client"
import { LiteIcon } from "@synsci/ui/lite-icon"
import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { failure, json, type ProjectApi } from "./api"
import { conversationIcon } from "./conversation-icon"
import "./conversation-manager.css"

export type ConversationManagement = { kind: "archives" } | { kind: "actions"; session: Session }
export type ConversationChange = { kind: "deleted"; id: string } | { kind: "archived" | "restored"; session: Session }

export default function ConversationManager(props: {
  api: ProjectApi
  target: ConversationManagement
  onChanged(change: ConversationChange): void
  onClose(): void
}) {
  const [state, set] = createStore({
    selected: props.target.kind === "actions" ? props.target.session : undefined,
    confirming: false,
    busy: false,
    error: "",
    archived: [] as Session[],
    limit: 16,
    more: false,
    loading: false,
  })
  let dialog!: HTMLDialogElement
  const cancel = new AbortController()
  const heading = () =>
    state.confirming ? "Delete conversation?" : (state.selected?.title ?? "Archived conversations")

  async function loadArchive(limit: number) {
    if (state.loading) return
    set({ loading: true, error: "" })
    try {
      const rows = await json<Session[]>(
        await props.api.request(
          "/session",
          { signal: cancel.signal },
          {
            roots: true,
            archive: "archived",
            limit: limit + 1,
          },
        ),
      )
      if (!cancel.signal.aborted) set({ archived: rows.slice(0, limit), more: rows.length > limit, limit })
    } catch (err) {
      if (!cancel.signal.aborted) set("error", failure(err))
    } finally {
      if (!cancel.signal.aborted) set("loading", false)
    }
  }

  async function change(action: "archive" | "restore" | "delete") {
    const sessionID = state.selected?.id
    if (!sessionID || state.busy) return
    set({ busy: true, error: "" })
    try {
      const client = await props.api.client()
      if (cancel.signal.aborted) return
      if (action === "delete") {
        await client.session.delete({ sessionID }, { throwOnError: true })
        props.onChanged({ kind: "deleted", id: sessionID })
      } else {
        const { data } = await client.session.update(
          { sessionID, time: { archived: action === "archive" ? Date.now() : 0 } },
          { throwOnError: true },
        )
        props.onChanged({ kind: action === "restore" ? "restored" : "archived", session: data })
      }
    } catch (err) {
      if (!cancel.signal.aborted) set("error", failure(err))
    } finally {
      if (!cancel.signal.aborted) set("busy", false)
    }
  }

  function close() {
    if (state.busy) return
    props.onClose()
  }

  onMount(() => {
    dialog.showModal()
    if (props.target.kind === "archives") void loadArchive(state.limit)
  })
  onCleanup(() => {
    cancel.abort()
    dialog?.close()
  })

  return (
    <dialog
      ref={dialog}
      class="lite-conversation-dialog"
      aria-labelledby="lite-conversation-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <header>
        <h2 id="lite-conversation-dialog-title">{heading()}</h2>
        <button aria-label="Close" title="Close" disabled={state.busy} onClick={close}>
          <LiteIcon name="X" />
        </button>
      </header>
      <Show when={state.error}>
        <p class="lite-conversation-error" role="alert">
          {state.error}
        </p>
      </Show>
      <Show when={state.busy}>
        <p role="status">Updating conversation…</p>
      </Show>
      <Switch>
        <Match when={state.confirming && state.selected}>
          {(row) => (
            <>
              <p>
                Permanently delete <strong>{row().title}</strong> and its messages, worker conversations, and
                conversation files? This cannot be undone.
              </p>
              <footer>
                <button disabled={state.busy} onClick={close}>
                  Cancel
                </button>
                <button class="lite-conversation-danger" disabled={state.busy} onClick={() => void change("delete")}>
                  Delete
                </button>
              </footer>
            </>
          )}
        </Match>
        <Match when={state.selected}>
          {(row) => (
            <div class="lite-conversation-options">
              <Show
                when={row().time.archived}
                fallback={
                  <button disabled={state.busy} onClick={() => void change("archive")}>
                    Archive conversation
                  </button>
                }
              >
                <button disabled={state.busy} onClick={() => void change("restore")}>
                  Restore conversation
                </button>
              </Show>
              <button
                class="lite-conversation-destructive"
                disabled={state.busy}
                onClick={() => {
                  set({ confirming: true, error: "" })
                  dialog.querySelector<HTMLButtonElement>("footer button")?.focus()
                }}
              >
                Delete conversation
              </button>
              <Show when={props.target.kind === "archives"}>
                <button disabled={state.busy} onClick={() => set({ selected: undefined, error: "" })}>
                  Back to archived conversations
                </button>
              </Show>
            </div>
          )}
        </Match>
        <Match when={!state.selected}>
          <Show when={state.archived.length}>
            <ul class="lite-archived-rows">
              <For each={state.archived}>
                {(row) => (
                  <li>
                    <button aria-label={`Actions for ${row.title}`} onClick={() => set({ selected: row, error: "" })}>
                      <LiteIcon name={conversationIcon(row.title)} />
                      <span>{row.title}</span>
                      <LiteIcon name="Ellipsis" />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={state.loading}>
            <p role="status">Loading conversations…</p>
          </Show>
          <Show when={!state.archived.length && !state.loading && !state.error}>
            <p>No archived conversations.</p>
          </Show>
          <Show when={state.more || state.error}>
            <footer>
              <button disabled={state.loading} onClick={() => void loadArchive(state.limit + (state.more ? 16 : 0))}>
                {state.error ? "Retry" : "Load more archived conversations"}
              </button>
            </footer>
          </Show>
        </Match>
      </Switch>
    </dialog>
  )
}
