import { LiteAssignment } from "@/session/lite-assignment"
import { Identifier } from "@/id/id"
import { LiteRoles } from "@/config/lite-roles"
import { Agent } from "@/agent/agent"
import { Hono } from "hono"
import { describeRoute, validator, resolver } from "hono-openapi"
import z from "zod"
import { Config } from "../../config/config"
import { Provider } from "../../provider/provider"
import { errors } from "../error"
import { Log } from "../../util/log"
import { lazy } from "@synsci/util/lazy"

const log = Log.create({ service: "server" })

export const ConfigRoutes = lazy(() =>
  new Hono()
    .get(
      "/lite-roles",
      describeRoute({
        summary: "Get workbench roles",
        operationId: "config.liteRoles",
        responses: {
          200: {
            description: "Project role settings",
            content: { "application/json": { schema: resolver(LiteRoles.Settings) } },
          },
        },
      }),
      async (c) => c.json(await LiteRoles.get()),
    )
    .get(
      "/lite-review/:parentID/:childID",
      describeRoute({
        summary: "Compare a review snapshot with its current source",
        operationId: "config.liteReview",
        responses: {
          200: {
            description: "Saved snapshot identity and current status",
            content: {
              "application/json": {
                schema: resolver(
                  z.object({
                    source: z.string(),
                    revision: z.string().optional(),
                    hash: z.string(),
                    stale: z.boolean(),
                  }),
                ),
              },
            },
          },
          ...errors(400),
        },
      }),
      validator("param", z.object({ parentID: Identifier.schema("session"), childID: Identifier.schema("session") })),
      async (c) => {
        const { parentID, childID } = c.req.valid("param")
        try {
          return c.json(await LiteAssignment.reviewStatus(parentID, childID, c.req.raw.signal))
        } catch (error) {
          return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
        }
      },
    )
    .put(
      "/lite-roles",
      describeRoute({
        summary: "Set workbench roles",
        operationId: "config.setLiteRoles",
        responses: {
          200: {
            description: "Saved project roles",
            content: { "application/json": { schema: resolver(LiteRoles.Settings) } },
          },
          ...errors(400),
        },
      }),
      validator("json", LiteRoles.Settings),
      async (c) => {
        const value = c.req.valid("json")
        try {
          await Promise.all(value.roles.map((role) => LiteRoles.validateModel(role)))
          const result = await LiteRoles.save(value)
          Agent.invalidate()
          return c.json(result)
        } catch (error) {
          return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
        }
      },
    )
    .get(
      "/",
      describeRoute({
        summary: "Get configuration",
        description: "Retrieve the current OpenScience configuration settings and preferences.",
        operationId: "config.get",
        responses: {
          200: {
            description: "Get config info",
            content: {
              "application/json": {
                schema: resolver(Config.Info),
              },
            },
          },
        },
      }),
      async (c) => {
        return c.json(Config.redact(await Config.get()))
      },
    )
    .patch(
      "/",
      describeRoute({
        summary: "Update configuration",
        description: "Update OpenScience configuration settings and preferences.",
        operationId: "config.update",
        responses: {
          200: {
            description: "Successfully updated config",
            content: {
              "application/json": {
                schema: resolver(Config.Info),
              },
            },
          },
          ...errors(400),
        },
      }),
      validator("json", Config.Info),
      async (c) => {
        // Validated above, but written as sent: the schema's parsed form
        // expands scalars and fills defaults that must not land in the file.
        c.req.valid("json")
        const config = (await c.req.json()) as Config.Info
        const next = Config.restore(config, await Config.get())
        await Config.update(next)
        return c.json(Config.redact(next))
      },
    )
    .get(
      "/providers",
      describeRoute({
        summary: "List config providers",
        description: "Get a list of all configured AI providers and their default models.",
        operationId: "config.providers",
        responses: {
          200: {
            description: "List of providers",
            content: {
              "application/json": {
                schema: resolver(
                  z.object({
                    providers: Provider.Info.array(),
                    default: z.record(z.string(), z.string()),
                  }),
                ),
              },
            },
          },
        },
      }),
      async (c) => {
        using _ = log.time("providers")
        const providers = await Provider.list()
        // Same payload as GET /provider: ids, models and variants are all the
        // browser needs, so keys and loader options stay in the process.
        return c.json({
          providers: Object.values(providers).map(Provider.redact),
          default: Provider.defaults(providers),
        })
      },
    ),
)
