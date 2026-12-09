import { createHash } from "node:crypto"
import z from "zod"
import { Auth } from "../auth"
import { RouteState } from "../session/route-state"
import { withTimeout } from "../util/timeout"

const Window = z.object({
  name: z.enum(["primary", "secondary"]),
  usedPercent: z.number().min(0).max(100),
  windowMinutes: z.number().positive(),
  resetAt: z.number().positive().optional(),
})
const Reading = z.object({
  status: z.literal("ok"),
  source: z.enum(["live", "cached"]),
  observedAt: z.number(),
  plan: z.string().optional(),
  windows: Window.array().min(1),
})
type Reading = z.infer<typeof Reading>
export const CodexSubscriptionUsage = z.discriminatedUnion("status", [
  Reading,
  z.object({ status: z.literal("disconnected") }),
  z.object({ status: z.literal("unavailable") }),
])
type Result = z.infer<typeof CodexSubscriptionUsage>

const RemoteWindow = z.object({
  used_percent: Window.shape.usedPercent,
  limit_window_seconds: z.number().positive(),
  reset_at: z.number().nullish(),
  reset_after_seconds: z.number().nonnegative().nullish(),
})
const Remote = z.object({
  account_id: z.string().nullish(),
  plan_type: z.string().max(80).nullish(),
  rate_limit: z.object({ primary_window: z.unknown().optional(), secondary_window: z.unknown().optional() }),
})
const provider = "openai-codex"
const deadline = 8_000
const endpoint = "https://chatgpt.com/backend-api/wham/usage"
let last: { owner: string; reading: Reading } | undefined
let flight: { owner: string; result: Promise<Result> } | undefined

function owner(auth: Auth.Oauth) {
  return auth.accountId
    ? "account:" + auth.accountId
    : "token:" +
        createHash("sha256")
          .update(auth.refresh || auth.access)
          .digest("hex")
}

async function live(auth: Auth.Oauth): Promise<Reading | undefined> {
  const signal = AbortSignal.timeout(deadline)
  async function refresh() {
    // Token rotation is shared with running conversations and may outlive this short read.
    const { refreshCodexAuth } = await import("./codex")
    const updated = await refreshCodexAuth(auth)
    signal.throwIfAborted()
    if (auth.accountId && updated.accountId !== auth.accountId) throw new Error("Codex connection changed")
    return updated
  }
  const get = (credentials: Auth.Oauth) =>
    fetch(endpoint, {
      headers: {
        Authorization: "Bearer " + credentials.access,
        ...(credentials.accountId && { "ChatGPT-Account-Id": credentials.accountId }),
        Accept: "application/json",
      },
      redirect: "error",
      signal,
    })
  const expired = !auth.access || auth.expires <= Date.now()
  const credentials = expired ? await refresh() : auth
  let response = await get(credentials)
  if (response.status === 401 && !expired) {
    await response.body?.cancel()
    response = await get(await refresh())
  }
  if (!response.ok) {
    await response.body?.cancel()
    return
  }
  const parsed = Remote.safeParse(await response.json())
  if (!parsed.success) return
  const data = parsed.data
  if (auth.accountId && data.account_id && data.account_id !== auth.accountId) return
  const observedAt = Date.now()
  const windows = (["primary", "secondary"] as const).flatMap((name) => {
    const entry = RemoteWindow.safeParse(data.rate_limit[`${name}_window`])
    if (!entry.success) return []
    const value = entry.data
    const resetAt =
      value.reset_at && value.reset_at > 0
        ? value.reset_at * 1_000
        : value.reset_after_seconds != null
          ? observedAt + value.reset_after_seconds * 1_000
          : undefined
    return [{ name, usedPercent: value.used_percent, windowMinutes: value.limit_window_seconds / 60, resetAt }]
  })
  if (windows.length) return { status: "ok", source: "live", observedAt, plan: data.plan_type ?? undefined, windows }
}

async function read(auth: Auth.Oauth, key: string): Promise<Result> {
  const measured = await withTimeout(live(auth), deadline).catch(() => undefined)
  // Older connections without an account ID share a "default" routing record; that record cannot identify its owner.
  const recorded =
    !measured && auth.accountId && auth.accountId !== "default"
      ? await RouteState.usage(RouteState.accountKey(provider, auth.accountId)).catch(() => undefined)
      : undefined
  const current = await Auth.get(provider)
  if (current?.type !== "oauth") return { status: "disconnected" }
  if (owner(current) !== key) return { status: "unavailable" }
  if (measured) {
    last = { owner: key, reading: measured }
    return measured
  }
  const prior = last?.owner === key ? last.reading : undefined
  const cached =
    recorded?.windows.length && (!prior || recorded.at > prior.observedAt)
      ? { observedAt: recorded.at, plan: recorded.plan, windows: recorded.windows }
      : prior
  if (cached) {
    const windows = cached.windows.filter(
      (window) =>
        Window.safeParse(window).success &&
        (window.resetAt ?? cached.observedAt + window.windowMinutes * 60_000) > Date.now(),
    )
    if (windows.length)
      return { status: "ok", source: "cached", observedAt: cached.observedAt, plan: cached.plan, windows }
  }
  return { status: "unavailable" }
}

export async function codexSubscriptionUsage(): Promise<Result> {
  const auth = await Auth.get(provider)
  if (auth?.type !== "oauth") {
    last = undefined
    return { status: "disconnected" }
  }
  const key = owner(auth)
  if (flight?.owner === key) return flight.result
  const result = read(auth, key).finally(() => {
    if (flight?.result === result) flight = undefined
  })
  flight = { owner: key, result }
  return result
}
