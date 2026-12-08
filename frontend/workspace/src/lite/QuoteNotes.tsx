import { createMemo, createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import { LiteIcon } from "@synsci/ui/lite-icon"
import "./quote-notes.css"

type Excerpt = { text: string; range: Range }
type Action = { kind: "selection"; excerpt: Excerpt } | { kind: "note"; excerpt: Excerpt; note: string }

export default function QuoteNotes(props: { transcript: HTMLElement; onAdd: (text: string) => void }) {
  const [action, setAction] = createSignal<Action>()
  const excerpt = createMemo(() => action()?.excerpt)
  const editing = createMemo(() => action()?.kind === "note")
  const canSave = createMemo(() => {
    const current = action()
    return current?.kind === "note" && !!current.note.trim()
  })
  let box: HTMLDivElement | undefined
  let trigger: HTMLButtonElement | undefined

  function readSelection() {
    if (editing()) return
    const selected = document.getSelection()
    if (!selected || selected.isCollapsed || selected.rangeCount !== 1) {
      if (document.activeElement !== trigger) setAction(undefined)
      return
    }
    const range = selected.getRangeAt(0)
    const common = range.commonAncestorContainer
    const element = common instanceof Element ? common : common.parentElement
    const body = element?.closest('.lite-turn[data-role="assistant"] .lite-md')
    const controls = 'button, input, textarea, select, [role="button"]'
    if (
      !body ||
      !props.transcript.contains(body) ||
      element?.closest(controls) ||
      Array.from(element?.querySelectorAll(controls) ?? []).some((control) => range.intersectsNode(control))
    ) {
      setAction(undefined)
      return
    }
    const text = selected.toString()
    setAction(text.trim() ? { kind: "selection", excerpt: { text, range: range.cloneRange() } } : undefined)
  }

  function position() {
    const quote = excerpt()
    if (!box || !quote) return
    const rect = quote.range.getBoundingClientRect()
    const pane = props.transcript.getBoundingClientRect()
    const viewport = window.visualViewport
    const left = (viewport?.offsetLeft ?? 0) + 8
    const top = (viewport?.offsetTop ?? 0) + 8
    const bottom = top + (viewport?.height ?? innerHeight) - 16
    const right = left + (viewport?.width ?? innerWidth) - 16
    box.hidden = !editing() && (rect.bottom <= Math.max(top, pane.top) || rect.top >= Math.min(bottom, pane.bottom))
    if (box.hidden) return
    box.style.maxHeight = bottom - top + "px"
    const height = box.offsetHeight
    const below = rect.bottom + 6
    const y = below + height <= bottom ? below : rect.top - 6 - height
    box.style.top = Math.max(top, Math.min(y, bottom - height)) + "px"
    box.style.left = Math.max(left, Math.min(rect.left, right - box.offsetWidth)) + "px"
  }

  function edit() {
    const quote = excerpt()
    if (quote) setAction({ kind: "note", excerpt: quote, note: "" })
  }

  function dismiss() {
    setAction(undefined)
    document.getSelection()?.removeAllRanges()
    props.transcript.focus({ preventScroll: true })
  }

  function save() {
    const current = action()
    if (current?.kind !== "note" || !current.note.trim()) return
    const quote = current.excerpt.text
      .split(/\r?\n/)
      .map((line) => "> " + line)
      .join("\n")
    setAction(undefined)
    document.getSelection()?.removeAllRanges()
    props.onAdd(quote + "\n\n" + current.note.trim())
  }

  onMount(() => {
    function outside(event: PointerEvent) {
      if (box && !canSave() && !event.composedPath().includes(box)) setAction(undefined)
    }
    function key(event: KeyboardEvent) {
      if (!action() || !box || event.defaultPrevented || event.isComposing) return
      if (event.key === "Escape") {
        event.preventDefault()
        dismiss()
      } else if (!editing() && !box.hidden && event.key === "Enter" && event.altKey) {
        event.preventDefault()
        edit()
      } else if (
        !editing() &&
        !box.hidden &&
        trigger &&
        event.key === "Tab" &&
        !event.shiftKey &&
        document.activeElement !== trigger
      ) {
        event.preventDefault()
        trigger.focus({ preventScroll: true })
      }
    }
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    document.addEventListener("selectionchange", readSelection, options)
    document.addEventListener("pointerdown", outside, options)
    document.addEventListener("keydown", key, options)
    props.transcript.addEventListener("scroll", position, options)
    window.addEventListener("resize", position, options)
    window.visualViewport?.addEventListener("resize", position, options)
    window.visualViewport?.addEventListener("scroll", position, options)
    readSelection()
    onCleanup(() => listeners.abort())
  })
  createEffect(() => {
    excerpt()
    editing()
    queueMicrotask(position)
  })

  return (
    <Show when={action()}>
      <div ref={box!} class="lite-quote-popover">
        <Show
          when={editing()}
          fallback={
            <button
              ref={trigger!}
              type="button"
              class="lite-quote-trigger"
              aria-haspopup="dialog"
              aria-keyshortcuts="Alt+Enter"
              title="Add note (Alt + Enter)"
              onPointerDown={(event) => event.preventDefault()}
              onBlur={() => {
                if (!editing()) setAction(undefined)
              }}
              onClick={edit}
            >
              <LiteIcon name="NotebookPen" /> Add note
            </button>
          }
        >
          <form
            role="dialog"
            aria-labelledby="lite-quote-heading"
            class="lite-quote-editor"
            onSubmit={(event) => {
              event.preventDefault()
              save()
            }}
          >
            <h2 id="lite-quote-heading">Add note</h2>
            <blockquote>{excerpt()?.text}</blockquote>
            <label>
              Note
              <textarea
                rows={3}
                required
                ref={(field) => queueMicrotask(() => field.focus({ preventScroll: true }))}
                onInput={(event) => {
                  const current = action()
                  if (current?.kind === "note") setAction({ ...current, note: event.currentTarget.value })
                }}
              />
            </label>
            <footer>
              <button type="button" onClick={dismiss}>
                Cancel
              </button>
              <button class="lite-quote-save" type="submit" disabled={!canSave()}>
                Add to draft
              </button>
            </footer>
          </form>
        </Show>
      </div>
    </Show>
  )
}
