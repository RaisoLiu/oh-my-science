import path from "node:path"
import z from "zod"
import { Global } from "../global"
import { Identifier } from "../id/id"
import { Instance } from "../project/instance"
import { ProcessIdentity } from "../process/process-identity"
import { Session } from "../session"
import { MessageV2 } from "../session/message-v2"
import { SessionPrompt } from "../session/prompt"
import { PromptInput } from "../session/prompt-input"
import { Storage } from "../storage/storage"
import { FileLease } from "../util/file-lease"
import { Log } from "../util/log"
import { RuntimeEvents } from "./events"

import { runAutomaticReview } from "./lite-auto-review"
import { LiteRoles } from "@/config/lite-roles"
import { Agent } from "@/agent/agent"
import { Provider } from "@/provider/provider"
import { PermissionNext } from "@/permission/next"

export namespace RuntimeRuns {
  const log = Log.create({ service: "runtime-runs" })
  const executions = Instance.state(() => new Map<string, { sessionID: string; controller: AbortSignal }>())

  export const Input = PromptInput.pick({
    sessionID: true,
    messageID: true,
    model: true,
    variant: true,
    tier: true,
    context: true,
    delegation: true,
    delegationSettings: true,
  })
    .extend({
      lite: z.boolean().optional(),
      requestID: z.string().trim().min(1).max(200).optional(),
      messageID: z
        .string()
        .regex(/^msg_[0-9a-fA-F]{12}[A-Za-z0-9]{14}$/)
        .optional(),
      message: z.string().trim().min(1).max(1_000_000).optional(),
      parts: PromptInput.shape.parts.min(1).optional(),
      effort: z.enum(["normal", "ultra"]),
    })
    .strict()
    .refine((value) => (value.message !== undefined) !== (value.parts !== undefined), {
      message: "Supply exactly one of message or parts",
    })

  export type Input = z.infer<typeof Input>

  export const RunID = z.string().regex(/^run_[A-Za-z0-9_-]+$/)

  export const Run = z
    .object({
      runID: RunID,
      sessionID: Identifier.schema("session"),
      requestID: z.string().optional(),
      messageID: Identifier.schema("message"),
      state: z.enum(["accepted", "running", "completed", "failed", "cancelled", "interrupted"]),
      acceptedAt: z.number().int().nonnegative(),
      updatedAt: z.number().int().nonnegative(),
      completedAt: z.number().int().nonnegative().optional(),
      resultMessageID: Identifier.schema("message").optional(),
      review: z
        .object({
          sessionID: Identifier.schema("session"),
          modelID: z.string(),
          variant: z.string().optional(),
          completed: z.boolean(),
        })
        .optional(),
      reviewError: z.string().optional(),
      error: z.object({ code: z.string(), message: z.string() }).optional(),
    })
    .meta({ ref: "RuntimeRun" })
  export type Run = z.infer<typeof Run>

  const Record = z.object({
    run: Run,
    fingerprint: z.string(),
    profileSystem: z.string().optional(),
    joinedMessageID: Identifier.schema("message").optional(),
    // While the lead prepares its first message, retain follow-up receipt IDs in arrival order.
    preparingJoins: z.array(RunID).optional(),
    input: Input,
    agent: z.string(),
    owner: z.object({ pid: z.number().int().positive(), identity: z.string() }),
  })
  type Record = z.infer<typeof Record>

  export class ConflictError extends Error {
    constructor() {
      super("This request ID is already bound to a different prompt or configuration")
      this.name = "RuntimeRequestConflictError"
    }
  }

  function digest(value: string) {
    return new Bun.CryptoHasher("sha256").update(value).digest("hex")
  }

