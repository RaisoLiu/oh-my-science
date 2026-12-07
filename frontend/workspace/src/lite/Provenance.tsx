import { createMemo, createResource, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { failure } from "./api"
import { downloadJSON } from "./download"

function optionalRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
function firstText(...values: unknown[]) {
  return values.find((value): value is string => typeof value === "string" && !!value.trim())
}
function record(value: unknown): Record<string, unknown> {
  const row = optionalRecord(value)
  if (!row) throw new Error("伺服器傳回的溯源記錄格式無效。")
  return row
}
function parse(packet: unknown) {
  const value = record(packet)
  if (!Array.isArray(value.nodes) || !Array.isArray(value.edges)) throw new Error("溯源封包缺少記錄或關聯。")
  const nodes = value.nodes
    .map((value: unknown) => {
      const raw = record(value)
      const { id, kind, label, recordedAt, path, sessionID } = raw
      if (typeof id !== "string" || typeof kind !== "string" || typeof label !== "string")
        throw new Error("溯源記錄缺少識別資料。")
      const inputs = optionalRecord(raw.inputs)
      const meta = optionalRecord(raw.meta)
      const runtime = optionalRecord(meta?.interpreter)
      return {
        id,
        kind,
        label,
        raw,
        messageID:
          raw.meta && typeof raw.meta === "object" && "messageID" in raw.meta && typeof raw.meta.messageID === "string"
            ? raw.meta.messageID
            : undefined,
        code: firstText(inputs?.code, inputs?.command),
        interpreter: firstText(runtime?.version, runtime?.binary, meta?.kernelEnvironment, raw.tool),
        output: [meta?.stdout, meta?.result, meta?.stderr, meta?.error]
          .filter((text): text is string => typeof text === "string" && !!text.trim())
          .join("\n"),
        checksum: firstText(raw.contentHash),
        status: firstText(raw.status),
        recordedAt: typeof recordedAt === "string" ? recordedAt : "",
        path: typeof path === "string" ? path : "",
        sessionID: typeof sessionID === "string" ? sessionID : "",
      }
    })
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
  const edges = value.edges.map((value: unknown) => {
    const { from, to, relation } = record(value)
    if (typeof from !== "string" || typeof to !== "string" || typeof relation !== "string")
      throw new Error("溯源關聯缺少識別資料。")
    return { from, to, relation }
  })
  return { packet, nodes, edges }
}
const kinds: Record<string, string> = { artifact: "成果", run: "執行", source: "來源", claim: "主張" }

export default function Provenance(props: {
  onSession: (id: string, messageID?: string) => void
  onFile: (path: string) => void
}) {
  const sdk = useSDK()
  const [state, set] = createStore({ query: "", selected: "", audit: false, hashing: false, error: "" })
  const [graph, { refetch }] = createResource(
    () => sdk.scope,
    async () => parse((await sdk.client.provenance.export({}, { throwOnError: true })).data),
  )
  const [audit, { refetch: auditAgain }] = createResource(
    () => state.audit && sdk.scope,
    async () => (await sdk.client.file.reproducibility({}, { throwOnError: true })).data,
  )
  const visible = createMemo(() =>
    graph.error
      ? []
      : (graph()?.nodes.filter((n) =>
          [n.label, n.kind, kinds[n.kind], n.path, n.id]
            .join(" ")
            .toLocaleLowerCase()
            .includes(state.query.trim().toLocaleLowerCase()),
        ) ?? []),
  )
  const current = createMemo(() => (graph.error ? undefined : graph()?.nodes.find((n) => n.id === state.selected)))
  async function manifest() {
    set({ hashing: true, error: "" })
    try {
      downloadJSON("artifact-manifest.json", (await sdk.client.file.manifest({}, { throwOnError: true })).data)
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("hashing", false)
    }
  }
  return (
    <section class="lite-provenance lite-session-tools" aria-label="研究溯源">
      <h2>研究溯源</h2>
      <div class="lite-session-buttons">
        <button disabled={graph.loading} onClick={() => void refetch()}>
          重新整理記錄
        </button>
        <button
          disabled={graph.loading || !!graph.error}
          onClick={() => downloadJSON("provenance-audit.json", graph()?.packet)}
        >
          匯出溯源封包
        </button>
        <button disabled={state.hashing} onClick={() => void manifest()}>
          下載檔案 SHA-256 清單
        </button>
        <button
          disabled={audit.loading}
          onClick={() => {
            if (state.audit) void auditAgain()
            else set("audit", true)
          }}
        >
          檢查可重現性
        </button>
      </div>
      <Show when={state.error || graph.error || audit.error}>
        <p role="alert">{state.error || failure(graph.error ?? audit.error)}</p>
      </Show>
      <Show when={state.audit && !audit.error && audit()}>
        {(report) => (
          <div>
            <strong>可重現性 · {report().status}</strong>
            <ul>
              <For each={report().checks}>
                {(check) => (
                  <li>
                    {check.status} · {check.label} — {check.detail}
                  </li>
                )}
              </For>
            </ul>
          </div>
        )}
      </Show>
      <label>
        搜尋記錄 <input type="search" value={state.query} onInput={(e) => set("query", e.currentTarget.value)} />
      </label>
      <Show when={!graph.loading && !graph.error}>
        <For each={visible()} fallback={<p>{state.query ? "沒有符合的記錄。" : "此專案尚無溯源記錄。"}</p>}>
          {(n) => (
            <button
              class="lite-provenance-row"
              type="button"
              aria-pressed={state.selected === n.id}
              onClick={() => set("selected", n.id)}
            >
              <span>{kinds[n.kind] ?? n.kind}</span> {n.label}
            </button>
          )}
        </For>
      </Show>
      <Show when={current()}>
        {(node) => (
          <article class="lite-provenance-detail">
            <h3>{node().label}</h3>
            <small>
              {node().recordedAt} · {node().id}
            </small>
            <div class="lite-session-buttons">
              <Show when={node().sessionID}>
                <button onClick={() => props.onSession(node().sessionID, node().messageID)}>開啟來源對話</button>
              </Show>
              <Show when={node().path}>
                <button onClick={() => props.onFile(node().path)}>開啟成果檔案</button>
              </Show>
            </div>
            <ul>
              <For each={graph()?.edges.filter((edge) => edge.from === node().id || edge.to === node().id)}>
                {(edge) => {
                  const other = () => (edge.from === node().id ? edge.to : edge.from)
                  return (
                    <li>
                      {edge.relation} {edge.from === node().id ? "→" : "←"}{" "}
                      <button onClick={() => set("selected", other())}>
                        {graph()?.nodes.find((n) => n.id === other())?.label ?? other()}
                      </button>
                    </li>
                  )
                }}
              </For>
            </ul>
            <dl class="lite-provenance-facts">
              <Show when={node().status}>
                {(value) => (
                  <>
                    <dt>執行狀態</dt>
                    <dd>{value()}</dd>
                  </>
                )}
              </Show>
              <Show when={node().interpreter}>
                {(value) => (
                  <>
                    <dt>執行環境</dt>
                    <dd>{value()}</dd>
                  </>
                )}
              </Show>
              <Show when={node().checksum}>
                {(value) => (
                  <>
                    <dt>成果校驗碼</dt>
                    <dd>
                      <code>{value()}</code>
                    </dd>
                  </>
                )}
              </Show>
            </dl>
            <Show when={node().code}>
              {(code) => (
                <section aria-label="執行程式碼">
                  <h4>執行程式碼</h4>
                  <pre>{code()}</pre>
                </section>
              )}
            </Show>
            <Show when={node().output}>
              {(output) => (
                <section aria-label="記錄輸出">
                  <h4>記錄輸出</h4>
                  <pre>{output()}</pre>
                </section>
              )}
            </Show>
            <details class="lite-provenance-raw">
              <summary>完整 JSON 記錄</summary>
              <pre>{JSON.stringify(node().raw, null, 2)}</pre>
            </details>
          </article>
        )}
      </Show>
    </section>
  )
}
