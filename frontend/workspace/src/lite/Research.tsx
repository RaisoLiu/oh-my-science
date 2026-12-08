import { createResource, createSignal, lazy, Show, Suspense } from "solid-js"
import type { FileContent } from "@synsci/sdk/v2/client"
import { recoverFileDraftState, rememberFileDraft, discardFileDraft } from "@/atlas/file-drafts"
import { failure, json, server, type ProjectApi } from "./api"
import "./research.css"

const Literature = lazy(() => import("./Literature"))
const ResearchData = lazy(() => import("./ResearchData"))
const Bundle = lazy(() => import("./ResearchBundle"))
const planPath = "RESEARCH_PLAN.md"
const template =
  "# Research plan\n\n## Question and hypothesis\n\n## Data sources\n\n## Analysis methods\n\n## Validation criteria and limitations\n\n## Deliverables\n"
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
      throw new Error("The full plan cannot be edited here. Open the original from Files.")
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
      if (response.status === 409) throw new Error("Someone changed this file. Copy your draft before reloading.")
      const result = await json<FileContent>(response)
      if (!result.revision) throw new Error("The server did not return the saved revision.")
      mutate({ content, revision: result.revision })
      if (edited() === content || edited() === undefined) {
        setEdited(undefined)
        discardFileDraft(props.directory, planPath, "project", undefined, server)
      } else
        rememberFileDraft(props.directory, planPath, edited()!, content, "project", undefined, result.revision, server)
      setStatus("Saved RESEARCH_PLAN.md")
    } catch (err) {
      setError(failure(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Research plan">
      <div class="research-heading">
        <h3>Research plan</h3>
        <small>{planPath}</small>
      </div>
      <Show
        when={!plan.error && plan()}
        fallback={<p role="status">{plan.error ? failure(plan.error) : "Loading research plan…"}</p>}
      >
        <textarea
          aria-label="Research plan Markdown"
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
            Save plan
          </button>
          <button
            disabled={!value().trim()}
            onClick={() =>
              props.onDraft(
                "Follow this research plan. Record the data sources, analysis code, and verification results.\n\n" +
                  value(),
              )
            }
          >
            Use plan in conversation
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
              Discard draft and reload
            </button>
          </Show>
        </div>
      </Show>
      <Show when={plan.error}>
        <button onClick={() => void refetch()}>Reload</button>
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
      <nav aria-label="Research workflow">
        <button aria-pressed={tab() === "plan"} onClick={() => select("plan")}>
          Research plan
        </button>
        <button aria-pressed={tab() === "literature"} onClick={() => select("literature")}>
          Literature
        </button>
        <button aria-pressed={tab() === "data"} onClick={() => select("data")}>
          Data
        </button>
        <button aria-pressed={tab() === "bundle"} onClick={() => select("bundle")}>
          Reproducibility and export
        </button>
      </nav>
      <div hidden={tab() !== "plan"}>
        <Plan {...props} />
      </div>
      <Suspense fallback={<p>Loading…</p>}>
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
