import { createResource, createSignal, For, Show, lazy, Suspense } from "solid-js"
import { useDialog } from "@synsci/ui/context/dialog"
import { DialogSelectServer } from "@/components/dialog-select-server"
import { useCreateProjectDialog } from "@/components/create-project-dialog"
import { projectPrefs } from "@/atlas/store/projectPrefs"
import { confirmDialog } from "@/atlas/dialogs"
import { projectName } from "@/pages/home-projects"
import { failure, globalProjects, json, projectApi } from "./api"
import type { Project } from "@synsci/sdk/v2/client"

const ScienceMigration = lazy(() => import("./ScienceMigration"))

export default function Projects(props: {
  onSelect: (project: string, session?: string) => void
  onRefresh: () => void
}) {
  const dialog = useDialog()
  const [projects, { refetch }] = createResource(globalProjects)
  const [migration, setMigration] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal("")
  const pinned = (p: Project) => projectPrefs.favorites().has(p.id) || projectPrefs.favorites().has(p.worktree)
  const filtered = () =>
    (projects() ?? [])
      .filter((p) => [p.id, projectName(p), p.worktree].join(" ").toLowerCase().includes(query().trim().toLowerCase()))
      .sort(
        (a, b) =>
          Number(!!a.time.archived) - Number(!!b.time.archived) ||
          Number(pinned(b)) - Number(pinned(a)) ||
          projectName(a).localeCompare(projectName(b)),
      )
  const create = useCreateProjectDialog(async (project, conversations) => {
    if (conversations) {
      try {
        await (await projectApi(project).client()).session.importProject({}, { throwOnError: true })
      } catch (err) {
        setError(failure(err))
        await refetch()
        props.onRefresh()
        return
      }
    }
    props.onSelect(project.id)
  })
  async function archive(p: Project) {
    const archived = !p.time.archived
    if (
      archived &&
      !(await confirmDialog(dialog, {
        title: "封存 " + projectName(p) + "？",
        message: "保留檔案與對話，可隨時還原。",
        confirmLabel: "封存",
      }))
    )
      return
    setBusy(p.id)
    setError("")
    try {
      await json(
        await projectApi(p).request("/project/" + encodeURIComponent(p.id), {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ archived }),
        }),
      )
      if (archived) projectPrefs.hide(p.id, p.worktree)
      else projectPrefs.unhide(p.id, p.worktree)
      await refetch()
      props.onRefresh()
    } catch (err) {
      setError(failure(err))
    } finally {
      setBusy("")
    }
  }
  return (
    <section class="lite-projects">
      <div class="lite-project-actions">
        <input
          aria-label="搜尋專案"
          placeholder="搜尋專案"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <button onClick={create}>新增或匯入專案</button>
        <button aria-expanded={migration()} onClick={() => setMigration(!migration())}>
          匯入 Claude Science
        </button>
        <button onClick={() => dialog.show(() => <DialogSelectServer />)}>切換伺服器</button>
      </div>
      <Show when={migration()}>
        <Suspense fallback={<p>載入中…</p>}>
          <ScienceMigration projects={projects() ?? []} onOpen={props.onSelect} />
        </Suspense>
      </Show>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <ul>
        <For each={filtered()} fallback={<li>{projects.loading ? "載入中…" : "沒有符合的專案"}</li>}>
          {(p) => (
            <li>
              <div>
                <strong>{projectName(p)}</strong>
                <small>{p.worktree}</small>
              </div>
              <Show when={!p.time.archived}>
                <button onClick={() => props.onSelect(p.id)}>開啟</button>
                <button aria-pressed={pinned(p)} onClick={() => projectPrefs.toggleFavorite(p.id, p.worktree)}>
                  收藏
                </button>
              </Show>
              <button disabled={!!busy()} onClick={() => void archive(p)}>
                {p.time.archived ? "還原" : "封存"}
              </button>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
