import z from "zod"
import { NamedError } from "@synsci/util/error"
import { Instance } from "@/project/instance"
import { Storage } from "@/storage/storage"
import type { PermissionNext } from "@/permission/next"
import { Wildcard } from "@/util/wildcard"

export namespace LiteRoles {
  export const InvalidSelection = NamedError.create("LiteSettingsSelectionError", z.object({ message: z.string() }))
  export const Role = z
    .object({
      id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
      label: z.string().trim().min(1).max(100),
      access: z.enum(["read", "write"]),
      providerID: z.string().min(1).max(180).optional(),
      modelID: z.string().min(1).max(256).optional(),
      variant: z.string().min(1).max(80).optional(),
      autoReview: z.boolean().optional(),
      skills: z.array(z.string().min(1).max(180)).max(12),
    })
    .strict()
    .refine(
      (r) => !!r.providerID === !!r.modelID && (!r.variant || !!r.modelID),
      "Choose a provider and model together",
    )
    .refine((r) => !r.autoReview || r.id === "reviewer", "Only the reviewer can review replies automatically")
    .refine((r) => r.id !== "reviewer" || r.access === "read", "The reviewer is read-only")
    .refine((r) => r.id !== "main" || r.access === "write", "Main uses the project's access policy")
  export type Role = z.infer<typeof Role>
  export const Settings = z
    .object({ roles: z.array(Role).min(2).max(24) })
    .strict()
    .refine(
      ({ roles }) =>
        roles.some((r) => r.id === "main") &&
        roles.some((r) => r.id === "reviewer") &&
        new Set(roles.map((r) => r.id)).size === roles.length,
      "Each role needs a unique ID; main and reviewer are required",
    )

  export const defaults: Role[] = [
    { id: "main", label: "Main conversation", access: "write", skills: [] },
    { id: "worker", label: "Research assistant", access: "read", skills: [] },
    { id: "reviewer", label: "Reviewer", access: "read", skills: [] },
  ]
  const key = () => ["lite_roles", Instance.project.id]
  export async function configured() {
    return Storage.read<z.infer<typeof Settings>>(key())
      .then((v) => {
        const settings = Settings.parse(v)
        for (const role of settings.roles) {
          if (role.id === "main" && role.label === "主對話") role.label = "Main conversation"
          if (role.id === "worker" && role.label === "研究助理") role.label = "Research assistant"
        }
        return settings
      })
      .catch((e) => {
        if (Storage.NotFoundError.isInstance(e)) return undefined
        throw e
      })
  }
  export async function get() {
    return (await configured()) ?? { roles: defaults }
  }
  export async function save(value: z.infer<typeof Settings>) {
    const next = Settings.parse(value)
    await Storage.write(key(), next)
    return next
  }
  export const name = (id: string) => "lite-" + id
  export async function find(agent: string) {
    if (!agent.startsWith("lite-")) return
    const role = (await get()).roles.find((r) => r.id !== "main" && name(r.id) === agent)
    if (!role) throw new Error("Unknown workbench role: " + agent)
    return role
  }

  export function restrict(role: Role, rules: PermissionNext.Ruleset): PermissionNext.Ruleset {
    // Only file tools can act for these workers. A later wildcard from user
    // or project policy must never turn a reviewer into a writable worker.
    const tools = role.id === "reviewer" ? [] : ["read", "glob", "grep", ...(role.access === "write" ? ["edit"] : [])]
    return [
      { permission: "*", pattern: "*", action: "deny" },
      ...tools.flatMap((tool) =>
        rules.filter((r) => Wildcard.match(tool, r.permission)).map((r) => ({ ...r, permission: tool })),
      ),
    ]
  }

  export async function instructions(role: Role, rules: PermissionNext.Ruleset) {
    if (!role.skills.length) return
    const { Skill } = await import("@/skill/skill")
    const catalog = await Skill.catalog(rules)
    const parts = await Promise.all(
      role.skills.map(async (name) => {
        const entry = catalog.allowed.find((s) => s.name === name && s.permission_action === "allow")
        if (!entry) throw new Error("Selected skill is unavailable or requires permission: " + name)
        const content = await Skill.content(name)
        if (!content) throw new Error("Selected skill disappeared: " + name)
        return `Skill ${name} (${content.location})\n${content.content}`
      }),
    )
    const text = parts.join("\n\n")
    if (Buffer.byteLength(text) > 256 * 1024) throw new Error("Selected skills exceed 256 KiB")
    return text
  }
  export async function validateModel(role: Pick<Role, "id" | "providerID" | "modelID" | "variant">) {
    if (!role.providerID || !role.modelID) return
    const { Provider } = await import("@/provider/provider")
    const model = await Provider.getModel(role.providerID, role.modelID)
    if (role.variant && !Object.hasOwn(model.variants ?? {}, role.variant))
      throw new InvalidSelection({ message: `Model ${role.modelID} does not offer ${role.variant}` })
    if (role.id !== "reviewer" && !model.capabilities.toolcall)
      throw new InvalidSelection({ message: `Model ${role.modelID} does not support tool calls` })
    return { providerID: role.providerID, modelID: role.modelID }
  }
}
