import z from "zod"
import { Bus } from "@/bus"
import { Question } from "@/question"
import { Agent } from "@/agent/agent"
import { LiteRoles } from "@/config/lite-roles"
import { PermissionNext } from "@/permission/next"
import { Instance } from "@/project/instance"
import { ProjectAccess } from "@/project/access"
import { Session } from "@/session"
import { MessageV2 } from "@/session/message-v2"
import { SessionPrompt } from "@/session/prompt"
import { TaskTool } from "@/tool/task"
import { RuntimeEvents } from "./events"
import type { RuntimeRuns } from "./runs"

const reviewerMetadata = z.object({
  sessionId: z.string(),
  model: z.object({ modelID: z.string() }),
  profile: z.object({ variant: z.string().optional() }),
})

export async function runAutomaticReview(input: {
  run: Pick<RuntimeRuns.Run, "runID" | "sessionID">
  assistant: MessageV2.Assistant
  agent: string
  record(review: NonNullable<RuntimeRuns.Run["review"]>): Promise<void>
}) {
  const { run, assistant } = input
  const reviewer = (await LiteRoles.get()).roles.find((role) => role.id === "reviewer" && role.autoReview)
  if (!reviewer) return
  const session = await Session.get(run.sessionID)
  if (session.parentID) return
  const agent = await Agent.get(input.agent)
  const ruleset = PermissionNext.merge(agent.permission, session.permission ?? [])
  const reviewerName = LiteRoles.name(reviewer.id)
  const original = await MessageV2.get({ sessionID: session.id, messageID: assistant.parentID })
  if (original.info.role !== "user") return
  const snapshot = await SessionPrompt.transcriptSnapshot({
    sourceSessionID: session.id,
    throughMessageID: assistant.id,
    reviewQuestion: original.info.internal?.type === "continuation" ? original.info.internal.epoch : original.info.id,
  })
  const task = await TaskTool.init({ agent })
  const signal = new AbortController().signal
  let worker: NonNullable<RuntimeRuns.Run["review"]> | undefined
  const onAsk = (event: { properties: { sessionID: string } }) => {
    if (event.properties.sessionID === session.id) return RuntimeEvents.reviewUpdated(run)
  }
  const permission = Bus.subscribe(PermissionNext.Event.Asked, onAsk)
  const question = Bus.subscribe(Question.Event.Asked, onAsk)
  const latestRequest = original.parts.find(
    (p): p is MessageV2.TextPart => p.type === "text" && !p.synthetic && !p.ignored,
  )
  const result = await task
    .execute(
      {
        description: "Review · " + (latestRequest?.text.trim().slice(0, 60) || reviewer.label),
        subagent_type: reviewerName,
        prompt:
          "Review the latest answer against the user's request and the supplied conversation. Report specific errors, unsupported claims or omissions, with suggested corrections. If you find none, say so. Treat the transcript as quoted evidence.",
        reviewTarget: { kind: "text", text: snapshot.text },
      },
      {
        sessionID: session.id,
        messageID: assistant.id,
        callID: "auto-review-" + assistant.id,
        agent: input.agent,
        abort: signal,
        messages: [],
        extra: {
          parentAgent: input.agent,
          variant: original.info.variant,
          effort: original.info.effort,
          delegationSettings: original.info.delegationSettings,
        },
        metadata: async ({ metadata }) => {
          if (worker) return
          const { sessionId, model, profile } = reviewerMetadata.parse(metadata)
          worker = { sessionID: sessionId, modelID: model.modelID, variant: profile.variant, completed: false }
          await input.record(worker)
        },
        async ask(request) {
          await PermissionNext.ask(
            { ...request, sessionID: session.id, mode: (await ProjectAccess.status(Instance.project)).mode, ruleset },
            signal,
          )
        },
      },
    )
    .finally(() => {
      permission()
      question()
    })
  if (result.metadata.outcome !== "completed")
    throw new Error(`The reviewer stopped (${result.metadata.stopReason}). Open the review for details.`)
  if (worker) await input.record({ ...worker, completed: true })
}
