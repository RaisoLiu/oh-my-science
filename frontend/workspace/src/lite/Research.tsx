import { createResource, createSignal, lazy, Show, Suspense } from "solid-js"
import type { FileContent } from "@synsci/sdk/v2/client"
import { recoverFileDraftState, rememberFileDraft, discardFileDraft } from "@/atlas/file-drafts"
import { failure, json, server, type ProjectApi } from "./api"
import "./research.css"

const Literature = lazy(() => import("./Literature"))
const ResearchData = lazy(() => import("./ResearchData"))
const Bundle = lazy(() => import("./ResearchBundle"))
const planPath = "RESEARCH_PLAN.md"
const template = "# 研究計畫\n\n## 問題與假設\n\n## 資料來源\n\n## 分析方法\n\n## 驗證標準與限制\n\n## 交付成果\n"
type Props = {
  api: ProjectApi
  directory: string
  sessionID?: string
  onFile: (path: string) => void
  onDraft: (text: string) => void
}

function Plan(props: Props) {
  const [edited, setEdited] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [status, setStatus] = createSignal("")
  const [error, setError] = createSignal("")
  const [plan, { mutate, refetch }] = createResource(async () => {
    const response = await props.api.request("/file/content", undefined, { path: planPath })
    function recover(content: string, revision: string) {
      const previous = recoverFileDraftState(props.directory, planPath, content, "project", undefined, revision, server)
      if (previous.draft !== previous.saved) setEdited(previous.draft)
      return { content: previous.saved, revision: previous.revision ?? revision }
    }
    if (response.status === 404) return recover(template, "absent")
    const body = await json<FileContent>(response)
    if (!body.revision || body.truncated || body.encoding || body.writable === false)
      throw new Error("研究計畫無法完整編輯，請從檔案面板開啟原檔。")
    return recover(body.content, body.revision)
  })
  const value = () => edited() ?? plan()?.content ?? ""
  async function save() {
    const stored = plan()
    if (!stored || busy()) return
    const content = value()
    setBusy(true)
    setError("")
    setStatus("")
    try {
      const response = await props.api.request("/file/content", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: planPath, content, expectedRevision: stored.revision }),
      })
      if (response.status === 409) throw new Error("檔案已由其他人修改。草稿已保留，可複製後重新讀取。")
      const result = await json<FileContent>(response)
      if (!result.revision) throw new Error("伺服器沒有回傳儲存版本。")
      mutate({ content, revision: result.revision })
      if (edited() === content || edited() === undefined) {
        setEdited(undefined)
        discardFileDraft(props.directory, planPath, "project", undefined, server)
      } else
        rememberFileDraft(props.directory, planPath, edited()!, content, "project", undefined, result.revision, server)
      setStatus("已儲存 RESEARCH_PLAN.md")
    } catch (err) {
      setError(failure(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="研究計畫">
      <div class="research-heading">
        <h3>研究計畫</h3>
        <small>{planPath}</small>
      </div>
      <Show
        when={!plan.error && plan()}
        fallback={<p role="status">{plan.error ? failure(plan.error) : "載入研究計畫…"}</p>}
      >
        <textarea
          aria-label="研究計畫 Markdown"
          value={value()}
          onInput={(e) => {
            setEdited(e.currentTarget.value)
            rememberFileDraft(
              props.directory,
              planPath,
              e.currentTarget.value,
              plan()!.content,
              "project",
              undefined,
              plan()!.revision,
              server,
            )
            setStatus("")
          }}
        />
        <div class="research-actions">
          <button
            disabled={busy() || (plan()?.revision !== "absent" && edited() === undefined)}
            onClick={() => void save()}
          >
            儲存計畫
          </button>
          <button
            disabled={!value().trim()}
            onClick={() => props.onDraft("請依照以下研究計畫工作，記錄資料來源、分析程式和驗證結果。\n\n" + value())}
          >
            帶入對話草稿
          </button>
          <Show when={error()}>
            <button
              disabled={busy()}
              onClick={() => {
                discardFileDraft(props.directory, planPath, "project", undefined, server)
                setEdited(undefined)
                setError("")
                void refetch()
              }}
            >
              捨棄草稿並重讀
            </button>
          </Show>
        </div>
      </Show>
      <Show when={plan.error}>
        <button onClick={() => void refetch()}>重新讀取</button>
      </Show>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={status()}>
        <p role="status">{status()}</p>
      </Show>
    </section>
  )
}
export default function Research(props: Props) {
  const [tab, select] = createSignal<"plan" | "literature" | "data" | "bundle">("plan")
  return (
    <section class="lite-research">
      <nav aria-label="研究流程">
        <button aria-pressed={tab() === "plan"} onClick={() => select("plan")}>
          研究計畫
        </button>
        <button aria-pressed={tab() === "literature"} onClick={() => select("literature")}>
          文獻
        </button>
        <button aria-pressed={tab() === "data"} onClick={() => select("data")}>
          資料
        </button>
        <button aria-pressed={tab() === "bundle"} onClick={() => select("bundle")}>
          重現與匯出
        </button>
      </nav>
      <div hidden={tab() !== "plan"}>
        <Plan {...props} />
      </div>
      <Suspense fallback={<p>載入中…</p>}>
        <Show when={tab() === "literature"}>
          <Literature {...props} />
        </Show>
        <Show when={tab() === "data"}>
          <ResearchData {...props} />
        </Show>
        <Show when={tab() === "bundle"}>
          <Bundle api={props.api} sessionID={props.sessionID} />
        </Show>
      </Suspense>
    </section>
  )
}
