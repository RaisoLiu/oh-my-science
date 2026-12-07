import z from "zod"
import { Identifier } from "../id/id"

export const ReviewTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("git"), childID: Identifier.schema("session").optional() }),
  z.object({
    kind: z.literal("file"),
    childID: Identifier.schema("session").optional(),
    path: z.string().min(1).max(4096),
  }),
  z.object({
    kind: z.literal("text"),
    text: z
      .string()
      .min(1)
      .max(128 * 1024),
  }),
])
export type ReviewTarget = z.infer<typeof ReviewTarget>
