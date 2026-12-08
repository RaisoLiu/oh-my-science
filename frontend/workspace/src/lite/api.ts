import type { OpenScienceClient, Project } from "@synsci/sdk/v2/client"
import { resolveDefaultServerUrl } from "@/config/server-url"
import { createProjectRequest, openscienceFetch, type ProjectRequest } from "@/utils/openscience-fetch"

function serverUrl() {
  const host = import.meta.env.VITE_OPENSCIENCE_SERVER_HOST
  const port = import.meta.env.VITE_OPENSCIENCE_SERVER_PORT
  const configured =
    import.meta.env.VITE_OPENSCIENCE_SERVER_URL || ((host || port) && `http://${host ?? "localhost"}:${port ?? "4096"}`)
  let stored: string | undefined
  try {
    stored = localStorage.getItem("openscience.settings.dat:defaultServerUrl") ?? undefined
  } catch {}
  return resolveDefaultServerUrl({
    configured,
    stored,
    origin: location.origin,
    hostname: location.hostname,
    dev: import.meta.env.DEV,
  })
}

export const server = serverUrl()
export async function globalProjects() {
  return json<Project[]>(await openscienceFetch(server + "/project", { headers: { accept: "application/json" } }))
}
export async function createManagedProject(name: string, source: string) {
  return json<Project>(
    await openscienceFetch(server + "/global/project", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ name, sources: source ? [{ path: source }] : [] }),
    }),
  )
}
export function projectApi(project: Project) {
  let sdk: Promise<OpenScienceClient> | undefined
  const client = () =>
    (sdk ??= import("@synsci/sdk/v2/client")
      .then(({ createOpenScienceClient }) =>
        createOpenScienceClient({
          baseUrl: server,
          projectID: project.id,
          directory: project.worktree,
          fetch: openscienceFetch,
          throwOnError: true,
        }),
      )
      .catch((error) => {
        sdk = undefined
        throw error
      }))
  const request = createProjectRequest({
    baseUrl: () => server,
    projectID: () => project.id,
    directory: () => project.worktree,
    fetch: () => openscienceFetch,
  })
  return { client, request }
}

export type ProjectApi = ReturnType<typeof projectApi>
export function failure(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object") {
    if ("message" in error && typeof error.message === "string") return error.message
    if ("data" in error) return failure(error.data)
    if ("error" in error) return failure(error.error)
    return JSON.stringify(error)
  }
  return "The request failed. Check the server connection."
}

export type MainProfile = {
  id: string
  label: string
  providerID?: string
  modelID?: string
  variant?: string
  skills?: string[]
}
export async function mainProfile(request: ProjectRequest) {
  const res = await request("/config/lite-roles")
  if (!res.ok) throw new Error(`Could not load roles (${res.status})`)
  const config: { roles: MainProfile[] } = await res.json()
  return config.roles.find((role) => role.id === "main")
}

export function setRoute(project: string | undefined, session: string | undefined, push = false) {
  const url = new URL(location.href)
  for (const [key, value] of [
    ["project", project],
    ["session", session],
  ] as const) {
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
  }
  if (url.href === location.href) return
  if (push) history.pushState(null, "", url)
  else history.replaceState(null, "", url)
}

export async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const error = await response.json().catch(() => undefined)
    throw new Error(error ? failure(error) : `HTTP ${response.status}`)
  }
  return response.json()
}
