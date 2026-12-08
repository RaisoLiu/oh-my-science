import "@/index.css"
import "@/app.css"
import { createEffect, lazy, Match, onCleanup, onMount, Show, Suspense, Switch } from "solid-js"
import { MemoryRouter, Route, createMemoryHistory, type RouteSectionProps } from "@solidjs/router"
import type { Project } from "@synsci/sdk/v2/client"
import { PlatformProvider } from "@/context/platform"
import { platform } from "@/context/browser-platform"
import { AppBaseProviders, WorkspaceProviders } from "@/context/workspace-providers"
import { normalizeServerUrl, ServerProvider, useServer } from "@/context/server"
import { GlobalSDKProvider } from "@/context/global-sdk"
import { GlobalSyncProvider } from "@/context/global-sync"
import { CommentsProvider } from "@/context/comments"
import { ToastContainer } from "@/atlas/Toast"
import DirectoryLayout from "@/pages/directory-layout"
import { projectHref } from "@/utils/project-route"
import type { SettingsPanelId } from "@/components/settings/registry"
import { server } from "./api"

const Settings = lazy(() => import("./LiteSettings"))
const Projects = lazy(() => import("./Projects"))
const Tools = lazy(() => import("./LiteTools"))

type Props = {
  panel: "settings" | "tools" | "projects"
  project?: Project
  sessionID?: string
  initialPanel?: SettingsPanelId
  anchor?: string
  onSelect: (projectID: string, sessionID?: string) => void
  onRefresh: () => void
  onSettings: (panel?: SettingsPanelId, anchor?: string) => void
  onProjects: () => void
}

function WorkspaceRoutes(props: Props) {
  const backend = useServer()
  const history = createMemoryHistory()
  const path = () =>
    props.project && props.panel !== "projects"
      ? projectHref(props.project, props.project.worktree, props.sessionID)
      : "/"
  history.set({ value: path(), replace: true, scroll: false })
  createEffect(() => {
    const expected = path()
    if (history.get() !== expected) history.set({ value: expected, replace: true, scroll: false })
  })
  onMount(() => {
    onCleanup(
      history.listen((value) => {
        if (value === path()) return
        const url = new URL(value, location.origin)
        const match = /^\/([^/]+)\/session(?:\/([^/]+))?\/?$/.exec(url.pathname)
        if (match) props.onSelect(decodeURIComponent(match[1]).split("~")[0], match[2] && decodeURIComponent(match[2]))
        else if (url.pathname === "/") props.onProjects()
      }),
    )
  })
  createEffect(() => {
    const active = backend.url
    if (active && active !== normalizeServerUrl(server)) {
      platform.setDefaultServerUrl?.(active)
      location.assign("/lite")
    }
  })
  function Content() {
    return (
      <Suspense fallback={<p class="lite-muted">Loading…</p>}>
        <Switch>
          <Match when={props.panel === "settings"}>
            <Settings initialPanel={props.initialPanel} anchor={props.anchor} />
          </Match>
          <Match when={props.panel === "projects"}>
            <Projects onSelect={props.onSelect} onRefresh={props.onRefresh} />
          </Match>
          <Match when={props.panel === "tools" && props.project}>
            <Tools
              sessionID={props.sessionID}
              onSession={(id) => props.onSelect(props.project!.id, id)}
              onRefresh={props.onRefresh}
              onSettings={() => props.onSettings()}
            />
          </Match>
        </Switch>
      </Suspense>
    )
  }
  return (
    <Show when={backend.url} keyed>
      <GlobalSDKProvider>
        <GlobalSyncProvider>
          <MemoryRouter
            history={history}
            explicitLinks
            preload={false}
            root={(p) => (
              <WorkspaceProviders>
                <ToastContainer />
                {p.children}
              </WorkspaceProviders>
            )}
          >
            <Route path="/" component={Content} />
            <Route
              path="/:dir"
              component={(p: RouteSectionProps) => <DirectoryLayout embedded>{p.children}</DirectoryLayout>}
            >
              <Route
                path="/session/:id?"
                component={() => (
                  <CommentsProvider>
                    <Content />
                  </CommentsProvider>
                )}
              />
            </Route>
          </MemoryRouter>
        </GlobalSyncProvider>
      </GlobalSDKProvider>
    </Show>
  )
}

export default function Workspace(props: Props) {
  return (
    <PlatformProvider value={platform}>
      <AppBaseProviders defaultLocale="en">
        <ServerProvider defaultUrl={server}>
          <WorkspaceRoutes {...props} />
        </ServerProvider>
      </AppBaseProviders>
    </PlatformProvider>
  )
}
