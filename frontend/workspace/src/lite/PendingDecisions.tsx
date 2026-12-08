import { For, Index, Show, createMemo, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import type {
  PermissionRequest,
  QuestionRequest,
  RuntimeDecisionInput,
  RuntimeDecisionResult,
} from "@synsci/sdk/v2/client"
import { failure } from "./api"

type Respond = (input: RuntimeDecisionInput) => void

function PermissionCard(props: { request: PermissionRequest; owner: string; busy: boolean; respond: Respond }) {
  const [scope, setScope] = createSignal<"once" | "session" | "project" | "always">("once")
  const [reason, setReason] = createSignal("")
  const request = props.request
  const command = createMemo(() => {
    const shell = request.metadata.shell
    if (shell && typeof shell === "object" && "command" in shell && typeof shell.command === "string")
      return shell.command
  })
  function reply(reject: boolean) {
    props.respond({
      kind: "permission",
      requestID: request.id,
      sessionID: request.sessionID,
      reply: reject ? "reject" : scope(),
      ...(reject && reason().trim() ? { message: reason().trim() } : {}),
    })
  }
  return (
    <fieldset class="lite-decision" disabled={props.busy} data-testid="lite-permission">
      <legend>{props.owner} · Permission request</legend>
      <strong>{request.permission}</strong>
      <Show when={command()}>{(value) => <pre>{value()}</pre>}</Show>
      <For each={request.patterns}>{(pattern) => <code>{pattern}</code>}</For>
      <Show when={Object.keys(request.metadata).length}>
        <details>
          <summary>Request details</summary>
          <pre>{JSON.stringify(request.metadata, null, 2)}</pre>
        </details>
      </Show>
      <div class="lite-decision-actions">
        <label>
          Allow for{" "}
          <select
            value={scope()}
            onChange={(e) => {
              const value = e.currentTarget.value
              if (value === "once" || value === "session" || value === "project" || value === "always") setScope(value)
            }}
          >
            <option value="once">This request</option>
            <Show when={request.always.length > 0 || request.permission === "external_directory"}>
              <option value="session">This conversation</option>
              <option value="project">This project</option>
              <Show when={request.permission !== "external_directory"}>
                <option value="always">All projects</option>
              </Show>
            </Show>
          </select>
        </label>
        <button onClick={() => reply(false)}>Allow</button>
        <button onClick={() => reply(true)}>Deny</button>
      </div>
      <Show when={scope() !== "once" && request.always.length}>
        <p>
          Applies to <code>{request.always.join(", ")}</code>
        </p>
      </Show>
      <details>
        <summary>Reason for denying (optional)</summary>
        <input aria-label="Reason for denying" value={reason()} onInput={(e) => setReason(e.currentTarget.value)} />
      </details>
    </fieldset>
  )
}

function QuestionCard(props: { request: QuestionRequest; owner: string; busy: boolean; respond: Respond }) {
  const request = props.request
  const [drafts, setDraft] = createStore(
    request.questions.map(() => ({ choices: [] as string[], custom: false, text: "" })),
  )
  const answers = createMemo(() =>
    drafts.map((draft) => [
      ...new Set([...draft.choices, ...(draft.custom && draft.text.trim() ? [draft.text.trim()] : [])]),
    ]),
  )
  const ready = createMemo(() =>
    answers().every((answer, i) => answer.length > 0 && (!drafts[i].custom || !!drafts[i].text.trim())),
  )
  return (
    <fieldset class="lite-decision" disabled={props.busy} data-testid="lite-question">
      <legend>{props.owner} · Question</legend>
      <Index each={request.questions}>
        {(question, i) => (
          <fieldset class="lite-question-options">
            <legend>{question().header}</legend>
            <p>{question().question}</p>
            <For each={question().options}>
              {(option) => (
                <label>
                  <input
                    type={question().multiple ? "checkbox" : "radio"}
                    name={request.id + "-" + i}
                    checked={drafts[i].choices.includes(option.label)}
                    onChange={(e) => {
                      if (!question().multiple) setDraft(i, { custom: false, choices: [option.label] })
                      else
                        setDraft(
                          i,
                          "choices",
                          e.currentTarget.checked
                            ? [...drafts[i].choices, option.label]
                            : drafts[i].choices.filter((value) => value !== option.label),
                        )
                    }}
                  />
                  <span>
                    {option.label} <small>{option.description}</small>
                  </span>
                </label>
              )}
            </For>
            <Show when={question().custom !== false}>
              <label>
                <input
                  type={question().multiple ? "checkbox" : "radio"}
                  name={request.id + "-" + i}
                  checked={drafts[i].custom}
                  onChange={(e) =>
                    setDraft(i, { custom: e.currentTarget.checked, ...(!question().multiple ? { choices: [] } : {}) })
                  }
                />
                Write your own answer
              </label>
              <Show when={drafts[i].custom}>
                <input
                  aria-label={question().header + " custom answer"}
                  value={drafts[i].text}
                  onInput={(e) => setDraft(i, "text", e.currentTarget.value)}
                />
              </Show>
            </Show>
          </fieldset>
        )}
      </Index>
      <div class="lite-decision-actions">
        <button
          disabled={!ready()}
          onClick={() =>
            props.respond({ kind: "question", sessionID: request.sessionID, requestID: request.id, answers: answers() })
          }
        >
          Submit answer
        </button>
        <button
          onClick={() =>
            props.respond({ kind: "question_reject", sessionID: request.sessionID, requestID: request.id })
          }
        >
          Skip question
        </button>
      </div>
    </fieldset>
  )
}

export default function PendingDecisions(props: {
  permissions: PermissionRequest[]
  questions: QuestionRequest[]
  owner: (sessionID: string) => string
  decide: (input: RuntimeDecisionInput) => Promise<RuntimeDecisionResult>
  refresh: () => Promise<unknown>
}) {
  const [busy, setBusy] = createStore<Record<string, boolean>>({})
  const [error, setError] = createSignal("")
  async function submit(input: RuntimeDecisionInput) {
    if (busy[input.requestID]) return
    setBusy(input.requestID, true)
    setError("")
    let confirmed = false
    try {
      const result = await props.decide(input)
      confirmed = true
      if (result.status === "indeterminate")
        setError("The server could not confirm your decision. Reload pending requests to check its status.")
    } catch (err) {
      setError(failure(err))
    }
    try {
      await props.refresh()
    } catch (err) {
      setError(failure(err))
    }
    if (!confirmed) setBusy(input.requestID, false)
  }
  return (
    <Show when={props.permissions.length || props.questions.length || error()}>
      <section class="lite-decisions" aria-label="Pending requests">
        <For each={props.permissions}>
          {(request) => (
            <PermissionCard
              request={request}
              owner={props.owner(request.sessionID)}
              busy={busy[request.id]}
              respond={submit}
            />
          )}
        </For>
        <For each={props.questions}>
          {(request) => (
            <QuestionCard
              request={request}
              owner={props.owner(request.sessionID)}
              busy={busy[request.id]}
              respond={submit}
            />
          )}
        </For>
        <Show when={error()}>
          <p role="alert" class="lite-warning">
            {error()}{" "}
            <button
              onClick={() =>
                void props
                  .refresh()
                  .then(() => setError(""))
                  .catch((err) => setError(failure(err)))
              }
            >
              Reload pending requests
            </button>
          </p>
        </Show>
      </section>
    </Show>
  )
}
