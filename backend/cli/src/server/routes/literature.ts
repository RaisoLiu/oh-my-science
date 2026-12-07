import { Hono } from "hono"
import { describeRoute, resolver, validator } from "hono-openapi"
import z from "zod"
import { Database, LiteratureResult, databases } from "@synsci/util/literature-library"

export function LiteratureRoutes() {
  return new Hono().post(
    "/search",
    describeRoute({
      operationId: "literature.search",
      summary: "Discover papers with deduplicated identifiers and per-database provenance",
      responses: {
        200: { description: "Search results", content: { "application/json": { schema: resolver(LiteratureResult) } } },
      },
    }),
    validator(
      "json",
      z.object({
        query: z.string().trim().min(1).max(2000),
        sources: z.array(Database).min(1).max(databases.length),
        limit: z.number().int().min(1).max(25).default(12),
      }),
    ),
    async (c) => {
      const { query, sources, limit } = c.req.valid("json")
      const { Literature } = await import("@/research/literature")
      return c.json(await Literature.search(query, { sources: [...new Set(sources)], limit, signal: c.req.raw.signal }))
    },
  )
}
