import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import z from "zod"
import { Global } from "../global"
import { Instance } from "../project/instance"
import { Storage } from "../storage/storage"
import { FileLease } from "../util/file-lease"
import { Session } from "."
import { SessionFilesystem } from "./filesystem"
import { ForeignConvert } from "./foreign/convert"
import type { ForeignTurn } from "./foreign/types"

export namespace ScienceImport {
  export const uploadLimit = 64 * 1024 * 1024
  const extractedLimit = 128 * 1024 * 1024
  const entryLimit = 2000
  export class InputError extends Error {}
  export const Result = z.object({
    sessionID: z.string(),
    title: z.string(),
    turns: z.number(),
    files: z.number(),
    unconverted: z.number(),
    transcript: z.boolean(),
    reused: z.boolean(),
  })
  type Receipt = Omit<z.infer<typeof Result>, "reused">

  function object(value: unknown): Record<string, unknown> | undefined {
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>
  }

  // Anthropic documents a JSON export but no stable schema. Only visible
  // user/assistant text becomes turns. The byte-for-byte original stays in scratch.
  function readTranscript(bytes: Uint8Array) {
    let data: unknown
    try {
      data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    } catch {
      throw new InputError("The conversation file must contain valid UTF-8 JSON.")
    }
    const top = object(data)
    const conversation = object(top?.session) ?? object(top?.conversation) ?? top
    const rows = Array.isArray(data) ? data : (conversation?.messages ?? conversation?.chat_messages)
    const title = conversation?.title ?? conversation?.name
    const turns: ForeignTurn[] = []
    let unconverted = 0
    let characters = 0
    if (Array.isArray(rows)) {
      for (const [index, row] of rows.entries()) {
        const record = object(row)
        const message = object(record?.message) ?? record
        const role = message?.role ?? message?.sender ?? record?.type
        const content = message?.content ?? message?.text
        let text = ""
        let partial = false
        if (typeof content === "string") text = content
        else if (Array.isArray(content)) {
          const visible = content.filter(
            (block) => object(block)?.type === "text" && typeof object(block)?.text === "string",
          )
          text = visible.map((block) => block.text).join("\n")
          if (!text && typeof message?.text === "string") text = message.text
          partial = visible.length < content.length
        }
        if (
          !text.trim() ||
          !["assistant", "human", "user"].some((value) => value === role) ||
          turns.length >= entryLimit ||
          characters + text.length > 2 * 1024 * 1024
        ) {
          unconverted++
          continue
        }
        if (partial) unconverted++
        characters += text.length
        const rawTime = message?.created_at ?? message?.timestamp ?? record?.timestamp
        const timestamp = typeof rawTime === "string" ? Date.parse(rawTime) : NaN
        turns.push({
          sourceID: String(index),
          role: role === "assistant" ? "assistant" : "user",
          time: Number.isFinite(timestamp) ? timestamp : Date.now(),
          parts: [{ type: "text", text }],
        })
      }
    }
    return { title: typeof title === "string" ? title.trim().slice(0, 128) : "", turns, unconverted }
  }

  function portable(name: string, single = false) {
    const segments = name.split("/")
    if (
      !name ||
      name.length > 4096 ||
      /[\\:\x00-\x1f\x7f]/u.test(name) ||
      (single && segments.length !== 1) ||
      segments.some(
        (s) =>
          !s ||
          s === "." ||
          s === ".." ||
          Buffer.byteLength(s) > 255 ||
          /[. ]$/u.test(s) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(s),
      )
    )
      throw new InputError("A filename contains a path that cannot be copied safely.")
    return name
  }

  async function unpack(zip: File, add: (name: string, data: Uint8Array) => void) {
    const { ZipReader, BlobReader } = await import("@zip.js/zip.js")
    const reader = new ZipReader(new BlobReader(zip), { useWebWorkers: false, filenameValidation: "strict" })
    let total = 0
    let count = 0
    try {
      for await (const entry of reader.getEntriesGenerator()) {
        if (++count > entryLimit) throw new InputError("The ZIP contains more than 2,000 entries.")
        const name = portable(entry.directory ? entry.filename.replace(/\/$/u, "") : entry.filename)
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000
        if (entry.encrypted || (mode !== 0 && mode !== 0o100000 && mode !== 0o040000))
          throw new InputError("The ZIP contains an encrypted file, link, or special file.")
        if (entry.directory) continue
        if (entry.uncompressedSize > extractedLimit - total) throw new InputError("The extracted ZIP exceeds 128 MiB.")
        const chunks: Uint8Array[] = []
        await entry.getData(
          new WritableStream<Uint8Array>({
            write(chunk) {
              total += chunk.byteLength
              if (total > extractedLimit) throw new InputError("The extracted ZIP exceeds 128 MiB.")
              chunks.push(chunk)
            },
          }),
          { checkSignature: true, useWebWorkers: false, signal: AbortSignal.timeout(30_000) },
        )
        add("artifacts/" + name, Buffer.concat(chunks))
      }
    } catch (error) {
      if (error instanceof InputError) throw error
      throw new InputError("Could not read the ZIP. Check its filenames, integrity, and compression format.")
    } finally {
      await reader.close()
    }
  }

