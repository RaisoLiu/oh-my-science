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
            <div class="lite-source-picker" aria-label="檔案來源">
              <button aria-pressed={props.scope === "project" && !state.root} onClick={() => chooseSource("project")}>
                專案檔案
              </button>
              <Show when={props.sessionID}>
                <button aria-pressed={props.scope === "session"} onClick={() => chooseSource("session")}>
                  對話產物
                </button>
              </Show>
            </div>
            <Show when={grants()?.length}>
              <label class="lite-connected">
                已連結資料夾
                <select
                  aria-label="已連結資料夾"
                  value={state.root}
                  onChange={(e) => chooseSource("project", e.currentTarget.value)}
                >
                  <option value="">選擇資料夾</option>
                  <For each={grants()}>{(grant) => <option value={grant.path}>{grant.path}</option>}</For>
                </select>
              </label>
            </Show>
            <div class="lite-crumb">
              <button onClick={() => browse(state.root)}>根目錄</button>
              <Show when={state.folder && state.folder !== state.root}>
                <span> / {state.folder.slice(state.root.length).replace(/^\//, "")}</span>
                <button onClick={() => browse(state.folder.split("/").slice(0, -1).join("/"))}>上一層</button>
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
                    重試
                  </button>
                </div>
              )}
            >
              <Show when={!nodes.loading} fallback={<p>讀取檔案清單…</p>}>
                <For each={nodes()} fallback={<p>此目錄沒有檔案。</p>}>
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
          <button onClick={() => browse(props.path?.split("/").slice(0, -1).join("/") ?? "")}>← 檔案</button>
          <a href={raw()} target="_blank" rel="noopener noreferrer">
            開啟原檔 ↗
          </a>
        </div>
        <h3 class="lite-filename">{name()}</h3>
        <p class="lite-filepath">{props.path}</p>
        <Show when={props.path} keyed>
          {(_path) => (
            <ErrorBoundary fallback={(err) => <p role="alert">{failure(err)}</p>}>
              <Suspense fallback={<p>載入預覽…</p>}>
                <Switch>
                  <Match when={isImage()}>
                    <button
                      class="lite-image"
                      classList={{ zoom: state.zoom }}
                      aria-label="切換圖片縮放"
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
                      <Show when={data().encoding !== "base64"} fallback={<p>此檔案可透過上方連結開啟。</p>}>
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
                          <p>目前僅顯示檔案開頭。</p>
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
