import { datasetByteLimit } from "@synsci/util/dataset"

export const datasetExtensions =
  ".csv,.tsv,.txt,.json,.jsonl,.png,.pdf,.nc,.h5,.hdf5,.parquet,.tif,.tiff,.fits,.fit,.npy,.npz,.xlsx"
const bucket = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/
const aws =
  /^(?:[a-z0-9][a-z0-9.-]*\.)?s3(?:[.-](?:dualstack\.)?[a-z]{2}(?:-gov)?-[a-z]+-\d+)?\.amazonaws\.com(?:\.cn)?$/

export function datasetURL(input: string): string {
  const fail = () => new Error("Enter an HTTPS object URL for S3 or Google Cloud Storage.")
  if (!URL.canParse(input)) throw fail()
  const url = new URL(input)
  const host = url.hostname
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.pathname === "/")
    throw fail()
  if (aws.test(host)) return url.href
  if (host !== "storage.googleapis.com" && !host.endsWith(".storage.googleapis.com")) throw fail()
  // Presigned URLs must be used byte-for-byte at their original endpoint.
  if (url.search || /^\/(?:download\/)?storage\/v1\/b\//.test(url.pathname)) return url.href
  const [first, ...rest] = url.pathname.slice(1).split("/")
  const name = host === "storage.googleapis.com" ? first : host.slice(0, -".storage.googleapis.com".length)
  const key = host === "storage.googleapis.com" ? rest.join("/") : url.pathname.slice(1)
  if (!bucket.test(name) || !key) throw fail()
  try {
    // The public GCS JSON media endpoint supports CORS for unsigned reads.
    return (
      "https://storage.googleapis.com/download/storage/v1/b/" +
      name +
      "/o/" +
      encodeURIComponent(decodeURIComponent(key)) +
      "?alt=media"
    )
  } catch {
    throw fail()
  }
}

export function datasetPath(filename: string) {
  const name = filename.trim()
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase()
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _().-]{0,150}$/u.test(name) || !datasetExtensions.split(",").includes(ext)) {
    throw new Error("Enter a filename with a supported extension. Omit the folder and URL.")
  }
  return "datasets/" + name
}

export async function datasetBytes(response: Response) {
  if (!response.ok || !response.body)
    throw new Error("Could not read the object. Check the URL, access permissions, and expiration.")
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    if (Number(response.headers.get("content-length")) > datasetByteLimit)
      throw new Error("Each file can be up to 8 MiB.")
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > datasetByteLimit) throw new Error("Each file can be up to 8 MiB.")
      chunks.push(value)
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

export function datasetBase64(bytes: Uint8Array) {
  const parts: string[] = []
  // Every non-final chunk has a multiple of three bytes and needs no padding.
  for (let i = 0; i < bytes.length; i += 24576) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return parts.join("")
}
