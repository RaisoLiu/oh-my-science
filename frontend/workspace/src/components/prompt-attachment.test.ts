import { describe, expect, test } from "bun:test"
import {
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENT_BYTES,
  attachmentFormat,
  attachmentMime,
  attachmentSize,
} from "./prompt-attachment"

describe("prompt attachments", () => {
  test("accepts scientific text and data files even when the browser omits MIME", () => {
    expect(attachmentMime({ name: "growth.csv", type: "" })).toBe("text/csv")
    expect(attachmentMime({ name: "variants.vcf", type: "" })).toBe("text/x-vcf")
    expect(attachmentMime({ name: "analysis.ipynb", type: "application/octet-stream" })).toBe(
      "application/x-ipynb+json",
    )
    expect(attachmentMime({ name: "weights.bin", type: "application/octet-stream" })).toBeUndefined()
    expect(ATTACHMENT_ACCEPT).toContain(".csv")
    expect(MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024)
  })

  test("recognizes images and PDFs from drag sources with no useful MIME", () => {
    expect(attachmentMime({ name: "figure.PNG", type: "" })).toBe("image/png")
    expect(attachmentMime({ name: "methods.pdf", type: "application/octet-stream" })).toBe("application/pdf")
    expect(attachmentMime({ name: "png", type: "" })).toBeUndefined()
    expect(attachmentMime({ name: "unknown.constructor", type: "" })).toBeUndefined()
  })

  test("offers ZIP archives in the picker and recognizes them across browser MIME conventions", () => {
    expect(ATTACHMENT_ACCEPT.split(",")).toContain(".zip")
    expect(attachmentMime({ name: "bundle", type: "application/zip" })).toBe("application/zip")
    for (const type of ["", "application/octet-stream", "application/x-zip-compressed"]) {
      expect(attachmentMime({ name: "measurements.ZIP", type })).toBe("application/zip")
    }
  })

  test("formats visible attachment sizes", () => {
    expect(attachmentSize(812)).toBe("812 B")
    expect(attachmentSize(12_288)).toBe("12 KB")
    expect(attachmentSize(2_621_440)).toBe("2.5 MB")
  })

  test("keeps the real file extension visible", () => {
    expect(attachmentFormat({ name: "methods.pdf", type: "application/pdf" })).toBe("PDF")
    expect(attachmentFormat({ name: "counts.tsv", type: "text/tab-separated-values" })).toBe("TSV")
    expect(attachmentFormat({ name: "clipboard", type: "image/png" })).toBe("PNG")
  })
})
