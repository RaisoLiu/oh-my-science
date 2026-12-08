import { createResource, ErrorBoundary, For, lazy, Match, Show, Suspense, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { Portal } from "solid-js/web"
import { getDirectory, getFilename } from "@synsci/util/path"
import { FileChromeProvider, useFileChrome } from "@/atlas/file-chrome"
import { localPathRoot, normalizeLocalPath, relativeLocalPath } from "@/utils/local-path"
import type { ProjectApi } from "./api"

const Markdown = lazy(() => import("./Markdown"))
const Pdf = lazy(() => import("@/science/renderers/documents/PdfViewer").then((m) => ({ default: m.PdfViewer })))

function PdfFooter() {
  const chrome = useFileChrome()
  return <footer class="lite-pdf-footer" aria-label="PDF controls" ref={(el) => chrome?.setSlot(el)} />
}

export default function Files(props: {
  api: ProjectApi
  heading: HTMLElement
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
  const name = () => getFilename(props.path)
  const folderLabel = () => {
    const relative = relativeLocalPath(state.folder, state.root || props.directory)
    return localPathRoot(relative) ? getFilename(relative) : relative
  }
  const extension = () => name().split(".").pop()?.toLowerCase()
  const isImage = () => ["png", "jpg", "jpeg", "gif", "webp", "avif"].includes(extension() ?? "")
  const isMarkdown = () => ["md", "markdown", "mdown"].includes(extension() ?? "")
  const raw = (inline: boolean) =>
    props.api.request.url("/file/raw", { path: props.path, sessionID: session(), inline })
  function download() {
    const link = document.createElement("a")
    link.href = raw(false)
    link.download = name()
    link.click()
  }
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
                  <For each={grants()}>
                    {(grant) => <option value={grant.path}>{getFilename(grant.path) || "Root folder"}</option>}
                  </For>
                </select>
              </label>
            </Show>
            <div class="lite-crumb">
              <button onClick={() => browse(state.root)}>Root folder</button>
              <Show when={folderLabel()}>
                <span> / {folderLabel()}</span>
                <button onClick={() => browse(normalizeLocalPath(getDirectory(state.folder)))}>Up one level</button>
              </Show>
            </div>
            <ErrorBoundary
              fallback={(_, reset) => (
                <div role="alert">
                  This folder could not be read.{" "}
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
        <Portal mount={props.heading}>
          <div class="lite-preview-heading">
            <button type="button" onClick={() => browse(normalizeLocalPath(getDirectory(props.path)))}>
              ← Files
            </button>
            <Show when={extension() === "pdf"}>
              <span class="lite-file-kind">PDF</span>
            </Show>
            <h2 class="lite-filename" title={name()}>
              {name()}
            </h2>
            <button type="button" onClick={download}>
              Download
            </button>
          </div>
        </Portal>
        <Show when={props.path} keyed>
          {(_path) => (
            <ErrorBoundary fallback={<p role="alert">This file could not be previewed.</p>}>
              <Suspense fallback={<p>Loading preview…</p>}>
                <Switch>
                  <Match when={isImage()}>
                    <button
                      class="lite-image"
                      classList={{ zoom: state.zoom }}
                      aria-label="Toggle image zoom"
                      onClick={() => set("zoom", !state.zoom)}
                    >
                      <img src={raw(true)} alt={name()} />
                    </button>
                  </Match>
                  <Match when={extension() === "pdf"}>
                    <FileChromeProvider>
                      <Pdf kind="pdf" filename={name()} data={{ url: raw(true), maxPages: 40 }} />
                      <PdfFooter />
                    </FileChromeProvider>
                  </Match>
                  <Match when={content()}>
                    {(data) => (
                      <Show when={data().encoding !== "base64"} fallback={<p>Download this file to view it.</p>}>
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
