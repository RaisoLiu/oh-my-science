import { afterEach, expect, test } from "bun:test"
import { Instance } from "../../src/project/instance"
import { LiteratureRoutes } from "../../src/server/routes/literature"
import { clearCache, resetRateLimits } from "../../src/science/connectors/http"
import { tmpdir } from "../fixture/fixture"
import { LiteratureResult, evidenceMarkdown, citations, type LibraryEntry } from "@synsci/util/literature-library"

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  clearCache()
  resetRateLimits()
})

test("search route imports bibliographic fields, records partial failures and never relabels a citation as an abstract", async () => {
  await using temp = await tmpdir()
  const doi = "10.1000/clock"
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes("api.crossref.org"))
        return Response.json({
          message: {
            items: [
              {
                DOI: doi,
                title: ["Clock comparisons"],
                author: [{ given: "Ada", family: "Clock" }],
                issued: { "date-parts": [[2022]] },
                "container-title": ["Metrology"],
              },
            ],
          },
        })
      return new Response("Unavailable", { status: 403 })
    },
    { preconnect: originalFetch.preconnect },
  )
  try {
    await Instance.provide({
      directory: temp.path,
      fn: async () => {
        const response = await LiteratureRoutes().request("/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: "clock comparisons", sources: ["crossref", "openalex"] }),
        })
        expect(response.status).toBe(200)
        const result = LiteratureResult.parse(await response.json())
        expect(result.sources.find((s) => s.source === "openalex")?.error).toBeTruthy()
        expect(result.candidates).toHaveLength(1)
        const paper = result.candidates[0]!
        expect(paper).toMatchObject({
          doi,
          authors: ["Ada Clock"],
          year: 2022,
          venue: "Metrology",
          sources: ["crossref"],
        })
        expect(paper.abstract).toBeUndefined()
        const entry: LibraryEntry = {
          paper,
          discovery: { query: result.query, searchedAt: "2026-01-01", sources: result.sources },
          note: "Use as a reference standard.",
        }
        expect(citations([entry])[0]).toMatchObject({ DOI: doi, issued: { "date-parts": [[2022]] } })
        expect(evidenceMarkdown([entry])).toContain("來源未提供摘要")
      },
    })
  } finally {
    await Instance.provide({ directory: temp.path, fn: () => Instance.dispose() })
  }
})

test("rejects arbitrary URLs as literature sources before dispatch", async () => {
  const response = await LiteratureRoutes().request("/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "clocks", sources: ["https://example.test"] }),
  })
  expect(response.status).toBe(400)
})
