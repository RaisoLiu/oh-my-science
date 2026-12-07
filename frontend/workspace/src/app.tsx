import { WorkspaceProviders } from "@/context/workspace-providers"
export { AppBaseProviders } from "@/context/workspace-providers"
import "@/index.css"
import { Show, Suspense, onCleanup, onMount, type ParentProps } from "solid-js"
import { A, Router, Route, Navigate, type RouteSectionProps } from "@solidjs/router"
import { GlobalSyncProvider } from "@/context/global-sync"
import { GlobalSDKProvider } from "@/context/global-sdk"
import { normalizeServerUrl, ServerProvider, useServer } from "@/context/server"
import { CommentsProvider } from "@/context/comments"
import { usePlatform } from "@/context/platform"
import Layout from "@/pages/layout"
import DirectoryLayout from "@/pages/directory-layout"
import { resolveDefaultServerUrl } from "@/config/server-url"
import { LoadingScreen } from "@synsci/ui/atom-loader"
import { DesktopOnboarding } from "@/atlas/DesktopOnboarding"
import Home from "@/pages/home"
import { Session } from "@/pages/session-loader"
import { DEFAULT_PANEL, preloadPanel } from "@/components/settings/registry"
import { StartupUpdateCheck } from "@/components/settings/startup-update"
import "./app.css"

const NotFound = () => (
  <main class="app-not-found" aria-labelledby="not-found-title">
    <span class="app-not-found__eyebrow">404</span>
    <h1 id="not-found-title">Page not found</h1>
    <p>This address does not match a project, session, or OpenScience workspace.</p>
    <A class="app-not-found__action" href="/">
      Back to Projects
    </A>
  </main>
)

declare global {
  interface Window {
    __OPENSCIENCE__?: { updaterEnabled?: boolean; deepLinks?: string[] }
    __OPENSCIENCE_BASE_URL__?: string
  }
}

function ServerKey(props: ParentProps) {
  const server = useServer()
  return (
    <Show when={server.url} keyed>
      {props.children}
    </Show>
  )
}

function DesktopReadySignal() {
  const platform = usePlatform()
  onMount(() => {
    if (platform.platform !== "desktop") return
    document.documentElement.dataset.openscienceReady = "true"
  })
  onCleanup(() => delete document.documentElement.dataset.openscienceReady)
  return null
}

export function AppInterface(props: { defaultUrl?: string }) {
  const platform = usePlatform()

  // Warm the default Customize panel from the mounted app lifecycle. Keeping
  // this out of module evaluation prevents detached consumers (including
  // isolated renderers) from owning an untracked lazy import.
  onMount(() => void preloadPanel(DEFAULT_PANEL).catch(() => undefined))

  const stored = (() => {
    if (platform.platform !== "web") return
    const result = platform.getDefaultServerUrl?.()
    if (result instanceof Promise) return
    if (!result) return
    return normalizeServerUrl(result)
  })()

  const defaultServerUrl = () => {
    const configured = (() => {
      const direct = normalizeServerUrl(import.meta.env.VITE_OPENSCIENCE_SERVER_URL ?? "")
      if (direct) return direct

      const host = import.meta.env.VITE_OPENSCIENCE_SERVER_HOST
      const port = import.meta.env.VITE_OPENSCIENCE_SERVER_PORT
      if (!host && !port) return
      return normalizeServerUrl(`http://${host ?? "localhost"}:${port ?? "4096"}`)
    })()

    return resolveDefaultServerUrl({
      explicit: normalizeServerUrl(props.defaultUrl ?? ""),
      stored,
      configured,
      hostname: location.hostname,
      origin: window.location.origin,
      dev: import.meta.env.DEV,
    })
  }

  return (
    <ServerProvider defaultUrl={defaultServerUrl()}>
      <ServerKey>
        <DesktopReadySignal />
        <DesktopOnboarding>
          <GlobalSDKProvider>
            <GlobalSyncProvider>
              <Router
                root={(props) => (
                  <WorkspaceProviders startup={<StartupUpdateCheck />}>
                    <Layout>{props.children}</Layout>
                  </WorkspaceProviders>
                )}
              >
                <Route
                  path="/"
                  component={() => (
                    // The projects page shows the same mark at 144 in its own card once
                    // it renders, so the route fallback matches it instead of jumping
                    // from a full-surface size -- and stands it where the card will,
                    // rather than centred on a surface the page does not have
                    // (--science-home-loader-top in pages/home-workbench.css).
                    <Suspense
                      fallback={<LoadingScreen class="science-home__fallback" caption="Loading projects" size={144} />}
                    >
                      <Home />
                    </Suspense>
                  )}
                />
                <Route path="/:dir" component={DirectoryLayout}>
                  <Route path="/" component={() => <Navigate href="session" />} />
                  <Route
                    path="/session/:id?"
                    component={(p: RouteSectionProps) => (
                      <Show when={p.params.id ?? "new"}>
                        <CommentsProvider>
                          <Session fallback={<LoadingScreen caption="Opening session" />} />
                        </CommentsProvider>
                      </Show>
                    )}
                  />
                </Route>
                <Route path="*404" component={NotFound} />
              </Router>
            </GlobalSyncProvider>
          </GlobalSDKProvider>
        </DesktopOnboarding>
      </ServerKey>
    </ServerProvider>
  )
}
