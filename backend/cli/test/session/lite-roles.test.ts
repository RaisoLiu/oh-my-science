import { expect, test } from "bun:test"
import path from "node:path"
import { tmpdir, fullAccessExecution, sandboxedExecution } from "../fixture/fixture"
import { Sandbox } from "../../src/sandbox/sandbox"
import { LiteRoles } from "../../src/config/lite-roles"
import { LiteAssignment } from "../../src/session/lite-assignment"
import { Instance } from "../../src/project/instance"
import { ConfigRoutes } from "../../src/server/routes/config"
import { LocalModelsRoutes } from "../../src/server/routes/settings/local"
import { Config } from "../../src/config/config"
import { PermissionNext } from "../../src/permission/next"
import { Agent } from "../../src/agent/agent"
import { Session } from "../../src/session"
import { Server } from "../../src/server/server"
import { Identifier } from "../../src/id/id"
import { TaskTool } from "../../src/tool/task"
import { SessionFilesystem } from "../../src/session/filesystem"
import { $ } from "bun"

const fixture = {
  enabled_providers: ["fixture"],
  billing: { llm: "byok" as const },
  provider: {
    fixture: {
      name: "Local fixture",
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL: "http://127.0.0.1:1/v1", apiKey: "local-only" },
      models: {
        test: {
          name: "Test",
          tool_call: true,
          limit: { context: 131072, output: 2048 },
          variants: { low: { reasoningEffort: "low" }, high: { reasoningEffort: "high" } },
        },
      },
    },
  },
}
const select = (r: LiteRoles.Role, variant: string): LiteRoles.Role => ({
  ...r,
  providerID: "fixture",
  modelID: "test",
  variant,
})
const signal = new AbortController().signal

test("save main and reviewer on one model with distinct efforts, pin a child, reject unsupported settings", async () => {
  await using tmp = await tmpdir({ git: true, config: fixture })
  await Instance.provide({
    directory: tmp.path,
    fn: async () => {
      const routes = ConfigRoutes()
      const roles = LiteRoles.defaults.map((r) => select(r, r.id === "reviewer" ? "high" : "low"))
      const save = (items: LiteRoles.Role[]) =>
        routes.request("/lite-roles", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roles: items }),
        })
      expect((await save(roles)).status).toBe(200)
      const stored = await (await routes.request("/lite-roles")).json()
      expect(stored.roles.map((r: LiteRoles.Role) => r.variant)).toEqual(["low", "low", "high"])
      const reviewer = await Agent.get("lite-reviewer")
      expect(PermissionNext.disabled(["edit", "bash", "task", "mcp", "write", "read"], reviewer.permission).size).toBe(
        6,
      )
      const child = await Session.create({})
      expect(
        (await LiteAssignment.pin(child.id, roles[2], { providerID: "fixture", modelID: "test" }, "low")).variant,
      ).toBe("high")
      expect(
        (
          await LiteAssignment.pin(
            child.id,
            { ...roles[2], variant: "low" },
            { providerID: "fixture", modelID: "test" },
            "low",
          )
        ).variant,
      ).toBe("high")
      const bad = roles.map((r) => ({ ...r, variant: "absent" }))
      expect((await save(bad)).status).toBe(400)
      expect((await LiteRoles.get()).roles[2].variant).toBe("high")
    },
  })
})

