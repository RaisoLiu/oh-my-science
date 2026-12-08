import { createEffect, createSignal, createUniqueId, Index, onCleanup, Show } from "solid-js"
import { LiteIcon } from "@synsci/ui/lite-icon"
import type { QuoteNote } from "./quote-draft"
import "./quote-notes.css"

export default function DraftNotes(props: {
  notes: QuoteNote[]
  onEdit: (id: string, comment: string) => void
  onRemove: (id: string) => void
}) {
  const [open, setOpen] = createSignal(false)
  const panelID = createUniqueId()
  let root!: HTMLDivElement
  let trigger!: HTMLButtonElement
  let panel!: HTMLElement

  function close() {
    setOpen(false)
    trigger.focus({ preventScroll: true })
  }
  createEffect(() => {
    if (!open()) return
    panel.focus({ preventScroll: true })
    function outside(event: Event) {
      if (!event.composedPath().includes(root)) setOpen(false)
    }
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside)
    onCleanup(() => {
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside)
    })
  })
  function remove(id: string) {
    const target =
      props.notes.length === 1
        ? root.parentElement?.querySelector<HTMLTextAreaElement>(".lite-composer textarea")
        : panel
    target?.focus({ preventScroll: true })
    props.onRemove(id)
  }

  return (
    <div
      ref={root}
      class="lite-draft-notes"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open() || event.isComposing) return
        event.preventDefault()
        close()
      }}
    >
      <button
        type="button"
        ref={trigger}
        class="lite-draft-notes-toggle"
        title="View notes"
        aria-label={`Notes (${props.notes.length})`}
        aria-haspopup="dialog"
        aria-controls={panelID}
        aria-expanded={open()}
        onClick={() => setOpen((value) => !value)}
      >
        <LiteIcon name="NotebookPen" />
        <span>{props.notes.length}</span>
      </button>
      <Show when={open()}>
        <section ref={panel} id={panelID} role="dialog" aria-label="Notes" tabIndex={-1} class="lite-draft-notes-panel">
          <header>
            <h2>Notes</h2>
            <button type="button" aria-label="Close notes" title="Close notes" onClick={close}>
              <LiteIcon name="X" />
            </button>
          </header>
          <ol>
            <Index each={props.notes}>
              {(note, index) => (
                <li>
                  <blockquote id={`${panelID}-quote-${index}`}>{note().quote}</blockquote>
                  <textarea
                    aria-label={`Comment ${index + 1}`}
                    aria-describedby={`${panelID}-quote-${index}`}
                    rows={2}
                    value={note().comment}
                    onInput={(event) => {
                      const value = event.currentTarget.value
                      if (value.trim()) props.onEdit(note().id, value)
                    }}
                    onBlur={(event) => {
                      if (!event.currentTarget.value.trim()) event.currentTarget.value = note().comment
                    }}
                  />
                  <button
                    type="button"
                    class="lite-note-remove"
                    aria-label={`Remove note ${index + 1}`}
                    onClick={() => remove(note().id)}
                  >
                    Remove
                  </button>
                </li>
              )}
            </Index>
          </ol>
        </section>
      </Show>
    </div>
  )
}
