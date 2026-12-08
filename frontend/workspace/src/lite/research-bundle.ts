import { BlobReader, BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js"
import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"
import { json, type ProjectApi } from "./api"

const exportLimit = 256 * 1024 * 1024

async function readFile(response: Response, remaining: number, name: string) {
  if (!response.ok || !response.body) throw new Error(name + " could not be read (HTTP " + response.status + ")")
  const limit = () => new Error("The selected files exceed 256 MiB. Export them in smaller batches.")
  if (Number(response.headers.get("content-length")) > remaining) {
    await response.body.cancel()
    throw limit()
  }
  const hash = sha256.create()
  const parts: ArrayBuffer[] = []
  let size = 0
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > remaining) {
        await reader.cancel()
        throw limit()
      }
      hash.update(value)
      parts.push(value.slice().buffer)
    }
  } finally {
    reader.releaseLock()
  }
  return { blob: new Blob(parts), sha256: bytesToHex(hash.digest()), size }
}

export async function researchBundle(
  api: ProjectApi,
  paths: readonly string[],
  sessionID: string | undefined,
  signal: AbortSignal,
) {
  if (!paths.length) throw new Error("Choose research files to export.")
  // Keep every ZIP member portable and every checksum row unambiguous.
  const sorted = [...new Set(paths)].sort()
  for (const path of sorted) {
    if (/[\\:\x00-\x1f\x7f]/.test(path) || path.split("/").some((p) => !p || p === "." || p === ".."))
      throw new Error("Cannot export this filename: " + path)
  }
  const archive = new ZipWriter(new BlobWriter("application/zip"), { useWebWorkers: false, level: 0 })
  const rows: { path: string; sha256: string; size: number; lineage: unknown }[] = []
  let used = 0
  for (const path of sorted) {
    signal.throwIfAborted()
    const raw = await api.request("/file/raw", { signal }, { path, sessionID })
    const file = await readFile(raw, exportLimit - used, path)
    const lineage = await json<unknown>(await api.request("/file/lineage", { signal }, { path, sessionID }))
    await archive.add("files/" + path, new BlobReader(file.blob), { signal })
    rows.push({ path, sha256: file.sha256, size: file.size, lineage })
    used += file.size
  }
  const audit = await json<unknown>(await api.request("/file/reproducibility", { signal }))
  const metadata =
    JSON.stringify(
      {
        format: "oh-my-science.research-bundle.v1",
        created: new Date().toISOString(),
        scope: sessionID ? "session" : "project",
        sessionID,
        files: rows,
        projectAudit: audit,
      },
      null,
      2,
    ) + "\n"
  await archive.add("research.json", new TextReader(metadata), { signal })
  const sums = rows.map((r) => r.sha256 + "  files/" + r.path)
  sums.push(bytesToHex(sha256(new TextEncoder().encode(metadata))) + "  research.json")
  await archive.add("SHA256SUMS", new TextReader(sums.join("\n") + "\n"), { signal })
  return await archive.close()
}
