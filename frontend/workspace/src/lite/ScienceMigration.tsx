import { For, Show, createMemo } from "solid-js"
import { createStore } from "solid-js/store"
import type { Project, SessionImportClaudeScienceResponse } from "@synsci/sdk/v2/client"
import { failure, projectApi, server } from "./api"

import "./science-migration.css"

export default function ScienceMigration(props: {
  projects: Project[]
  onOpen: (projectID: string, sessionID: string) => void
}) {
  const [s, set] = createStore({
    project: new URLSearchParams(location.search).get("project") ?? "",
    transcript: undefined as File | undefined,
    archive: undefined as File | undefined,
    files: [] as File[],
    busy: false,
    error: "",
    result: undefined as SessionImportClaudeScienceResponse | undefined,
  })
  const projects = createMemo(() => props.projects.filter((project) => !project.time.archived))
  const selected = () =>
    projects().find((project) => project.id === s.project) ?? (projects().length === 1 ? projects()[0] : undefined)
  const size = () => (s.transcript?.size ?? 0) + (s.archive?.size ?? 0) + s.files.reduce((n, f) => n + f.size, 0)
  async function copy() {
    const target = selected()
    if (!target || s.busy) return
    set({ busy: true, result: undefined, error: "" })
    try {
      const client = await projectApi(target).client()
      const { data } = await client.session.importClaudeScience(
        { transcript: s.transcript, archive: s.archive, files: s.files },
        { throwOnError: true },
      )
      set({ result: data, project: target.id })
    } catch (error) {
      set("error", failure(error))
    } finally {
      set("busy", false)
    }
  }
  function changed() {
    set({ result: undefined, error: "" })
  }
  return (
    <section class="lite-science-migration" aria-label="Import from Claude Science">
      <h3>Continue your research from Claude Science</h3>
      <p>
        In the original conversation, choose Export session to download the JSON and Download artifacts to get the
        artifact ZIP. Download and add uploaded files, earlier versions, or provenance code individually.{" "}
        <a href="https://claude.com/docs/claude-science/artifacts#download-your-work" target="_blank" rel="noreferrer">
          Official export guide
        </a>
      </p>
      <fieldset disabled={s.busy}>
        <label>
          Destination project
          <select
            aria-label="Import destination project"
            value={selected()?.id ?? ""}
            onChange={(e) => {
              set("project", e.currentTarget.value)
              changed()
            }}
          >
            <option value="" disabled>
              Choose a destination project
            </option>
            <For each={projects()}>
              {(project) => <option value={project.id}>{project.name || project.worktree}</option>}
            </For>
          </select>
        </label>
        <Show when={!projects().length}>
          <span>Create a project to import your files.</span>
        </Show>
        <label>
          Conversation JSON
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              set("transcript", e.currentTarget.files?.[0])
              changed()
            }}
          />
        </label>
        <label>
          Artifact ZIP
          <input
            type="file"
            accept=".zip,application/zip"
            onChange={(e) => {
              set("archive", e.currentTarget.files?.[0])
              changed()
            }}
          />
        </label>
        <label>
          Additional research files
          <input
            type="file"
            multiple
            onChange={(e) => {
              set("files", Array.from(e.currentTarget.files ?? []))
              changed()
            }}
          />
        </label>
      </fieldset>
      <p>
        Destination server <code>{new URL(server).host}</code>. Each import can contain up to 64 MiB. The project keeps
        the original JSON and turns recognized user and assistant messages into a conversation. The desktop app’s orgs
        database format is unsupported.
      </p>
      <Show when={size() > 64 * 1024 * 1024}>
        <p role="alert">The selected files exceed 64 MiB. Import them in smaller batches.</p>
      </Show>
      <button
        type="button"
        disabled={
          s.busy || !selected() || (!s.transcript && !s.archive && !s.files.length) || size() > 64 * 1024 * 1024
        }
        onClick={() => void copy()}
      >
        {s.busy ? "Copying…" : "Copy to project"}
      </button>
      <Show when={s.error}>
        <p role="alert">{s.error}</p>
      </Show>
      <Show when={s.result}>
        {(result) => (
          <div role="status">
            <p>
              {result().reused ? "Found an existing copy of this import" : "Created a research conversation"} ·
              Messages: {result().turns} · Files: {result().files}
            </p>
            <Show when={result().transcript && !result().turns}>
              <p>
                No conversation fields were recognized. You can open the original JSON in the conversation artifacts.
              </p>
            </Show>
            <Show when={result().unconverted > 0}>
              <p>Records with content preserved only in the original JSON: {result().unconverted}</p>
            </Show>
            <button type="button" onClick={() => props.onOpen(s.project, result().sessionID)}>
              Continue research
            </button>
          </div>
        )}
      </Show>
    </section>
  )
}