  export async function run(input: { transcript?: File; archive?: File; files: File[] }) {
    const selected = [input.transcript, input.archive, ...input.files].filter((item): item is File => !!item)
    if (!selected.length) throw new InputError("Choose a conversation, research file, or artifact ZIP.")
    if (selected.length > entryLimit || selected.reduce((size, file) => size + file.size, 0) > uploadLimit)
      throw new InputError("Each import can contain up to 64 MiB and 2,000 files.")
    const copied = new Map<string, Uint8Array>()
    const paths = new Set<string>()
    const add = (name: string, data: Uint8Array) => {
      const key = name.normalize("NFC").toLowerCase()
      if (paths.has(key)) throw new InputError("Duplicate filename: " + name)
      paths.add(key)
      copied.set(name, data)
    }
    const transcriptName = input.transcript && "transcript/" + portable(input.transcript.name, true)
    let history: ReturnType<typeof readTranscript> | undefined
    if (input.transcript && transcriptName) {
      const bytes = new Uint8Array(await input.transcript.arrayBuffer())
      history = readTranscript(bytes)
      add(transcriptName, bytes)
    }
    if (input.archive) await unpack(input.archive, add)
    for (const file of input.files) add("files/" + portable(file.name, true), new Uint8Array(await file.arrayBuffer()))
    if (!copied.size) throw new InputError("The ZIP has no files to copy.")
    // Reject file/parent collisions before creating the destination session.
    for (const name of paths) {
      const segments = name.split("/")
      while (segments.pop() !== undefined && segments.length)
        if (paths.has(segments.join("/"))) throw new InputError("A file and folder share the same path.")
    }
    const hash = createHash("sha256")
    for (const [name, bytes] of [...copied].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      hash.update(JSON.stringify([name, createHash("sha256").update(bytes).digest("hex")]))
    const digest = hash.digest("hex")
    const key = ["science_import", Instance.project.id, digest]
    await using lease = await FileLease.acquire(
      path.join(Global.Path.data, "science-import", Instance.project.id, digest),
      120_000,
    )
    return await lease.during(async () => {
      try {
        const previous = await Storage.read<Receipt>(key)
        await Session.get(previous.sessionID)
        return { ...previous, reused: true }
      } catch (error) {
        if (!Storage.NotFoundError.isInstance(error)) throw error
      }
      const title = history?.title || selected[0].name.replace(/\.[^.]+$/u, "").slice(0, 128) || "Claude Science import"
      const session = await Session.create({ title, workspace: "isolated", workingRoot: "scratch" })
      try {
        const root = (await SessionFilesystem.snapshot(session.id)).workspace.scratchRoot
        const folder = await fs.mkdtemp(path.join(root, ".science-copy-"))
        for (const [relative, bytes] of copied) {
          const dest = path.join(folder, relative)
          await fs.mkdir(path.dirname(dest), { recursive: true })
          await fs.writeFile(dest, bytes, { flag: "wx", mode: 0o600 })
        }
        await fs.rename(folder, path.join(root, "claude-science"))
        const turns = history?.turns ?? []
        const files = copied.size - (input.transcript ? 1 : 0)
        const note = [
          "Claude Science import record",
          transcriptName ? "Original conversation JSON: claude-science/" + transcriptName : "",
          !turns.length && history
            ? "No conversation text was recognized. You can continue from the original file."
            : "",
          history?.unconverted ? "The original JSON contains additional records or content." : "",
          files
            ? `Copied files: ${files}. Open Files → Conversation artifacts → claude-science. Look in artifacts/ for files from the ZIP and files/ for individual uploads.`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
        await ForeignConvert.write({
          sessionID: session.id,
          agent: "research",
          root,
          cwd: root,
          conversation: {
            info: { source: "claude-science" },
            entries: [
              ...turns,
              {
                sourceID: "copy",
                role: "user",
                time: Date.now(),
                parts: [{ type: "text", text: note, notice: "Claude Science import record" }],
              },
            ],
          },
        })
        const receipt: Receipt = {
          sessionID: session.id,
          title,
          turns: turns.length,
          files,
          unconverted: history?.unconverted ?? 0,
          transcript: !!input.transcript,
        }
        await Storage.write(key, receipt)
        return { ...receipt, reused: false }
      } catch (error) {
        await Session.remove(session.id)
        throw error
      }
    })
  }
}