  function ordered(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(ordered)
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter((entry) => entry[1] !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, ordered(entry)]),
      )
    return value
  }

  function prefix(sessionID: string) {
    return ["runtime_run", Instance.project.id, digest(sessionID)]
  }

  function key(sessionID: string, runID: string) {
    return [...prefix(sessionID), RunID.parse(runID)]
  }

  function admissionLease(sessionID: string) {
    return FileLease.acquire(
      path.join(Global.Path.data, "runtime-admission", digest(Instance.project.id + "\0" + sessionID)),
    )
  }

  async function read(sessionID: string, runID: string) {
    return Record.parse(await Storage.read(key(sessionID, runID)))
  }

  function find(sessionID: string, runID: string) {
    return read(sessionID, runID).catch((error) => {
      if (Storage.NotFoundError.isInstance(error)) return
      throw error
    })
  }

  function finished(run: Run) {
    return run.state !== "accepted" && run.state !== "running"
  }

  async function update(sessionID: string, runID: string, change: Partial<Run>) {
    const record = await Storage.update<Record>(key(sessionID, runID), (stored) => {
      const current = Record.parse(stored)
      if (finished(current.run)) return
      stored.run = Run.parse({ ...current.run, ...change, updatedAt: Date.now() })
    })
    return Record.parse(record).run
  }

  async function reconcile(record: Record): Promise<Run> {
    if (finished(record.run)) {
      if (
        !record.run.review ||
        record.run.review.completed ||
        record.run.reviewError ||
        (await ProcessIdentity.owns(record.owner.pid, record.owner.identity))
      )
        return record.run
      const updated = await Storage.update<Record>(key(record.run.sessionID, record.run.runID), (current) => {
        if (current.run.review && !current.run.review.completed && !current.run.reviewError)
          current.run.reviewError = "Automatic review was interrupted when the server stopped."
      })
      return updated.run
    }
    const replay = await RuntimeEvents.replay(record.run.sessionID)
    const terminal = replay.events.findLast(
      (event) =>
        event.runID === record.run.runID &&
        ["runtime.completed", "runtime.failed", "runtime.cancelled"].includes(event.type),
    )
    if (terminal) {
      const interrupted = terminal.type === "runtime.failed" && terminal.properties.recovered === true
      return update(record.run.sessionID, record.run.runID, {
        state:
          terminal.type === "runtime.completed"
            ? "completed"
            : terminal.type === "runtime.cancelled"
              ? "cancelled"
              : interrupted
                ? "interrupted"
                : "failed",
        completedAt: terminal.time,
        ...(typeof terminal.properties.messageID === "string"
          ? { resultMessageID: terminal.properties.messageID }
          : {}),
        ...(terminal.type === "runtime.failed"
          ? {
              error: {
                code: interrupted ? "runtime_stopped" : "run_failed",
                message: String(terminal.properties.message ?? "The research run failed"),
              },
            }
          : {}),
      })
    }
    if (await ProcessIdentity.owns(record.owner.pid, record.owner.identity)) return record.run
    return update(record.run.sessionID, record.run.runID, {
      state: "interrupted",
      completedAt: Date.now(),
      error: {
        code: "runtime_stopped",
        message: "The owning runtime stopped. Inspect outputs before explicitly submitting new work.",
      },
    })
  }

  export async function get(sessionID: string, runID: string) {
    await Session.get(sessionID)
    return reconcile(await read(sessionID, runID))
  }

  export async function list(sessionID: string) {
    await Session.get(sessionID)
    const records = await Storage.list(prefix(sessionID))
    const runs = await Promise.all(
      records.map(async (item) => {
        const record = Record.parse(await Storage.read(item))
        // Joined requests retain a snapshot of the run. Only its original receipt owns later review results.
        if (record.run.runID === item.at(-1)) return reconcile(record)
      }),
    )
    return runs
      .filter((run) => run !== undefined)
      .sort((a, b) => a.acceptedAt - b.acceptedAt || a.runID.localeCompare(b.runID))
  }

  async function append(input: Input, agent: string, profileSystem?: string) {
    const existing = input.messageID
      ? await MessageV2.get({ sessionID: input.sessionID, messageID: input.messageID }).catch((error) => {
          if (Storage.NotFoundError.isInstance(error)) return
          throw error
        })
      : undefined
    const { requestID: _, message, effort: _effort, ...rest } = input
    return (
      existing ??
      (await SessionPrompt.prompt({
        ...rest,
        agent,
        noReply: true,
        system: profileSystem,
        parts: input.parts ?? [{ type: "text", text: message! }],
      }))
    )
  }

  async function flushPreparingJoins(run: Run) {
    while (true) {
      let batch: string[] = []
      {
        await using lease = await admissionLease(run.sessionID)
        await Storage.update<Record>(key(run.sessionID, run.runID), (record) => {
          batch = record.preparingJoins ?? []
          if (batch.length) record.preparingJoins = []
          else delete record.preparingJoins
        })
      }
      if (!batch.length) return
      for (const id of batch) {
        // Admission writes the queue position before the receipt; a missing receipt was never acknowledged.
        const queued = await find(run.sessionID, id)
        if (queued) await append(queued.input, queued.agent, queued.profileSystem)
      }
    }
  }

  /** Admission and exact retry reconciliation are serialized across local
   * server processes. The receipt is durable before any model work starts.
   * A crash in the admission/execution gap is interrupted, never auto-retried. */
  export async function admit(value: Input, agent = "research") {
    const input = Input.parse(value)
    const session = await Session.get(input.sessionID)
    const identity = input.requestID ?? input.messageID
    const fingerprint = digest(JSON.stringify(ordered({ ...input, requestID: undefined, agent })))
    const runID = identity ? "run_" + digest(input.sessionID + "\0" + identity) : Identifier.ascending("runtime")
    await using lease = await admissionLease(input.sessionID)
    const prior = await find(input.sessionID, runID)
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new ConflictError()
      const canonical = prior.run.runID === runID ? prior : await read(input.sessionID, prior.run.runID)
      return { run: await reconcile(canonical), replayed: true }
    }
    let profileSystem: string | undefined
    if (input.lite) {
      const main = (await LiteRoles.get()).roles.find((r) => r.id === "main")!
      const preferred = session.liteSettings?.model ?? main
      const same =
        !input.model || (input.model.providerID === preferred.providerID && input.model.modelID === preferred.modelID)
      const variant = input.variant ?? (same ? preferred.variant : undefined)
      const selection = await LiteRoles.validateModel({ ...preferred, id: main.id, ...input.model, variant })
      input.model ??= selection
      if (!input.model && session.liteSettings)
        input.model = (await Agent.get(agent)).model ?? (await Provider.defaultModel())
      input.variant = variant
      if (main.skills.length)
        profileSystem = await LiteRoles.instructions(
          main,
          PermissionNext.merge((await Agent.get(agent)).permission, session.permission ?? []),
        )
      if (session.liteSettings?.sshHostID) {
        const compute =
          "This conversation has a selected SSH compute host. For remote computation, use compute_job and omit its target to use that host. The ordinary shell runs locally."
        profileSystem = profileSystem ? profileSystem + "\n\n" + compute : compute
      }
    }
    const active = await RuntimeEvents.activeRun(input.sessionID)
    const busy = (() => {
      try {
        SessionPrompt.assertNotBusy(input.sessionID)
        return false
      } catch (error) {
        if (error instanceof Session.BusyError) return true
        throw error
      }
    })()
    if (active || busy) {
      // A message sent while a run is live joins that run: the loop reads the
      // newest user message on its next step and answers both, so the reply
      // stays one run and Enter never has to mean Stop. Idempotent on the
      // message id a retry reuses.
      const current = active ? await find(input.sessionID, active) : undefined
      if (!current || finished(current.run)) throw new RuntimeEvents.ActiveRunError(input.sessionID)
      if (!(await RuntimeEvents.acceptsContinuation(input.sessionID, current.run.runID)))
        throw new RuntimeEvents.ActiveRunError(input.sessionID)
      const preparing = current.preparingJoins
      if (preparing) {
        await Storage.update<Record>(key(input.sessionID, current.run.runID), (record) => {
          if (!preparing.includes(runID)) record.preparingJoins = [...preparing, runID]
        })
      } else {
        const joined = await append(input, agent, profileSystem)
        await Storage.update<Record>(key(input.sessionID, current.run.runID), (record) => {
          if (!record.joinedMessageID || record.joinedMessageID < joined.info.id)
            record.joinedMessageID = joined.info.id
        })
      }
      // The follow-up's own receipt points at the run it joined, so an exact
      // retry after that run has ended replays the run instead of starting a
      // fresh one for a message that is already in the transcript.
      await Storage.write(key(input.sessionID, runID), {
        run: current.run,
        input,
        fingerprint,
        agent,
        profileSystem,
        owner: current.owner,
      } satisfies Record)
      return { run: current.run, replayed: true }
    }
    if (input.messageID) {
      // A cancelled admission may never have persisted a user message. Its
      // receipt still reserves that message ID; a new request cannot rebind it.
      for (const item of await Storage.list(prefix(input.sessionID))) {
        const record = Record.parse(await Storage.read(item))
        if (record.run.messageID === input.messageID) throw new ConflictError()
      }
      const existing = await MessageV2.get({ sessionID: input.sessionID, messageID: input.messageID }).catch(
        (error) => {
          if (Storage.NotFoundError.isInstance(error)) return
          throw error
        },
      )
      if (existing) throw new ConflictError()
    }
    const owner = await ProcessIdentity.capture(process.pid)
    if (!owner) throw new Error("Could not capture runtime process identity")
    const now = Date.now()
    const run = Run.parse({
      runID,
      sessionID: input.sessionID,
      requestID: input.requestID,
      messageID: input.messageID ?? Identifier.ascending("message"),
      state: "accepted",
      acceptedAt: now,
      updatedAt: now,
    })
    await Storage.write(key(input.sessionID, runID), {
      run,
      input,
      fingerprint,
      agent,
      profileSystem,
      owner: { pid: process.pid, identity: owner },
      preparingJoins: [],
    } satisfies Record)
    await RuntimeEvents.begin({
      sessionID: input.sessionID,
      runID,
      acceptedAt: now,
      effort: input.effort,
    }).catch(async (error) => {
      await update(input.sessionID, runID, {
        state: "failed",
        completedAt: Date.now(),
        error: { code: "admission_failed", message: error instanceof Error ? error.message : String(error) },
      })
      throw error
    })
    return { run, replayed: false }
  }

  async function execute(run: Run) {
    const local = executions()
    function startLoop(action: () => Promise<MessageV2.WithParts>) {
      const promise = SessionPrompt.withCancellation(run.sessionID, action, undefined, () => flushPreparingJoins(run))
      const controller = SessionPrompt.activeController(run.sessionID)
      if (controller) local.set(run.runID, { sessionID: run.sessionID, controller })
      // Attach before releasing the admission lease; cancellation may reject immediately.
      void promise.catch(() => undefined)
      return promise
    }
    try {
      // Admission and cancellation use the same lease. Install the controlled
      // prompt before releasing it, closing the gap before async preflight.
      const started = await (async () => {
        await using lease = await admissionLease(run.sessionID)
        const record = await read(run.sessionID, run.runID)
        if (finished(await reconcile(record))) return
        await update(run.sessionID, run.runID, { state: "running" })
        const { requestID: _, message, ...input } = record.input
        const promise = startLoop(() =>
          SessionPrompt.prompt({
            ...input,
            messageID: run.messageID,
            agent: record.agent,
            system: record.profileSystem,
            parts: input.parts ?? [{ type: "text", text: message! }],
          }),
        )
        return { promise, input, agent: record.agent }
      })()
      if (!started) return
      let pending = started.promise
      let result: MessageV2.WithParts
      let event: RuntimeEvents.Event
      while (true) {
        result = await pending
        await using lease = await admissionLease(run.sessionID)
        const { joinedMessageID } = await read(run.sessionID, run.runID)
        // A follow-up can arrive after the loop has selected its final reply.
        // Closing under the admission lease places every join on one side of that boundary.
        if (
          joinedMessageID &&
          result.info.role === "assistant" &&
          !result.info.error &&
          joinedMessageID > result.info.parentID &&
          (await RuntimeEvents.acceptsContinuation(run.sessionID, run.runID))
        ) {
          await Storage.update<Record>(key(run.sessionID, run.runID), (record) => {
            record.preparingJoins = []
          })
          pending = startLoop(() => SessionPrompt.loop(run.sessionID))
          continue
        }
        event =
          result.info.role === "assistant" && result.info.error
            ? await RuntimeEvents.fail({
                sessionID: run.sessionID,
                runID: run.runID,
                messageID: result.info.id,
                error: result.info.error,
              })
            : await RuntimeEvents.finish({
                sessionID: run.sessionID,
                runID: run.runID,
                messageID: result.info.id,
              })
        break
      }
      await update(run.sessionID, run.runID, {
        state:
          event.type === "runtime.completed"
            ? "completed"
            : event.type === "runtime.cancelled"
              ? "cancelled"
              : "failed",
        completedAt: event.time,
        resultMessageID: result.info.id,
        ...(event.type === "runtime.failed"
          ? { error: { code: "run_failed", message: String(event.properties.message ?? "The research run failed") } }
          : {}),
      })
      if (
        event.type === "runtime.completed" &&
        started.input.lite &&
        !started.input.parts?.some((part) => part.type === "subtask") &&
        result.info.role === "assistant" &&
        result.info.finish === "stop"
      ) {
        const { info } = result
        await runAutomaticReview({
          run,
          assistant: info,
          agent: started.agent,
          record: async (review) => {
            await Storage.update<Record>(key(run.sessionID, run.runID), (record) => {
              record.run.review = review
            })
            await RuntimeEvents.reviewUpdated({ sessionID: run.sessionID, runID: run.runID })
          },
        })
          .catch(async (cause: unknown) => {
            const error = "Automatic review: " + (cause instanceof Error ? cause.message : String(cause))
            await Storage.update<Record>(key(run.sessionID, run.runID), (record) => {
              record.run.reviewError = error
            })
            await RuntimeEvents.reviewUpdated({ ...run, error })
          })
          .catch((error) => log.error("failed to record automatic review", { runID: run.runID, error }))
      }
    } catch (error) {
      if (error instanceof RuntimeEvents.ActiveRunError) {
        await reconcile(await read(run.sessionID, run.runID))
        return
      }
      const event = await RuntimeEvents.fail({ sessionID: run.sessionID, runID: run.runID, error })
      await update(run.sessionID, run.runID, {
        state: event.type === "runtime.cancelled" ? "cancelled" : "failed",
        completedAt: event.time,
        error: {
          code: event.type === "runtime.cancelled" ? "cancelled" : "run_failed",
          message: error instanceof Error ? error.message : String(error),
        },
      })
    } finally {
      local.delete(run.runID)
    }
  }

  export async function prompt(input: Input, agent = "research") {
    const result = await admit(input, agent)
    if (!result.replayed)
      void execute(result.run).catch((error) =>
        log.error("failed to settle runtime run", { runID: result.run.runID, error }),
      )
    return { runID: result.run.runID, acceptedAt: result.run.acceptedAt }
  }

  export async function cancel(sessionID: string, runID: string) {
    await using lease = await admissionLease(sessionID)
    const local = executions().get(runID)
    const controller = local?.sessionID === sessionID ? local.controller : undefined
    try {
      const run = await get(sessionID, runID)
      if (finished(run)) return run
      const result = await RuntimeEvents.requestCancel({ sessionID, runID, source: "user" })
      if (result.status === "requested") {
        if (controller) SessionPrompt.cancel(sessionID, controller)
        else await RuntimeEvents.cancel({ sessionID, runID, source: "user" })
      }
      return await get(sessionID, runID)
    } finally {
      // Journal read/write failures must not let requested local work continue.
      // This signal belongs to this exact run, never to a replacement or a
      // legacy prompt that happens to share its session.
      if (controller) SessionPrompt.cancel(sessionID, controller)
    }
  }
}
