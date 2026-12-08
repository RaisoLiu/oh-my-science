import { createEffect, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { PaneResizer } from "@/atlas/PaneResizer"
import { MIN_PANE_WIDTH, clampPaneWidth, maxPaneWidthForWorkspace } from "@/atlas/right-pane-layout"

const key = "openscience.lite.files.share"
const defaultShare = 0.4

function savedShare() {
  try {
    const value = Number(localStorage.getItem(key))
    if (Number.isFinite(value) && value > 0 && value < 1) return value
  } catch {}
  return defaultShare
}

export default function FilesDivider(props: {
  shell: HTMLElement
  conversation: HTMLElement
  onWidth: (width: number) => void
}) {
  const [state, set] = createStore({ available: 0, share: savedShare(), overlay: false })
  const max = () => maxPaneWidthForWorkspace(state.available)
  const preferred = () => state.available * state.share
  const width = () => clampPaneWidth(Math.round(preferred()), max())

  onMount(() => {
    const mobile = window.matchMedia("(max-width: 780px), (hover: none) and (pointer: coarse)")
    const measure = () =>
      set({
        available: props.shell.getBoundingClientRect().right - props.conversation.getBoundingClientRect().left,
        overlay: mobile.matches,
      })
    const observer = new ResizeObserver(measure)
    observer.observe(props.shell)
    mobile.addEventListener("change", measure)
    measure()
    onCleanup(() => {
      props.onWidth(0)
      observer.disconnect()
      mobile.removeEventListener("change", measure)
    })
  })
  createEffect(() => {
    if (state.available) props.onWidth(width())
  })

  const resize = (value: number) => set("share", value / state.available)
  return (
    <PaneResizer
      owner="lite-files"
      controls="lite-conversation lite-files-viewer"
      label="Resize conversation and files"
      title="Drag or use arrow keys to resize. Double-click to restore the automatic layout."
      class="lite-files-divider"
      disabled={state.overlay || !state.available}
      min={MIN_PANE_WIDTH}
      max={max()}
      width={width()}
      preferredWidth={preferred()}
      onResize={resize}
      onCommit={(value) => {
        resize(value)
        try {
          localStorage.setItem(key, String(state.share))
        } catch {}
      }}
      onReset={() => {
        set("share", defaultShare)
        try {
          localStorage.removeItem(key)
        } catch {}
      }}
    />
  )
}
