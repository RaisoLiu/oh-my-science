import { For, Show, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { SettingsPanelId } from "@/components/settings/registry"
import type { ProjectRequest } from "@/utils/openscience-fetch"
import { failure, json } from "./api"
import { selectableLocalModels } from "@/components/settings/local-model-selection"
import "./role-settings.css"

type Role = {
  id: string
  label: string
  access: "read" | "write"
  providerID?: string
  modelID?: string
  variant?: string
  autoReview?: boolean
  skills: string[]
}
type Model = { id: string; name: string; variants?: Record<string, unknown> }
type Provider = { id: string; name: string; models: Record<string, Model> }
type Child = { id: string; title: string }
type Skill = { name: string; enabled: boolean; permission_action: string }
const body = (method: string, value: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
})

function canTuneOllama(value: string) {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : "http://" + value)
    return ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname)
  } catch {
    return false
  }
}

export default function RoleSettings(props: {
  request: ProjectRequest
  directory: string
  sessionID?: string
  onRunning?: (sessionID: string) => void
  onSettings?: (panel: SettingsPanelId, anchor?: string) => void
}) {
  const [s, set] = createStore({
    roles: [] as Role[],
    selected: "main",
    providers: [] as Provider[],
    skills: [] as Skill[],
    pending: false,
    error: "",
    notice: "",
    children: [] as Child[],
    targetKind: "git",
    targetText: "",
    targetFile: "",
    targetChild: "",
    reviewChild: "",
    brief: "",
    url: "http://localhost:11434/v1",
    key: "",
    available: [] as string[],
    efforts: [] as string[],
    context: "",
    model: "",
    authUrl: "",
    authCode: "",
    method: -1,
  })
  const role = () => s.roles.find((r) => r.id === s.selected)
  const provider = () => s.providers.find((p) => p.id === role()?.providerID)
  const model = () => provider()?.models[role()?.modelID ?? ""]
  const update = (patch: Partial<Role>) => set("roles", (r) => r.id === s.selected, patch)
  const read = async <T,>(url: string, init?: RequestInit) => json<T>(await props.request(url, init))
  const catalog = async () =>
    set("providers", reconcile((await read<{ providers: Provider[] }>("/config/providers")).providers))
  const action = async (fn: () => Promise<void>) => {
    if (s.pending) return
    set({ pending: true, error: "", notice: "" })
    try {
      await fn()
    } catch (e) {
      set("error", failure(e))
    } finally {
      set("pending", false)
    }
  }
  onMount(
    () =>
      void action(async () => {
        const data = await read<{ roles: Role[] }>("/config/lite-roles")
        set("roles", reconcile(data.roles))
        await Promise.all([
          catalog(),
          props.sessionID
            ? read<Child[]>("/session/" + props.sessionID + "/children").then((values) => set("children", values))
            : undefined,
        ])
      }),
  )
  async function save() {
    const result = await read<{ roles: Role[] }>("/config/lite-roles", body("PUT", { roles: s.roles }))
    set("roles", reconcile(result.roles))
    window.dispatchEvent(new Event("openscience:lite-roles"))
    set("notice", "Roles saved")
  }
  function add() {
    const id = "worker-" + crypto.randomUUID().slice(0, 8)
    set("roles", s.roles.length, { id, label: "New worker", access: "read", skills: [] })
    set("selected", id)
  }
  async function launch() {
    const target = role(),
      sessionID = props.sessionID
    if (!sessionID || !target || target.id === "main" || !s.brief.trim()) return
    await save()
    const reviewTarget =
      target.id !== "reviewer"
        ? undefined
        : s.targetKind === "text"
          ? { kind: "text", text: s.targetText }
          : {
              kind: s.targetKind,
              childID: s.targetChild || undefined,
              ...(s.targetKind === "file" ? { path: s.targetFile } : {}),
            }
    await read(
      "/runtime/prompt",
      body("POST", {
        sessionID,
        requestID: crypto.randomUUID(),
        effort: "normal",
        lite: true,
        parts: [
          {
            type: "subtask",
            agent: "lite-" + target.id,
            description: target.label,
            prompt: s.brief.trim(),
            reviewTarget,
          },
        ],
      }),
    )
    set({ notice: "Task assigned", brief: "" })
    props.onRunning?.(sessionID)
  }
  async function scan() {
    const result = await read<{ models: string[]; error?: string }>(
      "/settings/local/models",
      body("POST", { url: s.url, key: s.key || undefined }),
    )
    if (result.error) throw new Error(result.error)
    const models = selectableLocalModels(result.models)
    set({
      available: models,
      model: models[0] ?? "",
      notice: models.length ? "Model list loaded" : "No models are loaded at this endpoint",
    })
  }
  async function connect() {
    const { model, url, selected, context } = s
    if (!model) return
    const tokens = context.trim() === "" ? undefined : Number(context)
    if (
      tokens !== undefined &&
      (!canTuneOllama(url) || !Number.isInteger(tokens) || tokens < 1024 || tokens > 2_097_152)
    )
      throw new Error("Enter a whole number from 1,024 to 2,097,152 for the Ollama context window.")
    const alias =
      tokens === undefined
        ? undefined
        : (await read<{ model: string }>("/settings/local/context", body("POST", { url, model, context: tokens })))
            .model
    const { id } = await read<{ id: string }>(
      "/settings/local",
      body("POST", {
        url,
        matchEndpoint: true,
        key: s.key || undefined,
        models: [model],
        ...(alias ? { aliases: { [model]: alias }, contextLimit: tokens, runtime: "ollama" } : {}),
        reasoningEfforts: s.efforts.length ? s.efforts : undefined,
        merge: true,
      }),
    )
    await catalog()
    set("roles", (r) => r.id === selected, { providerID: id, modelID: model, variant: undefined })
    set({
      key: "",
      notice: tokens
        ? `Connected to Ollama with a context window of ${tokens.toLocaleString("en-US")} tokens. Save to apply it to this role.`
        : "Local model connected. Save to apply it to this role.",
    })
  }
  async function auth() {
    const methods = await read<Record<string, Array<{ type: string; label: string }>>>("/provider/auth")
    const options = methods["openai-codex"] ?? []
    const method = options.findIndex((m) => m.type === "oauth" && /device/i.test(m.label))
    if (method < 0) throw new Error("Codex device sign-in is unavailable on this server")
    const result = await read<{ url: string; instructions: string }>(
      "/provider/openai-codex/oauth/authorize",
      body("POST", { method }),
    )
    if (new URL(result.url).protocol !== "https:") throw new Error("Invalid sign-in URL")
    set({ method, authUrl: result.url, authCode: result.instructions })
  }
  return (
    <section class="lite-roles" aria-label="Roles">
      <header>
        <h2>Project roles and defaults</h2>
        <button type="button" disabled={s.pending} onClick={add}>
          Add worker
        </button>
      </header>
      <div class="lite-role-tabs" aria-label="Roles">
        <For each={s.roles}>
          {(r) => (
            <button
              type="button"
              aria-pressed={s.selected === r.id}
              onClick={() => {
                set("selected", r.id)
                set({ error: "", notice: "" })
              }}
            >
              {r.label}
            </button>
          )}
        </For>
      </div>
      <Show when={role()}>
        {(current) => (
          <>
            <label>
              Role name
              <input
                value={current().label}
                maxlength={100}
                onInput={(e) => update({ label: e.currentTarget.value })}
              />
            </label>
            <label>
              Model connection
              <select
                value={current().providerID ?? ""}
                onChange={(e) => {
                  const selected = s.providers.find((p) => p.id === e.currentTarget.value)
                  update({
                    providerID: selected?.id,
                    modelID: selected ? Object.keys(selected.models)[0] : undefined,
                    variant: undefined,
                  })
                }}
              >
                <option value="">{s.selected === "main" ? "Project default" : "Use main conversation model"}</option>
                <For each={s.providers}>
                  {(p) => (
                    <option value={p.id}>
                      {p.id === "openai-codex" ? "Codex subscription" : p.name} · {p.id}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <Show when={provider()}>
              {(p) => (
                <label>
                  Model
                  <select
                    value={current().modelID}
                    onChange={(e) => update({ modelID: e.currentTarget.value, variant: undefined })}
                  >
                    <For each={Object.values(p().models)}>{(m) => <option value={m.id}>{m.name}</option>}</For>
                  </select>
                </label>
              )}
            </Show>
            <label>
              Reasoning effort
              <select
                disabled={!Object.keys(model()?.variants ?? {}).length}
                value={current().variant ?? ""}
                onChange={(e) => update({ variant: e.currentTarget.value || undefined })}
              >
                <option value="">Model default</option>
                <For each={Object.keys(model()?.variants ?? {})}>{(v) => <option value={v}>{v}</option>}</For>
              </select>
            </label>
            <Show when={s.selected !== "main" && s.selected !== "reviewer"}>
              <label>
                Worker access
                <select
                  value={current().access}
                  onChange={(e) => update({ access: e.currentTarget.value === "write" ? "write" : "read" })}
                >
                  <option value="read">Read only</option>
                  <option value="write">Edit in a separate Git worktree</option>
                </select>
              </label>
            </Show>
            <Show when={s.selected === "reviewer"}>
              <label>
                <input
                  type="checkbox"
                  checked={current().autoReview ?? false}
                  onChange={(e) => update({ autoReview: e.currentTarget.checked })}
                />
                Automatically review completed replies
              </label>
              <p>The reviewer reads a snapshot of the submitted material. The report includes that snapshot.</p>
            </Show>
            <details
              onToggle={(e) => {
                if (e.currentTarget.open && !s.skills.length)
                  void read<Skill[]>("/skill")
                    .then((items) =>
                      set(
                        "skills",
                        items.filter((x) => x.enabled && x.permission_action === "allow"),
                      ),
                    )
                    .catch((e) => set("error", failure(e)))
              }}
            >
              <summary>Role skills ({current().skills.length})</summary>
              <div class="lite-role-skills">
                <For each={s.skills}>
                  {(skill) => (
                    <label>
                      <input
                        type="checkbox"
                        checked={current().skills.includes(skill.name)}
                        onChange={(e) =>
                          update({
                            skills: e.currentTarget.checked
                              ? [...current().skills, skill.name]
                              : current().skills.filter((k) => k !== skill.name),
                          })
                        }
                      />
                      {skill.name}
                    </label>
                  )}
                </For>
              </div>
            </details>
            <div class="lite-role-actions">
              <button class="lite-role-primary" disabled={s.pending} onClick={() => void action(save)}>
                Save settings
              </button>
              <Show when={s.selected !== "main" && s.selected !== "reviewer"}>
                <button
                  disabled={s.pending}
                  onClick={() => {
                    set(
                      "roles",
                      s.roles.filter((r) => r.id !== s.selected),
                    )
                    set("selected", "main")
                  }}
                >
                  Remove role
                </button>
              </Show>
            </div>
            <Show when={s.selected !== "main" && props.sessionID}>
              <Show when={s.selected === "reviewer"}>
                <label>
                  Review source
                  <select value={s.targetKind} onChange={(e) => set("targetKind", e.currentTarget.value)}>
                    <option value="git">Tracked Git changes or latest commit</option>
                    <option value="file">Text file (including new files)</option>
                    <option value="text">Pasted text</option>
                  </select>
                </label>
                <Show
                  when={s.targetKind !== "text"}
                  fallback={
                    <label>
                      Text to review
                      <textarea value={s.targetText} onInput={(e) => set("targetText", e.currentTarget.value)} />
                    </label>
                  }
                >
                  <label>
                    Working directory
                    <select value={s.targetChild} onChange={(e) => set("targetChild", e.currentTarget.value)}>
                      <option value="">Main conversation</option>
                      <For each={s.children}>{(c) => <option value={c.id}>{c.title}</option>}</For>
                    </select>
                  </label>
                </Show>
                <Show when={s.targetKind === "file"}>
                  <label>
                    File path
                    <input
                      value={s.targetFile}
                      onInput={(e) => set("targetFile", e.currentTarget.value)}
                      placeholder="reports/summary.md"
                    />
                  </label>
                </Show>
              </Show>
              <label>
                Task instructions
                <textarea rows={3} value={s.brief} onInput={(e) => set("brief", e.currentTarget.value)} />
              </label>
              <button
                disabled={
                  s.pending ||
                  !s.brief.trim() ||
                  (s.selected === "reviewer" &&
                    ((s.targetKind === "file" && !s.targetFile.trim()) ||
                      (s.targetKind === "text" && !s.targetText.trim())))
                }
                onClick={() => void action(launch)}
              >
                Assign to {current().label}
              </button>
            </Show>
          </>
        )}
      </Show>
      <Show when={s.selected === "reviewer" && props.sessionID && s.children.length}>
        <details>
          <summary>Check reviewed version</summary>
          <label>
            Worker
            <select value={s.reviewChild} onChange={(e) => set("reviewChild", e.currentTarget.value)}>
              <option value="">Choose a previous review</option>
              <For each={s.children}>{(c) => <option value={c.id}>{c.title}</option>}</For>
            </select>
          </label>
          <button
            disabled={!s.reviewChild || s.pending}
            onClick={() =>
              void action(async () => {
                const r = await read<{ source: string; revision?: string; hash: string; stale: boolean }>(
                  "/config/lite-review/" + props.sessionID + "/" + s.reviewChild,
                )
                set(
                  "notice",
                  (r.stale ? "Changed since review" : "Matches reviewed version") +
                    " · " +
                    r.source +
                    " · " +
                    (r.revision ? r.revision.slice(0, 12) + " · " : "") +
                    r.hash.slice(0, 12),
                )
              })
            }
          >
            Compare current version
          </button>
        </details>
      </Show>
      <details>
        <summary>Add model connection</summary>
        <Show when={props.onSettings}>
          {(open) => (
            <button type="button" onClick={() => open()("models", "provider-api-keys")}>
              Manage API keys for OpenAI and other providers
            </button>
          )}
        </Show>
        <label>
          Local API URL
          <input
            type="url"
            disabled={s.pending}
            value={s.url}
            onInput={(e) => set({ url: e.currentTarget.value, available: [], model: "", efforts: [], context: "" })}
          />
        </label>
        <label>
          API key (optional)
          <input type="password" autocomplete="off" value={s.key} onInput={(e) => set("key", e.currentTarget.value)} />
        </label>
        <button disabled={s.pending} onClick={() => void action(scan)}>
          List local models
        </button>
        <Show when={s.available.length}>
          <label>
            Endpoint model
            <select
              disabled={s.pending}
              value={s.model}
              onChange={(e) => set({ model: e.currentTarget.value, efforts: [], context: "" })}
            >
              <For each={s.available}>{(m) => <option>{m}</option>}</For>
            </select>
          </label>
          <Show when={canTuneOllama(s.url)}>
            <label>
              Ollama context (tokens, optional)
              <input
                type="text"
                inputmode="numeric"
                placeholder="e.g. 32768"
                value={s.context}
                disabled={s.pending}
                onInput={(e) => set("context", e.currentTarget.value)}
              />
            </label>
            <p>
              Enter a size to create a local Ollama model alias with this context window. Leave it blank to use the
              endpoint default.
            </p>
          </Show>
          <details>
            <summary>Supported reasoning levels (optional)</summary>
            <p>Select the reasoning levels the model API accepts. Each role can then choose one of these levels.</p>
            <div class="lite-role-skills">
              <For each={["none", "minimal", "low", "medium", "high", "xhigh", "max"]}>
                {(value) => (
                  <label>
                    <input
                      type="checkbox"
                      checked={s.efforts.includes(value)}
                      onChange={(e) =>
                        set(
                          "efforts",
                          e.currentTarget.checked ? [...s.efforts, value] : s.efforts.filter((item) => item !== value),
                        )
                      }
                    />
                    {value}
                  </label>
                )}
              </For>
            </div>
          </details>
          <button disabled={s.pending} onClick={() => void action(connect)}>
            Connect selected model
          </button>
        </Show>
        <hr />
        <button disabled={s.pending} onClick={() => void action(auth)}>
          Sign in with a Codex subscription
        </button>
        <Show when={s.authUrl}>
          <p>
            <a href={s.authUrl} target="_blank" rel="noopener noreferrer">
              Open ChatGPT sign-in
            </a>{" "}
            · {s.authCode}
          </p>
          <button
            disabled={s.pending}
            onClick={() =>
              void action(async () => {
                await read("/provider/openai-codex/oauth/callback", body("POST", { method: s.method }))
                await catalog()
                set({ authUrl: "", authCode: "", notice: "Codex subscription connected" })
              })
            }
          >
            Finish sign-in
          </button>
        </Show>
      </details>
      <Show when={s.error}>
        <p role="alert">{s.error}</p>
      </Show>
      <Show when={s.notice}>
        <p role="status">{s.notice}</p>
      </Show>
    </section>
  )
}
