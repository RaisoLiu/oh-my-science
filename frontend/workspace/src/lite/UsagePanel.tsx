import type { SettingsComputeSshGpusResponse, SettingsUsageCodexResponse } from "@synsci/sdk/v2/client"
import { createEffect, For, on, onCleanup, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { openscienceFetch } from "@/utils/openscience-fetch"
import { json, server, type ProjectApi } from "./api"
import "./usage-panel.css"

type GPUReading = SettingsComputeSshGpusResponse | { status: "missing" | "request-error" }

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

function windowLabel(minutes: number) {
  if (minutes % 1440 === 0) return `${minutes / 1440}-day limit`
  if (minutes % 60 === 0) return `${minutes / 60}-hour limit`
  return `${minutes}-minute limit`
}

function memory(used: number, total: number) {
  if (used > 0 && used < 1) {
    const small = used < 1 / 1024 ? number.format(used * 1024 ** 2) + " B" : number.format(used * 1024) + " KiB"
    const capacity = total < 1024 ? number.format(total) + " MiB" : number.format(total / 1024) + " GiB"
    return `${small} / ${capacity}`
  }
  if (total < 1024) return `${number.format(used)} / ${number.format(total)} MiB`
  const amount = used > 0 && used < 1024 ? number.format(used) + " MiB" : number.format(used / 1024)
  return `${amount} / ${number.format(total / 1024)} GiB`
}

function gpuMessage(reading: GPUReading) {
  switch (reading.status) {
    case "none":
      return "No GPUs were detected on this host."
    case "unverified":
      return "Test this host in Manage SSH hosts to verify its connection."
    case "unavailable":
      switch (reading.reason) {
        case "connection":
          return "Could not reach the SSH host."
        case "telemetry":
          return "GPU memory telemetry is unavailable on this host."
        case "invalid-reading":
          return "The host returned an unreadable GPU measurement."
      }
    case "missing":
      return "This SSH host is no longer registered."
    case "request-error":
      return "Could not load GPU memory."
  }
}

export default function UsagePanel(props: { api?: ProjectApi; hostID?: string; onSettings: () => void }) {
  const [state, set] = createStore<{
    visible: boolean
    codex?: SettingsUsageCodexResponse
    gpu?: GPUReading
    loadingCodex: boolean
    loadingGPU: boolean
  }>({ visible: !document.hidden, loadingCodex: false, loadingGPU: false })
  const visibility = () => set("visible", !document.hidden)
  document.addEventListener("visibilitychange", visibility)
  onCleanup(() => document.removeEventListener("visibilitychange", visibility))

  let refresh = () => {}
  createEffect(
    on([() => props.api, () => props.hostID, () => state.visible], ([api, hostID, visible]) => {
      if (!visible) return
      const abort = new AbortController()
      const init = { signal: abort.signal, headers: { accept: "application/json" }, cache: "no-store" } as const
      set({ codex: undefined, gpu: undefined, loadingCodex: false, loadingGPU: false })

      async function codex() {
        if (state.loadingCodex) return
        set("loadingCodex", true)
        try {
          const path = "/settings/usage/codex"
          const response = await (api ? api.request(path, init) : openscienceFetch(server + path, init))
          const reading = await json<SettingsUsageCodexResponse>(response)
          if (!abort.signal.aborted) set("codex", reconcile(reading))
        } catch {
          if (!abort.signal.aborted) set("codex", reconcile({ status: "unavailable" }))
        } finally {
          if (!abort.signal.aborted) set("loadingCodex", false)
        }
      }
      async function gpu() {
        if (!hostID || !api || state.loadingGPU) return
        set("loadingGPU", true)
        try {
          const response = await api.request("/settings/compute/ssh/" + encodeURIComponent(hostID) + "/gpus", init)
          const reading: GPUReading =
            response.status === 404 ? { status: "missing" } : await json<SettingsComputeSshGpusResponse>(response)
          if (!abort.signal.aborted) set("gpu", reconcile(reading))
        } catch {
          if (!abort.signal.aborted) set("gpu", reconcile({ status: "request-error" }))
        } finally {
          if (!abort.signal.aborted) set("loadingGPU", false)
        }
      }
      refresh = () => {
        void codex()
        void gpu()
      }
      refresh()
      const timer =
        hostID &&
        window.setInterval(() => {
          if (state.gpu?.status === "available" || state.gpu?.status === "none") void gpu()
        }, 15000)
      onCleanup(() => {
        abort.abort()
        if (timer) window.clearInterval(timer)
        refresh = () => {}
      })
    }),
  )

  const quota = () => (state.codex?.status === "ok" ? state.codex : undefined)
  const host = () => (state.gpu && "hostLabel" in state.gpu ? state.gpu.hostLabel : undefined)
  const cards = () => (state.gpu?.status === "available" ? state.gpu.gpus : [])
  const observedGPU = () => (state.gpu && "observedAt" in state.gpu ? state.gpu.observedAt : undefined)
  return (
    <>
      <div class="lite-usage-heading">
        <h2>Usage</h2>
        <button
          type="button"
          aria-label="Refresh usage"
          disabled={state.loadingCodex || state.loadingGPU}
          onClick={() => refresh()}
        >
          Refresh
        </button>
      </div>
      <section aria-label="Codex subscription">
        <div class="lite-usage-line">
          <h3>Codex subscription</h3>
          <Show when={quota()?.plan}>{(plan) => <span class="lite-usage-plan">{plan()}</span>}</Show>
        </div>
        <Show
          when={quota()}
          fallback={
            <p>
              {state.codex?.status === "disconnected"
                ? "Connect a ChatGPT subscription in model settings."
                : state.codex
                  ? "Codex usage is unavailable."
                  : "Loading subscription usage…"}
            </p>
          }
        >
          {(snapshot) => (
            <>
              <For each={snapshot().windows} fallback={<p>No usage windows were reported.</p>}>
                {(window) => (
                  <div class="lite-usage-reading">
                    <div class="lite-usage-line">
                      <span>{windowLabel(window.windowMinutes)}</span>
                      <strong>{number.format(window.usedPercent)}% used</strong>
                    </div>
                    <meter
                      aria-label={windowLabel(window.windowMinutes)}
                      min={0}
                      max={100}
                      value={window.usedPercent}
                    />
                    <Show when={window.resetAt}>
                      {(reset) => (
                        <small>
                          {reset() > Date.now() ? "Resets" : "Reset time"} {date.format(reset())}
                        </small>
                      )}
                    </Show>
                  </div>
                )}
              </For>
              <p class="lite-usage-time">
                {snapshot().source === "cached" ? "Cached reading" : "Updated"} · {date.format(snapshot().observedAt)}
              </p>
            </>
          )}
        </Show>
      </section>
      <section aria-label="SSH GPU memory">
        <div class="lite-usage-line">
          <h3>SSH GPU memory</h3>
          <Show when={host()}>
            {(label) => (
              <span class="lite-usage-host" title={label()}>
                {label()}
              </span>
            )}
          </Show>
        </div>
        <Show
          when={props.hostID}
          fallback={
            <p>
              Select an SSH host in{" "}
              <button class="lite-usage-link" onClick={props.onSettings}>
                Conversation settings
              </button>
              .
            </p>
          }
        >
          <For each={cards()} fallback={<p>{state.gpu ? gpuMessage(state.gpu) : "Reading GPU memory…"}</p>}>
            {(card) => (
              <div class="lite-usage-reading">
                <div class="lite-usage-line">
                  <span>
                    GPU {card.index} · {card.name}
                  </span>
                  <strong>{memory(card.memoryUsedMiB, card.memoryTotalMiB)}</strong>
                </div>
                <meter
                  aria-label={`GPU ${card.index} · ${card.name} memory in MiB`}
                  min={0}
                  max={card.memoryTotalMiB}
                  value={card.memoryUsedMiB}
                />
              </div>
            )}
          </For>
          <Show when={state.gpu?.status === "available" && state.gpu.partial}>
            <p>Some GPU readings are unavailable.</p>
          </Show>
          <Show when={observedGPU()}>{(time) => <p class="lite-usage-time">Updated · {date.format(time())}</p>}</Show>
        </Show>
      </section>
    </>
  )
}
