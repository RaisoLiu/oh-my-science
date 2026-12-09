import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import { Auth } from "../../src/auth"
import { RouteState } from "../../src/session/route-state"
import { UsageSettingsRoutes } from "../../src/server/routes/settings/usage"
import { Storage } from "../../src/storage/storage"

const provider = "openai-codex"
const url = "https://chatgpt.com/backend-api/wham/usage"
const window = { used_percent: 14, limit_window_seconds: 18_000, reset_at: Math.ceil(Date.now() / 1_000) + 900 }

async function connect(accountId?: string) {
  const auth: Auth.Oauth = {
    type: "oauth",
    refresh: "fixture-refresh-" + crypto.randomUUID(),
    access: "fixture-access-" + crypto.randomUUID(),
    expires: Date.now() + 3_600_000,
    accountId,
  }
  await Auth.set(provider, auth)
  return auth
}

function upstream(handler: (request: Request) => Response | Promise<Response>) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) => Promise.resolve(handler(new Request(input, init))),
      { preconnect: globalThis.fetch.preconnect },
    ),
  )
}

async function read() {
  const response = await UsageSettingsRoutes().request("/codex")
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toBe("no-store")
  return response.json()
}

let prior: Auth.Info | undefined
beforeEach(async () => {
  prior = await Auth.get(provider)
})
afterEach(async () => {
  if (prior) await Auth.set(provider, prior)
  else await Auth.remove(provider)
})

test("reports subscription limits without sending an inference request or exposing account details", async () => {
  const auth = await connect(crypto.randomUUID())
  let received: Request | undefined
  using connection = upstream((request) => {
    received = request
    return Response.json({
      account_id: auth.accountId,
      email: "fixture@example.test",
      plan_type: "plus",
      rate_limit: { primary_window: window, secondary_window: { used_percent: 0, limit_window_seconds: 604_800 } },
    })
  })
  const result = await read()
  expect(received?.url).toBe(url)
  expect(received?.method).toBe("GET")
  expect(received?.headers.get("authorization")).toBe("Bearer " + auth.access)
  expect(received?.headers.get("ChatGPT-Account-Id")).toBe(auth.accountId!)
  expect(received?.redirect).toBe("error")
  expect(result).toEqual({
    status: "ok",
    source: "live",
    observedAt: expect.any(Number),
    plan: "plus",
    windows: [
      { name: "primary", usedPercent: 14, windowMinutes: 300, resetAt: window.reset_at * 1000 },
      { name: "secondary", usedPercent: 0, windowMinutes: 10080 },
    ],
  })
  expect(connection).toHaveBeenCalledTimes(1)
})

test("unavailable readings keep their measurement time and never cross subscriptions", async () => {
  const auth = await connect(crypto.randomUUID())
  let online = true
  using connection = upstream(() =>
    online
      ? Response.json({ account_id: auth.accountId, rate_limit: { primary_window: window } })
      : Response.json({ details: "provider-only error" }, { status: 503 }),
  )
  const measured = await read()
  online = false
  expect(await read()).toEqual({ ...measured, source: "cached" })
  await connect(crypto.randomUUID())
  expect(await read()).toEqual({ status: "unavailable" })
  online = true
  expect(await read()).toEqual({ status: "unavailable" })
  await Auth.remove(provider)
  expect(await read()).toEqual({ status: "disconnected" })
  expect(connection).toHaveBeenCalledTimes(4)
})

test("only matching, unexpired account usage headers can serve as fallback", async () => {
  const account = crypto.randomUUID()
  const seen = {
    credits: { has: false, unlimited: false, balance: 0 },
    plan: "pro",
    windows: [
      { name: "primary" as const, usedPercent: 22, windowMinutes: 300, resetAt: Date.now() - 5000 },
      { name: "secondary" as const, usedPercent: 51, windowMinutes: 10080, resetAt: Date.now() + 900000 },
    ],
  }
  await RouteState.recordUsage(RouteState.accountKey(provider, account), seen)
  const anonymous = RouteState.accountKey(provider, "default")
  const previous = await RouteState.usage(anonymous)
  await using restore = {
    async [Symbol.asyncDispose]() {
      const path = ["route_usage", "global", encodeURIComponent(anonymous)]
      if (previous) await Storage.write(path, previous)
      else await Storage.remove(path)
    },
  }
  await RouteState.recordUsage(anonymous, seen)
  await connect(account)
  using connection = upstream(() => new Response(null, { status: 503 }))
  expect(await read()).toEqual({
    status: "ok",
    source: "cached",
    plan: "pro",
    observedAt: expect.any(Number),
    windows: [seen.windows[1]],
  })
  await connect()
  expect(await read()).toEqual({ status: "unavailable" })
  expect(connection).toHaveBeenCalledTimes(2)
})

test("shares concurrent reads and discards a result if the account changes during the request", async () => {
  const auth = await connect(crypto.randomUUID())
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  using connection = upstream(async () => {
    started.resolve()
    return response.promise
  })
  const first = read()
  await started.promise
  const concurrent = read()
  await Bun.sleep(20)
  await connect(crypto.randomUUID())
  response.resolve(Response.json({ account_id: auth.accountId, rate_limit: { primary_window: window } }))
  expect(await first).toEqual({ status: "unavailable" })
  expect(await concurrent).toEqual({ status: "unavailable" })
  expect(connection).toHaveBeenCalledTimes(1)
})

test("reads with the renewed subscription token after a 401 and preserves zero as a reported value", async () => {
  const auth = await connect(crypto.randomUUID())
  const renewed = "renewed-" + crypto.randomUUID()
  const calls: string[] = []
  using connection = upstream(async (request) => {
    calls.push(request.url)
    if (request.url === "https://auth.openai.com/oauth/token")
      return Response.json({ access_token: renewed, refresh_token: auth.refresh, expires_in: 3600 })
    if (request.headers.get("authorization") !== "Bearer " + renewed) return new Response(null, { status: 401 })
    return Response.json({ rate_limit: { primary_window: { ...window, used_percent: 0 } } })
  })
  expect(await read()).toMatchObject({ status: "ok", source: "live", windows: [{ usedPercent: 0 }] })
  expect(calls).toEqual([url, "https://auth.openai.com/oauth/token", url])
  expect(connection).toHaveBeenCalledTimes(3)
})
