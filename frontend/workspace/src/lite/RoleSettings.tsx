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
    set("notice", "已儲存角色設定")
  }
  function add() {
    const id = "worker-" + crypto.randomUUID().slice(0, 8)
    set("roles", s.roles.length, { id, label: "新子代理", access: "read", skills: [] })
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
    set({ notice: "任務已送出", brief: "" })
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
      notice: models.length ? "已讀取模型清單" : "此端點沒有已載入的模型",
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
      throw new Error("Ollama 的 context 須為 1,024 至 2,097,152 的整數。")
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
        ? `已連接 Ollama，context 為 ${tokens.toLocaleString("en-US")} tokens。儲存後套用到角色。`
        : "已連接本機模型。儲存後套用到角色。",
    })
  }
  async function auth() {
    const methods = await read<Record<string, Array<{ type: string; label: string }>>>("/provider/auth")
    const options = methods["openai-codex"] ?? []
    const method = options.findIndex((m) => m.type === "oauth" && /device/i.test(m.label))
    if (method < 0) throw new Error("此伺服器沒有啟用 Codex 裝置登入")
    const result = await read<{ url: string; instructions: string }>(
      "/provider/openai-codex/oauth/authorize",
      body("POST", { method }),
    )
    if (new URL(result.url).protocol !== "https:") throw new Error("登入網址無效")
    set({ method, authUrl: result.url, authCode: result.instructions })
  }
  return (
    <section class="lite-roles" aria-label="角色設定">
      <header>
        <h2>角色與模型</h2>
        <button type="button" disabled={s.pending} onClick={add}>
          新增子代理
        </button>
      </header>
      <div class="lite-role-tabs" aria-label="角色">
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
              角色名稱
              <input
                value={current().label}
                maxlength={100}
                onInput={(e) => update({ label: e.currentTarget.value })}
              />
            </label>
            <label>
              模型連線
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
                <option value="">{s.selected === "main" ? "專案預設" : "沿用主對話"}</option>
                <For each={s.providers}>
                  {(p) => (
                    <option value={p.id}>
                      {p.id === "openai-codex" ? "Codex 訂閱" : p.name} · {p.id}
                    </option>
                  )}
                </For>
              </select>
            </label>
            <Show when={provider()}>
              {(p) => (
                <label>
                  模型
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
              推理強度
              <select
                disabled={!Object.keys(model()?.variants ?? {}).length}
                value={current().variant ?? ""}
                onChange={(e) => update({ variant: e.currentTarget.value || undefined })}
              >
                <option value="">由模型決定</option>
                <For each={Object.keys(model()?.variants ?? {})}>{(v) => <option value={v}>{v}</option>}</For>
              </select>
            </label>
            <Show when={s.selected !== "main" && s.selected !== "reviewer"}>
              <label>
                工作權限
                <select
                  value={current().access}
                  onChange={(e) => update({ access: e.currentTarget.value === "write" ? "write" : "read" })}
                >
                  <option value="read">唯讀查找</option>
                  <option value="write">獨立 Git worktree 編輯</option>
                </select>
              </label>
            </Show>
            <Show when={s.selected === "reviewer"}>
              <p>唯讀審查提交的版本或工作目錄變更。報告附上審查快照。</p>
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
              <summary>角色技能 · {current().skills.length} 項</summary>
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
                儲存設定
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
                  移除角色
                </button>
              </Show>
            </div>
            <Show when={s.selected !== "main" && props.sessionID}>
              <Show when={s.selected === "reviewer"}>
                <label>
                  審查來源
                  <select value={s.targetKind} onChange={(e) => set("targetKind", e.currentTarget.value)}>
                    <option value="git">Git 已追蹤變更或最新提交</option>
                    <option value="file">指定文字檔（含新檔）</option>
                    <option value="text">貼上文字</option>
                  </select>
                </label>
                <Show
                  when={s.targetKind !== "text"}
                  fallback={
                    <label>
                      待審內容
                      <textarea value={s.targetText} onInput={(e) => set("targetText", e.currentTarget.value)} />
                    </label>
                  }
                >
                  <label>
                    工作目錄
                    <select value={s.targetChild} onChange={(e) => set("targetChild", e.currentTarget.value)}>
                      <option value="">主對話</option>
                      <For each={s.children}>{(c) => <option value={c.id}>{c.title}</option>}</For>
                    </select>
                  </label>
                </Show>
                <Show when={s.targetKind === "file"}>
                  <label>
                    檔案路徑
                    <input
                      value={s.targetFile}
                      onInput={(e) => set("targetFile", e.currentTarget.value)}
                      placeholder="reports/summary.md"
                    />
                  </label>
                </Show>
              </Show>
              <label>
                任務說明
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
                指派給{current().label}
              </button>
            </Show>
          </>
        )}
      </Show>
      <Show when={s.selected === "reviewer" && props.sessionID && s.children.length}>
        <details>
          <summary>核對審查版本</summary>
          <label>
            子任務
            <select value={s.reviewChild} onChange={(e) => set("reviewChild", e.currentTarget.value)}>
              <option value="">選擇已執行的審查</option>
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
                  (r.stale ? "已修改，待重新審查" : "與審查時版本一致") +
                    " · " +
                    r.source +
                    " · " +
                    (r.revision ? r.revision.slice(0, 12) + " · " : "") +
                    r.hash.slice(0, 12),
                )
              })
            }
          >
            比對目前版本
          </button>
        </details>
      </Show>
      <details>
        <summary>新增模型連線</summary>
        <Show when={props.onSettings}>
          {(open) => (
            <button type="button" onClick={() => open()("models", "provider-api-keys")}>
              管理 OpenAI 與其他供應商的 API 金鑰
            </button>
          )}
        </Show>
        <label>
          本機 API 位址
          <input
            type="url"
            disabled={s.pending}
            value={s.url}
            onInput={(e) => set({ url: e.currentTarget.value, available: [], model: "", efforts: [], context: "" })}
          />
        </label>
        <label>
          API 金鑰（選填）
          <input type="password" autocomplete="off" value={s.key} onInput={(e) => set("key", e.currentTarget.value)} />
        </label>
        <button disabled={s.pending} onClick={() => void action(scan)}>
          列出本機模型
        </button>
        <Show when={s.available.length}>
          <label>
            端點模型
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
              Ollama context（tokens，選填）
              <input
                type="text"
                inputmode="numeric"
                placeholder="例如 32768"
                value={s.context}
                disabled={s.pending}
                onInput={(e) => set("context", e.currentTarget.value)}
              />
            </label>
            <p>填寫後會在本機 Ollama 建立指定長度的模型別名。留白沿用端點預設。</p>
          </Show>
          <details>
            <summary>端點支援的推理強度（選填）</summary>
            <p>依此模型 API 接受的 reasoning_effort 選取。系統會將選項提供給每個角色。</p>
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
            連接所選模型
          </button>
        </Show>
        <hr />
        <button disabled={s.pending} onClick={() => void action(auth)}>
          登入 Codex 訂閱
        </button>
        <Show when={s.authUrl}>
          <p>
            <a href={s.authUrl} target="_blank" rel="noopener noreferrer">
              開啟 ChatGPT 登入
            </a>{" "}
            · {s.authCode}
          </p>
          <button
            disabled={s.pending}
            onClick={() =>
              void action(async () => {
                await read("/provider/openai-codex/oauth/callback", body("POST", { method: s.method }))
                await catalog()
                set({ authUrl: "", authCode: "", notice: "已連接 Codex 訂閱" })
              })
            }
          >
            完成登入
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
