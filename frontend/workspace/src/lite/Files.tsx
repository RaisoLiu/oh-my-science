import { createResource, ErrorBoundary, For, lazy, Match, Show, Suspense, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import type { ProjectApi } from "./api"
import { failure } from "./api"

const Markdown = lazy(() => import("./Markdown"))
const Pdf = lazy(() => import("@/science/renderers/documents/PdfViewer").then((m) => ({ default: m.PdfViewer })))

export default function Files(props: {
  api: ProjectApi
  directory: string
  sessionID?: string
  scope: "project" | "session"
  onScope: (scope: "project" | "session") => void
  path?: string
  onOpen: (path?: string) => void
}) {
  const [state, set] = createStore({ folder: "", root: "", zoom: false })
  const [grants] = createResource(
    () => props.api,
    async (api) =>
      (await (await api.client()).project.filesystem.list(undefined, { throwOnError: true })).data.grants.filter(
        (grant) => !grant.time.revoked && !grant.time.consumed,
      ),
  )
  const session = () => (props.scope === "session" ? props.sessionID : undefined)
  const [nodes, { refetch }] = createResource(
    () => [props.api, state.folder, session()] as const,
    async ([api, path, sessionID]) =>
      (await (await api.client()).file.list({ path: path || ".", sessionID }, { throwOnError: true })).data,
  )
  const name = () => props.path?.split("/").pop() ?? ""
  const extension = () => name().split(".").pop()?.toLowerCase()
  const isImage = () => ["png", "jpg", "jpeg", "gif", "webp", "avif"].includes(extension() ?? "")
  const isMarkdown = () => ["md", "markdown", "mdown"].includes(extension() ?? "")
  const raw = () => props.api.request.url("/file/raw", { path: props.path, sessionID: session(), inline: true })
  const [content] = createResource(
    () => (props.path && !isImage() && extension() !== "pdf" ? ([props.api, props.path, session()] as const) : null),
    async ([api, path, sessionID]) =>
      (await (await api.client()).file.read({ path, sessionID }, { throwOnError: true })).data,
  )
  function chooseSource(scope: "project" | "session", root = "") {
    props.onScope(scope)
    set("root", root)
    browse(root)
  }
  function browse(folder: string) {
    set("folder", folder)
    props.onOpen()
  }
  return (
    <div class="lite-files">
      <Show
        when={props.path}
        fallback={
          <>
            <div class="lite-source-picker" aria-label="File source">
              <button aria-pressed={props.scope === "project" && !state.root} onClick={() => chooseSource("project")}>
                Project files
              </button>
              <Show when={props.sessionID}>
                <button aria-pressed={props.scope === "session"} onClick={() => chooseSource("session")}>
                  Conversation artifacts
                </button>
              </Show>
            </div>
            <Show when={grants()?.length}>
              <label class="lite-connected">
                Linked folder
                <select
                  aria-label="Linked folder"
                  value={state.root}
                  onChange={(e) => chooseSource("project", e.currentTarget.value)}
                >
                  <option value="">Choose folder</option>
                  <For each={grants()}>{(grant) => <option value={grant.path}>{grant.path}</option>}</For>
                </select>
              </label>
            </Show>
            <div class="lite-crumb">
              <button onClick={() => browse(state.root)}>Root folder</button>
              <Show when={state.folder && state.folder !== state.root}>
                <span> / {state.folder.slice(state.root.length).replace(/^\//, "")}</span>
                <button onClick={() => browse(state.folder.split("/").slice(0, -1).join("/"))}>Up one level</button>
              </Show>
            </div>
            <ErrorBoundary
              fallback={(err, reset) => (
                <div role="alert">
                  {failure(err)}{" "}
                  <button
                    onClick={() => {
                      void refetch()
                      reset()
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}
            >
              <Show when={!nodes.loading} fallback={<p>Loading files…</p>}>
                <For each={nodes()} fallback={<p>This folder is empty.</p>}>
                  {(node) => (
                    <button
                      class="lite-file-row"
                      onClick={() => (node.type === "directory" ? browse(node.path) : props.onOpen(node.path))}
                      aria-label={node.name}
                    >
                      <span class="lite-file-kind" aria-hidden="true">
                        {node.type === "directory" ? "DIR" : node.name.split(".").pop()?.slice(0, 4).toUpperCase()}
                      </span>
                      <span>{node.name}</span>
                      <span aria-hidden="true">›</span>
                    </button>
                  )}
                </For>
              </Show>
            </ErrorBoundary>
          </>
        }
      >
        <div class="lite-crumb">
          <button onClick={() => browse(props.path?.split("/").slice(0, -1).join("/") ?? "")}>← Files</button>
          <a href={raw()} target="_blank" rel="noopener noreferrer">
            Open original ↗
          </a>
        </div>
        <h3 class="lite-filename">{name()}</h3>
        <p class="lite-filepath">{props.path}</p>
        <Show when={props.path} keyed>
          {(_path) => (
            <ErrorBoundary fallback={(err) => <p role="alert">{failure(err)}</p>}>
              <Suspense fallback={<p>Loading preview…</p>}>
                <Switch>
                  <Match when={isImage()}>
                    <button
                      class="lite-image"
                      classList={{ zoom: state.zoom }}
                      aria-label="Toggle image zoom"
                      onClick={() => set("zoom", !state.zoom)}
                    >
                      <img src={raw()} alt={name()} />
                    </button>
                  </Match>
                  <Match when={extension() === "pdf"}>
                    <Pdf kind="pdf" data={{ url: raw(), maxPages: 40 }} />
                  </Match>
                  <Match when={content()}>
                    {(data) => (
                      <Show when={data().encoding !== "base64"} fallback={<p>Use the link above to open this file.</p>}>
                        <Show when={isMarkdown()} fallback={<pre class="lite-source">{data().content}</pre>}>
                          <Markdown
                            text={data().content}
                            request={props.api.request}
                            directory={props.directory}
                            base={props.path}
                            sessionID={session()}
                            onFile={props.onOpen}
                          />
                        </Show>
                        <Show when={data().truncated}>
                          <p>Preview shows the beginning of the file.</p>
                        </Show>
                      </Show>
                    )}
                  </Match>
                </Switch>
              </Suspense>
            </ErrorBoundary>
          )}
        </Show>
      </Show>
    </div>
  )
}
