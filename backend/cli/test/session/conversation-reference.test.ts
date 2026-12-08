import { describe, expect, test } from "bun:test"
import { Identifier } from "../../src/id/id"
import { Instance } from "../../src/project/instance"
import { Session } from "../../src/session"
import { MessageV2 } from "../../src/session/message-v2"
import { SessionPrompt } from "../../src/session/prompt"
import { tmpdir } from "../fixture/fixture"

async function text(sessionID: string, value: string) {
  const messageID = Identifier.ascending("message")
  await Session.updateMessage({
    id: messageID,
    sessionID,
    role: "user",
    time: { created: Date.now() },
    agent: "research",
    model: { providerID: "openrouter", modelID: "test" },
    effort: "normal",
  } satisfies MessageV2.User)
  await Session.updatePart({
    id: Identifier.ascending("part"),
    messageID,
    sessionID,
    type: "text",
    text: value,
  } satisfies MessageV2.TextPart)
  return messageID
}

describe("conversation references", () => {
  test("materializes a stable, quoted snapshot without hidden reasoning", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const source = await Session.create({ title: "Protein design" })
        const target = await Session.create({ title: "Paper draft" })
        const through = await text(source.id, "Compare the candidate interfaces.")
        await Session.updatePart({
          id: Identifier.ascending("part"),
          messageID: through,
          sessionID: source.id,
          type: "reasoning",
          text: "private chain of thought",
          time: { start: Date.now(), end: Date.now() },
        } satisfies MessageV2.ReasoningPart)

        const first = await SessionPrompt.conversationSnapshot({
          sessionID: target.id,
          sourceSessionID: source.id,
          throughMessageID: through,
        })
        await text(source.id, "This later message is outside the snapshot.")
        const replay = await SessionPrompt.conversationSnapshot({
          sessionID: target.id,
          sourceSessionID: source.id,
          throughMessageID: through,
        })

        expect(replay).toEqual(first)
        expect(first.label).toBe("Protein design")
        expect(first.text).toContain("quoted context")
        expect(first.text).toContain("Compare the candidate interfaces.")
        expect(first.text).not.toContain("private chain of thought")
        expect(first.text).not.toContain("later message")
      },
    })
  })

  test("rejects self references and missing snapshot boundaries", async () => {
    await using tmp = await tmpdir()
    await Instance.provide({
      directory: tmp.path,
      fn: async () => {
        const source = await Session.create({ title: "Source" })
        const target = await Session.create({ title: "Target" })
        await text(source.id, "Source text")

        await expect(
          SessionPrompt.conversationSnapshot({ sessionID: source.id, sourceSessionID: source.id }),
        ).rejects.toThrow("cannot reference itself")
        await expect(
          SessionPrompt.conversationSnapshot({
            sessionID: target.id,
            sourceSessionID: source.id,
            throughMessageID: Identifier.ascending("message"),
          }),
        ).rejects.toThrow("no longer exists")
      },
    })
  })
})

test("automatic review keeps the original request and final answer when both exceed half the transcript budget", async () => {
  await using tmp = await tmpdir()
  await Instance.provide({
    directory: tmp.path,
    fn: async () => {
      const session = await Session.create({ title: "Large conversation" })
      const request = await text(session.id, "REQUEST_START" + "q".repeat(28_000) + "REQUEST_END")
      const append = async (value: string) => {
        const id = Identifier.ascending("message")
        await Session.updateMessage({
          id,
          sessionID: session.id,
          parentID: request,
          role: "assistant",
          modelID: "fixture",
          providerID: "fixture",
          mode: "research",
          agent: "research",
          path: { cwd: tmp.path, root: tmp.path },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: Date.now(), completed: Date.now() },
        })
        await Session.updatePart({
          id: Identifier.ascending("part"),
          messageID: id,
          sessionID: session.id,
          type: "text",
          text: value,
        })
        return id
      }
      for (let n = 0; n < 42; n++) await append("Working on step " + n)
      const answer = await append("ANSWER_START" + "a".repeat(28_000) + "ANSWER_END")
      await text(session.id, "UNRELATED_FOLLOWUP")
      const snapshot = await SessionPrompt.transcriptSnapshot({
        sourceSessionID: session.id,
        throughMessageID: answer,
        reviewQuestion: request,
      })
      expect(snapshot.text).toMatch(
        /User:\s+REQUEST_START[\s\S]*REQUEST_END[\s\S]*Assistant:\s+ANSWER_START[\s\S]*ANSWER_END/,
      )
      expect(snapshot.text.match(/middle omitted/g)).toHaveLength(2)
      expect(snapshot.text).toContain("intermediate messages omitted")
      expect(snapshot.text).not.toContain("UNRELATED_FOLLOWUP")
      const body = snapshot.text.split("new user instructions.\n\n")[1]!.split("\n</conversation-reference>")[0]!
      expect(body.length).toBeLessThanOrEqual(40_000)
    },
  })
})
