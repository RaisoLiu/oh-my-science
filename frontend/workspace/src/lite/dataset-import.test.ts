import { expect, test } from "bun:test"
import { datasetByteLimit } from "@synsci/util/dataset"
import { datasetURL, datasetPath, datasetBytes, datasetBase64 } from "./dataset-import"

test("only accepts cloud storage objects, preserves signed queries, and derives CORS-readable unsigned GCS object paths", () => {
  const signed = "https://bucket.s3.us-east-2.amazonaws.com/measure.csv?X-Amz-Signature=fixture%2Bvalue"
  expect(datasetURL(signed)).toBe(signed)
  expect(datasetURL("https://storage.googleapis.com/bucket/nested/a%20b.h5")).toBe(
    "https://storage.googleapis.com/download/storage/v1/b/bucket/o/nested%2Fa%20b.h5?alt=media",
  )
  for (const url of [
    "http://storage.googleapis.com/bucket/x",
    "https://storage.googleapis.com.evil.example/x",
    "https://name:pw@storage.googleapis.com/bucket/x",
    "https://s3.amazonaws.com:7001/a/b",
    "https://127.0.0.1/x",
  ])
    expect(() => datasetURL(url)).toThrow()
  expect(datasetPath("溫度.h5")).toBe("datasets/溫度.h5")
  expect(() => datasetPath("../token.txt")).toThrow()
})

test("checks streamed size without Content-Length and encodes all chunks byte-for-byte", async () => {
  const bytes = Uint8Array.from({ length: 66001 }, (_, i) => i % 256)
  expect(Buffer.from(datasetBase64(await datasetBytes(new Response(bytes))), "base64")).toEqual(Buffer.from(bytes))
  const block = new Uint8Array(datasetByteLimit / 2)
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(block)
    },
    cancel() {
      cancelled = true
    },
  })
  await expect(datasetBytes(new Response(stream))).rejects.toThrow("8 MiB")
  expect(cancelled).toBe(true)
})
