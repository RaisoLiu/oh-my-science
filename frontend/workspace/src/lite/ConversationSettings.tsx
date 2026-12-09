import type { ConfigProvidersResponse, SettingsComputeGetResponse } from "@synsci/sdk/v2/client"
import { LiteIcon } from "@synsci/ui/lite-icon"
import { createEffect, For, on, onCleanup, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { failure, json, type MainProfile, type ProjectApi } from "./api"
import type { ConversationModel, ConversationSettings } from "./conversation-settings"
import "./conversation-manager.css"
import "./conversation-settings.css"

export default function ConversationSettingsDialog(props: {
  api: ProjectApi
  initial: ConversationSettings
  projectModel?: MainProfile
  managing: boolean
  onManage: (panel: "models" | "compute") => void
  onSave: (settings: ConversationSettings) => Promise<void>
  onClose: () => void
}) {
  const [form, set] = createStore({
    roleID: "main",
    models: Object.fromEntries<ConversationModel | undefined>(
      Object.entries({ ...props.initial.roleModels, main: props.initial.model }).map(([id, model]) => [
        id,
        model && { ...model },
      ]),
    ),
    hostID: props.initial.sshHostID ?? "",
    roles: [] as MainProfile[],
    providers: [] as ConfigProvidersResponse["providers"],
    hosts: [] as NonNullable<SettingsComputeGetResponse["ssh_hosts"]>,
    saving: false,
    error: "",
    modelsError: "",
    hostsError: "",
    rolesError: "",
  })
  let dialog!: HTMLDialogElement
  const model = () => form.models[form.roleID]
  const providers = () => form.providers.filter((p) => Object.values(p.models).some(eligible))
  const provider = () => providers().find((p) => p.id === model()?.providerID)
  const eligible = (m: ConfigProvidersResponse["providers"][number]["models"][string]) =>
    form.roleID === "reviewer" || m.capabilities.toolcall
  const models = () => Object.values(provider()?.models ?? {}).filter(eligible)
  const selected = () => models().find((m) => m.id === model()?.modelID)
  const variants = () => Object.keys(selected()?.variants ?? {})
  const role = () =>
    form.roles.find((role) => role.id === form.roleID) ?? (form.roleID === "main" ? props.projectModel : undefined)
  const modelLabel = () =>
    form.roleID === "main" ? "Main model" : form.roleID === "reviewer" ? "Reviewer model" : "Worker model"
  const setModel = (value?: ConversationModel) => set("models", form.roleID, reconcile(value))
  const close = () => {
    if (!form.saving) props.onClose()
  }
  createEffect(
    on(
      () => props.managing,
      (managing) => {
        if (managing) {
          dialog.close()
          return
        }
        dialog.showModal()
        const controller = new AbortController()
        const read = async <T,>(path: string) => json<T>(await props.api.request(path, { signal: controller.signal }))
        set({ modelsError: "", hostsError: "", rolesError: "" })
        void read<ConfigProvidersResponse>("/config/providers")
          .then((data) => set("providers", reconcile(data.providers)))
          .catch((err) => {
            if (!controller.signal.aborted) set("modelsError", failure(err))
          })
        void read<SettingsComputeGetResponse>("/settings/compute")
          .then((data) => set("hosts", reconcile(data.ssh_hosts ?? [])))
          .catch((err) => {
            if (!controller.signal.aborted) set("hostsError", failure(err))
          })
        void read<{ roles: MainProfile[] }>("/config/lite-roles")
          .then((data) => set("roles", reconcile(data.roles)))
          .catch((err) => {
            if (!controller.signal.aborted) set("rolesError", failure(err))
          })
        onCleanup(() => controller.abort())
      },
    ),
  )
  onCleanup(() => dialog?.close())

  async function save() {
    if (form.saving) return
    set({ saving: true, error: "" })
    try {
      const roleModels = Object.fromEntries(
        Object.entries(form.models).flatMap(([id, m]) => (id !== "main" && m ? [[id, { ...m }]] : [])),
      )
      await props.onSave({
        ...(form.models.main && { model: { ...form.models.main } }),
        ...(Object.keys(roleModels).length && { roleModels }),
        ...(form.hostID && { sshHostID: form.hostID }),
      })
      props.onClose()
    } catch (err) {
      set("error", failure(err))
    } finally {
      set("saving", false)
    }
  }
  return (
    <dialog
      ref={dialog}
      class="lite-conversation-dialog lite-conversation-settings"
      aria-labelledby="lite-conversation-settings-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <header>
          <h2 id="lite-conversation-settings-title">Conversation settings</h2>
          <button type="button" aria-label="Close" disabled={form.saving} onClick={close}>
            <LiteIcon name="X" />
          </button>
        </header>
        <fieldset disabled={form.saving}>
          <label>
            Model role
            <select value={form.roleID} onChange={(e) => set("roleID", e.currentTarget.value)}>
              <option value="main">Main conversation</option>
              <For each={form.roles.filter((r) => r.id !== "main")}>
                {(r) => <option value={r.id}>{r.label}</option>}
              </For>
            </select>
          </label>
          <label>
            Model provider
            <select
              onChange={(e) => {
                const p = providers().find((p) => p.id === e.currentTarget.value)
                const m = Object.values(p?.models ?? {}).find(eligible)
                setModel(p && m ? { providerID: p.id, modelID: m.id } : undefined)
              }}
            >
              <option value="" selected={!model()}>
                Project default{role()?.modelID ? " · " + role()!.modelID : ""}
              </option>
              <Show when={model() && !provider()}>
                <option value={model()!.providerID} selected>
                  {model()!.providerID}
                </option>
              </Show>
              <For each={providers()}>
                {(p) => (
                  <option value={p.id} selected={model()?.providerID === p.id}>
                    {p.id === "openai-codex" ? "ChatGPT subscription" : p.name} · {p.id}
                  </option>
                )}
              </For>
            </select>
          </label>
          <Show when={model()}>
            {(choice) => (
              <>
                <label>
                  {modelLabel()}
                  <select
                    onChange={(e) => setModel({ providerID: choice().providerID, modelID: e.currentTarget.value })}
                  >
                    <Show when={!selected()}>
                      <option value={choice().modelID} selected>
                        {choice().modelID}
                      </option>
                    </Show>
                    <For each={models()}>
                      {(m) => (
                        <option value={m.id} selected={m.id === choice().modelID}>
                          {m.name}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label>
                  Reasoning effort
                  <select
                    disabled={!variants().length && !choice().variant}
                    onChange={(e) => setModel({ ...choice(), variant: e.currentTarget.value || undefined })}
                  >
                    <option value="" selected={!choice().variant}>
                      Model default
                    </option>
                    <Show when={choice().variant && !variants().includes(choice().variant!)}>
                      <option value={choice().variant} selected>
                        {choice().variant}
                      </option>
                    </Show>
                    <For each={variants()}>
                      {(v) => (
                        <option value={v} selected={choice().variant === v}>
                          {v}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
              </>
            )}
          </Show>
          <Show when={form.rolesError || form.modelsError}>{(err) => <p role="alert">{err()}</p>}</Show>
          <button class="lite-settings-link" type="button" onClick={() => props.onManage("models")}>
            Manage model connections
          </button>
          <label>
            SSH compute host
            <select onChange={(e) => set("hostID", e.currentTarget.value)}>
              <option value="" selected={!form.hostID}>
                No preferred SSH host
              </option>
              <Show when={form.hostID && !form.hosts.some((h) => h.id === form.hostID)}>
                <option value={form.hostID} selected>
                  {form.hostID}
                </option>
              </Show>
              <For each={form.hosts}>
                {(h) => (
                  <option value={h.id} selected={form.hostID === h.id}>
                    {h.label} · {h.host}
                  </option>
                )}
              </For>
            </select>
          </label>
          <Show when={form.hostsError}>{(err) => <p role="alert">{err()}</p>}</Show>
          <button class="lite-settings-link" type="button" onClick={() => props.onManage("compute")}>
            Manage SSH hosts
          </button>
        </fieldset>
        <Show when={form.error}>{(err) => <p role="alert">{err()}</p>}</Show>
        <footer>
          <button type="button" disabled={form.saving} onClick={close}>
            Cancel
          </button>
          <button type="submit" class="lite-settings-save" disabled={form.saving}>
            {form.saving ? "Saving…" : "Save settings"}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
