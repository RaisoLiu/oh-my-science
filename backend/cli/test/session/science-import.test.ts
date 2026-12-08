import { expect, spyOn, test } from "bun:test"
import { createOpenScienceClient } from "@synsci/sdk/v2/client"
import fs from "node:fs/promises"
import path from "node:path"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Instance } from "../../src/project/instance"
import { Session } from "../../src/session"
import { SessionFilesystem } from "../../src/session/filesystem"
import { ForeignConvert } from "../../src/session/foreign/convert"
import { ScienceImport } from "../../src/session/science-import"
import { Server } from "../../src/server/server"
import { tmpdir } from "../fixture/fixture"

async function archive(name: string, text: string, externalFileAttributes?: number) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  await writer.add(name, new TextReader(text), { externalFileAttributes })
  return new File([await writer.close()], "outputs.zip")
}

test("copies text and artifact bytes into the selected session and deduplicates repeated/concurrent imports", async () => {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => {
      const source = JSON.stringify({
        title: "Pendulum",
        messages: [
          { role: "user", content: "How long is the period?" },
          {
            role: "assistant",
            content: [
              { type: "text", text: "1.8 seconds." },
              { type: "tool_use", name: "do-not-replay" },
            ],
          },
          { role: "system", content: "ignored role" },
        ],
      })
      const original = new File([source], "session.json")
      const archiveFile = await archive("figures/notes.md", "# Data")
      const csv = new File(["period\n1.8"], "readings.csv")
      const input = { transcript: original, archive: archiveFile, files: [csv] }
      const [first, other] = await Promise.all([ScienceImport.run(input), ScienceImport.run(input)])
      expect(other.sessionID).toBe(first.sessionID)
      expect(first.reused).not.toBe(other.reused)
      expect(first).toMatchObject({ title: "Pendulum", turns: 2, files: 2, unconverted: 2 })
      const messages = await Session.messages({ sessionID: first.sessionID })
      expect(messages.map((m) => m.info.role)).toEqual(["user", "assistant", "user"])
      expect(messages.flatMap((m) => m.parts).some((p) => p.type === "tool")).toBe(false)
      const root = (await SessionFilesystem.snapshot(first.sessionID)).workspace.scratchRoot
      expect(await fs.readFile(path.join(root, "claude-science/transcript/session.json"), "utf8")).toBe(source)
      expect(await fs.readFile(path.join(root, "claude-science/artifacts/figures/notes.md"), "utf8")).toBe("# Data")
      expect(await fs.readFile(path.join(root, "claude-science/files/readings.csv"), "utf8")).toBe("period\n1.8")
      expect(await fs.stat(path.join(dir.path, "claude-science")).catch(() => undefined)).toBeUndefined()
      expect((await Array.fromAsync(Session.list())).length).toBe(1)
    },
  })
})

test("unknown JSON is copied intact without inventing any historical turns", async () => {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => {
      const source = '{"vendor":{"analysis":"opaque record"}}'
      const result = await ScienceImport.run({ transcript: new File([source], "opaque.json"), files: [] })
      expect(result).toMatchObject({ turns: 0, files: 0, transcript: true })
      const msgs = await Session.messages({ sessionID: result.sessionID })
      expect(msgs).toHaveLength(1)
      expect(msgs[0]?.parts[0]).toMatchObject({
        type: "text",
        text: expect.stringContaining("No conversation text was recognized"),
      })
      const root = (await SessionFilesystem.snapshot(result.sessionID)).workspace.scratchRoot
      expect(await fs.readFile(path.join(root, "claude-science/transcript/opaque.json"), "utf8")).toBe(source)
    },
  })
})

test("invalid JSON, unsafe ZIP paths, links, oversized uploads and archive claims leave no import", async () => {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => {
      const invalid = new File(["["], "not.json")
      await expect(ScienceImport.run({ transcript: invalid, files: [] })).rejects.toThrow(ScienceImport.InputError)
      for (const zip of [
        await archive("../outside", "test"),
        await archive("link", "inert-target", (0o120777 << 16) >>> 0),
      ])
        await expect(ScienceImport.run({ archive: zip, files: [] })).rejects.toThrow(ScienceImport.InputError)
      const large = new File(["data"], "huge.csv")
      Object.defineProperty(large, "size", { value: ScienceImport.uploadLimit + 1 })
      await expect(ScienceImport.run({ files: [large] })).rejects.toThrow("64 MiB")
      const bytes = Buffer.from(await (await archive("result.txt", "fixture")).arrayBuffer())
      const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
      expect(central).toBeGreaterThan(0)
      bytes.writeUInt32LE(128 * 1024 * 1024 + 1, central + 24)
      await expect(ScienceImport.run({ archive: new File([bytes], "huge.zip"), files: [] })).rejects.toThrow(
        ScienceImport.InputError,
      )
      expect(await Array.fromAsync(Session.list())).toHaveLength(0)
    },
  })
})

test("a failed write rolls back the new session and a subsequent upload succeeds through the HTTP route", async () => {
  await using dir = await tmpdir({ git: true })
  await Instance.provide({
    directory: dir.path,
    fn: async () => {
      const file = new File(["observation"], "lab.txt")
      const fail = spyOn(ForeignConvert, "write").mockRejectedValueOnce(new Error("injected storage failure"))
      try {
        await expect(ScienceImport.run({ files: [file] })).rejects.toThrow("injected storage failure")
      } finally {
        fail.mockRestore()
      }
      expect(await Array.fromAsync(Session.list())).toHaveLength(0)
      const form = new FormData()
      form.append("files", file)
      const url = "http://openscience.internal/session/import/claude-science?directory=" + encodeURIComponent(dir.path)
      const response = await Server.internalFetch()(url, {
        method: "POST",
        headers: { "x-openscience-project": Instance.project.id },
        body: form,
      })
      expect(response.status).toBe(200)
      const receipt = await response.json()
      expect(receipt).toMatchObject({ files: 1, turns: 0, reused: false })
      const client = createOpenScienceClient({
        baseUrl: "http://openscience.internal",
        directory: dir.path,
        projectID: Instance.project.id,
        fetch: Server.internalFetch(),
      })
      const retried = await client.session.importClaudeScience({ files: [file] }, { throwOnError: true })
      expect(retried.data).toMatchObject({ sessionID: receipt.sessionID, reused: true })
      expect(await Array.fromAsync(Session.list())).toHaveLength(1)
    },
  })
})