test("session settings round-trip independently, validate replacements atomically and cannot be edited from a different project", async () => {
  await using project = await tmpdir({ git: true, config: fixture })
  await using other = await tmpdir({ git: true, config: fixture })
  const request = (method: string, route: string, body?: unknown, directory = project.path) =>
    Server.App().request(`http://localhost/session${route}?directory=${encodeURIComponent(directory)}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const model = { providerID: "fixture", modelID: "test", variant: "high" }
  const settings = { model, roleModels: { worker: { ...model, variant: "low" } } }
  const created = await request("POST", "", { title: "First", liteSettings: settings })
  expect(created.status).toBe(200)
  const first = Session.Info.parse(await created.json())
  expect(first.liteSettings).toEqual(settings)
  const second = Session.Info.parse(await (await request("POST", "", { title: "Second" })).json())
  const route = "/" + first.id
  const invalidID = Identifier.descending("session")
  expect((await request("POST", "", { id: invalidID, liteSettings: { sshHostID: "missing-host" } })).status).toBe(400)
  expect((await request("GET", "/" + invalidID)).status).toBe(404)
  for (const invalid of [
    { model: { ...model, variant: "missing-effort" } },
    { roleModels: { main: model } },
    { roleModels: { unknown: model } },
    { roleModels: { reviewer: { ...model, modelID: "not-in-the-catalog" } } },
    { sshHostID: "missing-host" },
  ]) {
    expect((await request("PATCH", route, { title: "Rejected", liteSettings: invalid })).status).toBe(400)
  }
  const fork = Session.Info.parse(await (await request("POST", route + "/fork", {})).json())
  expect(fork.liteSettings).toEqual(settings)
  const crossing = await request("PATCH", route, { liteSettings: {} }, other.path)
  expect(crossing.status).toBe(404)
  expect(await (await request("GET", route)).json()).toMatchObject({ title: "First", liteSettings: settings })
  expect((await request("PATCH", route, { liteSettings: {} })).status).toBe(200)
  expect((await (await request("GET", route)).json()).liteSettings).toEqual({})
  const retry = await request("POST", "", { id: first.id, liteSettings: settings })
  expect((await retry.json()).liteSettings).toEqual({})
  expect((await (await request("GET", "/" + second.id)).json()).liteSettings).toBeUndefined()
  expect((await (await request("GET", "/" + fork.id)).json()).liteSettings).toEqual(settings)
})

test("local endpoint registration keeps equal-port hosts distinct and exposes declared efforts", async () => {
  await using tmp = await tmpdir({ git: true })
  await Instance.provide({
    directory: tmp.path,
    fn: async () => {
      const ids = new Set<string>()
      const register = async (url: string) => {
        const response = await LocalModelsRoutes().request("/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url,
            matchEndpoint: true,
            merge: true,
            models: ["lab-fixture"],
            reasoningEfforts: ["low", "high"],
          }),
        })
        expect(response.status).toBe(200)
        const { id } = (await response.json()) as { id: string }
        ids.add(id)
        return id
      }
      try {
        const id = await register("http://127.0.0.1:9183/v1")
        expect(await register("http://127.0.0.1:9183")).toBe(id)
        expect(await register("http://127.0.0.2:9183/v1")).not.toBe(id)
        const response = await ConfigRoutes().request("/providers")
        const { providers } = (await response.json()) as {
          providers: { id: string; models: Record<string, { variants: Record<string, unknown> }> }[]
        }
        expect(Object.keys(providers.find((p) => p.id === id)!.models["lab-fixture"].variants).sort()).toEqual([
          "high",
          "low",
        ])
      } finally {
        for (const id of ids) await Config.removeProvider(id, "global")
      }
    },
  })
})

test("freeze reviewer evidence at the selected worker file; detect a subsequent edit; enforce direct parent", async () => {
  await using tmp = await tmpdir({ git: true })
  await Instance.provide({
    directory: tmp.path,
    fn: async () => {
      const parent = await Session.create({ workspace: "project" }),
        writer = await Session.create({ parentID: parent.id }),
        review = await Session.create({ parentID: parent.id })
      const stranger = await Session.create({})
      const source = path.join(await SessionFilesystem.workspace(writer.id), "report.md")
      await Bun.write(source, "Original finding\n")
      await SessionFilesystem.shareWorkerScratch({ parentSessionID: parent.id, childSessionID: writer.id })
      const target = { kind: "file" as const, childID: writer.id, path: "report.md" }
      const r = await LiteAssignment.prepare(LiteRoles.defaults[2], review.id, parent.id, target, signal)
      expect(r?.evidence).toBe("Original finding\n")
      expect((await LiteAssignment.reviewStatus(parent.id, review.id, signal)).stale).toBe(false)
      await Bun.write(source, "Updated finding\n")
      expect((await LiteAssignment.reviewStatus(parent.id, review.id, signal)).stale).toBe(true)
      expect(
        (await LiteAssignment.prepare(LiteRoles.defaults[2], review.id, parent.id, target, signal))?.evidence,
      ).toBe("Original finding\n")
      await expect(LiteAssignment.reviewStatus(stranger.id, review.id, signal)).rejects.toThrow()
    },
  })
})

test("a Git writer edits a ready independent checkout and a non-Git writer gets private scratch", async () => {
  for (const git of [true, false]) {
    await using tmp = await tmpdir({ git })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        await using sandbox = Sandbox.available() ? await sandboxedExecution() : await fullAccessExecution()
        const source = path.join(tmp.path, "input.txt")
        await Bun.write(source, "parent")
        if (git)
          await $`git add input.txt`
            .cwd(tmp.path)
            .quiet()
            .then(() =>
              $`git -c user.name=test -c user.email=test@example.invalid commit -m fixture`.cwd(tmp.path).quiet(),
            )
        const parent = await Session.create({ workspace: "project" }),
          child = await Session.create({ parentID: parent.id })
        const work = await LiteAssignment.prepare(
          { ...LiteRoles.defaults[1], access: "write" },
          child.id,
          parent.id,
          undefined,
          signal,
        )
        expect(work?.location).toBe(await SessionFilesystem.toolDirectory(child.id))
        expect(work?.location).not.toBe(tmp.path)
        await expect(
          SessionFilesystem.authorize({ sessionID: child.id, path: source, access: "write" }),
        ).rejects.toThrow()
        await expect(
          SessionFilesystem.authorize({
            sessionID: child.id,
            path: path.join(work!.location!, ".git"),
            access: "write",
          }),
        ).rejects.toThrow()
        expect(
          (
            await SessionFilesystem.authorize({
              sessionID: child.id,
              path: path.join(work!.location!, "input.txt"),
              access: "write",
            })
          ).path,
        ).toBe(path.join(work!.location!, "input.txt"))
        if (git) expect(await Bun.file(path.join(work!.location!, "input.txt")).text()).toBe("parent")
        await Bun.write(path.join(work!.location!, "input.txt"), "worker")
        expect(await Bun.file(source).text()).toBe("parent")
      },
    })
  }
})

function stream(model: string, content: string) {
  const chunks = [
    {
      delta: { role: "assistant", content },
      finish_reason: null,
    },
    { delta: {}, finish_reason: "stop" },
  ].map(
    (c) =>
      "data: " +
      JSON.stringify({
        id: "roles-test",
        object: "chat.completion.chunk",
        created: 1,
        model,
        choices: [{ index: 0, ...c }],
      }) +
      "\n\n",
  )
  return new Response(chunks.join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
}

test("the provider receives main low and a tool-free reviewer high on the same model", async () => {
  const requests: Array<{ reasoning_effort?: string; model: string; tools?: unknown[]; messages: unknown[] }> = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const b = (await req.json()) as (typeof requests)[number]
      requests.push(b)
      return stream(b.model, "Outcome: Complete. Reviewed the supplied evidence.")
    },
  })
  try {
    const model = "fixture/test"
    await using tmp = await tmpdir({
      git: true,
      init: (dir) =>
        Bun.write(
          path.join(dir, ".openscience", "skills", "role-proof", "SKILL.md"),
          "---\nname: role-proof\ndescription: Confirm reviewer context.\n---\nROLE_SKILL_819\n",
        ),
      config: {
        ...fixture,
        model,
        small_model: model,
        provider: {
          fixture: { ...fixture.provider.fixture, options: { apiKey: "local", baseURL: server.url + "v1" } },
        },
      },
    })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const { RuntimeRuns } = await import("../../src/runtime/runs")
        const roles = LiteRoles.defaults.map((r) => ({
          ...select(r, r.id === "reviewer" ? "high" : "low"),
          skills: r.id === "reviewer" ? ["role-proof"] : [],
        }))
        await LiteRoles.save({ roles })
        Agent.invalidate()
        const parent = await Session.create({ workspace: "project" })
        const run = await RuntimeRuns.prompt({
          lite: true,
          effort: "normal",
          sessionID: parent.id,
          requestID: "review-profile",
          parts: [
            {
              type: "subtask",
              agent: "lite-reviewer",
              description: "Role integration",
              prompt: "Identify the value in the selected snapshot.",
              reviewTarget: { kind: "text", text: "REVIEW_EVIDENCE_391" },
            },
          ],
        })
        let state = await RuntimeRuns.get(parent.id, run.runID)
        for (let i = 0; i < 140 && (state.state === "accepted" || state.state === "running"); i++) {
          await Bun.sleep(100)
          state = await RuntimeRuns.get(parent.id, run.runID)
        }
        if (state.state !== "completed") throw new Error(JSON.stringify(state))
        expect(state.state).toBe("completed")
        const reviewer = requests.find(
          (r) => r.reasoning_effort === "high" && JSON.stringify(r.messages).includes("REVIEW_EVIDENCE_391"),
        )
        expect(reviewer?.model).toBe("test")
        expect(JSON.stringify(reviewer?.messages)).toContain("ROLE_SKILL_819")
        expect(reviewer?.tools ?? []).toHaveLength(0)
        expect(requests.some((r) => r.reasoning_effort === "low" && r.model === "test")).toBe(true)
      },
    })
  } finally {
    server.stop(true)
  }
}, 25_000)

test("parallel named workers have independent cancellation and retain their own reports", async () => {
  const reached = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const finish = Promise.withResolvers<void>()
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as { model: string; messages: unknown[] }
      const brief = JSON.stringify(body.messages)
      if (brief.includes("PARALLEL_HOLD_134")) {
        reached[0].resolve()
        await finish.promise
      } else if (brief.includes("PARALLEL_DONE_135")) {
        reached[1].resolve()
        await reached[0].promise
      }
      return stream(body.model, "Outcome: Complete. INDEPENDENT_RESULT_135")
    },
  })
  try {
    await using tmp = await tmpdir({
      git: true,
      config: {
        ...fixture,
        model: "fixture/test",
        small_model: "fixture/test",
        provider: {
          fixture: { ...fixture.provider.fixture, options: { apiKey: "local", baseURL: server.url + "v1" } },
        },
      },
    })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const worker = select(LiteRoles.defaults[1], "low")
        await LiteRoles.save({
          roles: [...LiteRoles.defaults, { ...worker, id: "first" }, { ...worker, id: "second" }],
        })
        Agent.invalidate()
        const parent = await Session.create({ workspace: "project" })
        const uid = Identifier.ascending("message"),
          aid = Identifier.ascending("message")
        const model = { providerID: "fixture", modelID: "test" }
        await Session.updateMessage({
          id: uid,
          sessionID: parent.id,
          role: "user",
          effort: "normal",
          model,
          agent: "research",
          time: { created: Date.now() },
        })
        await Session.updateMessage({
          id: aid,
          sessionID: parent.id,
          parentID: uid,
          role: "assistant",
          ...model,
          mode: "research",
          agent: "research",
          path: { cwd: tmp.path, root: tmp.path },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: Date.now() },
        })
        const task = await TaskTool.init()
        const stop = new AbortController()
        const run = (name: string, brief: string, abort: AbortSignal) =>
          task.execute(
            { description: name, prompt: brief, subagent_type: "lite-" + name },
            {
              sessionID: parent.id,
              messageID: aid,
              callID: crypto.randomUUID(),
              agent: "research",
              abort,
              messages: [],
              metadata: () => {},
              ask: async () => {},
              extra: { bypassAgentCheck: true },
            },
          )
        const a = run("first", "Analyze PARALLEL_HOLD_134.", stop.signal).then(
          (result) => result,
          (reason) => reason,
        )
        const b = run("second", "Analyze PARALLEL_DONE_135.", signal)
        try {
          await Promise.race([
            Promise.all(reached.map((item) => item.promise)),
            Bun.sleep(7_000).then(() => {
              throw new Error("Both workers did not reach the provider")
            }),
          ])
          stop.abort(new Error("Stopped first worker"))
          const result = await b
          expect(result.metadata.outcome).toBe("completed")
          expect(result.output).toContain("INDEPENDENT_RESULT_135")
          expect((await Session.children(parent.id)).length).toBe(2)
          finish.resolve()
          const stopped = await a
          expect(stopped instanceof Error || stopped.metadata.outcome !== "completed").toBe(true)
        } finally {
          stop.abort()
          finish.resolve()
          await Promise.allSettled([a, b])
        }
      },
    })
  } finally {
    finish.resolve()
    reached[0].resolve()
    server.stop(true)
  }
}, 25_000)

test("automatic review respects task permissions, reviews each finished reply once, and leaves the lead free", async () => {
  const { RuntimeRuns } = await import("../../src/runtime/runs")
  const { RuntimeDecisions } = await import("../../src/runtime/decisions")
  const reviewStarted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const reviewed: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as {
        model: string
        messages: unknown[]
        tools?: unknown[]
        reasoning_effort?: string
      }
      if (body.reasoning_effort === "high") {
        reviewed.push(JSON.stringify(body.messages))
        expect(body.tools ?? []).toHaveLength(0)
        reviewStarted.resolve()
        await release.promise
        return stream(body.model, "Reviewed the supplied conversation evidence.")
      }
      return stream(body.model, "The main answer is 42.")
    },
  })
  const wait = async <T>(read: () => Promise<T>, match: (value: T) => boolean) => {
    for (let i = 0; i < 200; i++) {
      const value = await read()
      if (match(value)) return value
      await Bun.sleep(60)
    }
    throw new Error("Timed out waiting for " + match)
  }
  try {
    await using tmp = await tmpdir({
      git: true,
      config: {
        ...fixture,
        model: "fixture/test",
        small_model: "fixture/test",
        provider: {
          fixture: { ...fixture.provider.fixture, options: { apiKey: "local", baseURL: server.url + "v1" } },
        },
      },
    })
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const parent = await Session.create({
          permission: [{ permission: "task", pattern: "lite-reviewer", action: "ask" }],
        })
        const request = (n: number) => ({
          lite: true,
          sessionID: parent.id,
          effort: "normal" as const,
          requestID: "review-" + n,
          message: "Question " + n,
        })
        const setEnabled = async (enabled: boolean) => {
          await LiteRoles.save({
            roles: LiteRoles.defaults.map((r) => ({
              ...select(r, r.id === "reviewer" ? "high" : "low"),
              ...(r.id === "reviewer" ? { autoReview: enabled } : {}),
            })),
          })
          Agent.invalidate()
        }
        await setEnabled(false)
        const disabled = await RuntimeRuns.prompt(request(0))
        await wait(
          () => RuntimeRuns.get(parent.id, disabled.runID),
          (run) => run.state === "completed",
        )
        expect(await Session.children(parent.id)).toHaveLength(0)
        await setEnabled(true)
        const first = await RuntimeRuns.prompt(request(1))
        const asks = await wait(
          () => PermissionNext.list(),
          (items) => items.some((p) => p.sessionID === parent.id),
        )
        expect(await Session.children(parent.id)).toHaveLength(0)
        expect(asks[0]?.permission).toBe("task")
        await RuntimeDecisions.decide({
          kind: "permission",
          sessionID: parent.id,
          requestID: asks[0]!.id,
          reply: "once",
        })
        await reviewStarted.promise
        expect((await RuntimeRuns.get(parent.id, first.runID)).state).toBe("completed")
        expect(await RuntimeRuns.prompt(request(1))).toEqual(first)
        const second = await RuntimeRuns.prompt(request(2))
        const pending = await wait(
          () => PermissionNext.list(),
          (items) => items.some((p) => p.sessionID === parent.id),
        )
        expect((await RuntimeRuns.get(parent.id, second.runID)).state).toBe("completed")
        expect(await RuntimeRuns.prompt(request(2))).toEqual(second)
        await RuntimeDecisions.decide({
          kind: "permission",
          sessionID: parent.id,
          requestID: pending[0]!.id,
          reply: "once",
        })
        release.resolve()
        for (const run of [first, second]) {
          const receipt = await wait(
            () => RuntimeRuns.get(parent.id, run.runID),
            (value) => value.review?.completed === true || !!value.reviewError,
          )
          expect(receipt.reviewError).toBeUndefined()
          expect(receipt.review).toMatchObject({ completed: true, modelID: "test", variant: "high" })
        }
        const children = await Session.children(parent.id)
        expect(children).toHaveLength(2)
        for (const child of children) {
          expect(await Session.children(child.id)).toHaveLength(0)
          expect(
            (await Session.messages({ sessionID: child.id })).some((r) =>
              r.parts.some((p) => p.type === "text" && p.text === "Reviewed the supplied conversation evidence."),
            ),
          ).toBe(true)
        }
        expect(reviewed).toHaveLength(2)
        expect(reviewed[0]).toContain("Question 1")
        expect(reviewed[0]).toContain("The main answer is 42")
        expect(reviewed[0]).not.toContain("Question 2")
        expect(reviewed[1]).toContain("Question 2")
      },
    })
  } finally {
    release.resolve()
    server.stop(true)
  }
}, 35_000)
