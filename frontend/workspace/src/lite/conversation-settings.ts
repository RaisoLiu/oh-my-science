import type { Session } from "@synsci/sdk/v2/client"
import { server } from "./api"

export type ConversationSettings = NonNullable<Session["liteSettings"]>
export type ConversationModel = NonNullable<ConversationSettings["model"]>

function draftKey(projectID: string) {
  return "openscience.lite.new-conversation:" + JSON.stringify([server, projectID])
}

function validModel(model: unknown): model is ConversationModel {
  return (
    !!model &&
    typeof model === "object" &&
    "providerID" in model &&
    typeof model.providerID === "string" &&
    model.providerID.length > 0 &&
    "modelID" in model &&
    typeof model.modelID === "string" &&
    model.modelID.length > 0 &&
    (!("variant" in model) || typeof model.variant === "string")
  )
}

export function loadNewSettings(projectID: string): ConversationSettings | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey(projectID)) ?? "null")
    if (!saved || typeof saved !== "object") return
    const roles = Object.entries(saved.roleModels ?? {}).flatMap(([id, model]) =>
      id !== "main" && /^[a-z][a-z0-9-]{0,39}$/.test(id) && validModel(model) ? [[id, model] as const] : [],
    )
    const value: ConversationSettings = {
      ...(validModel(saved.model) && { model: saved.model }),
      ...(roles.length > 0 && { roleModels: Object.fromEntries(roles) }),
      ...(typeof saved.sshHostID === "string" && saved.sshHostID && { sshHostID: saved.sshHostID }),
    }
    return Object.keys(value).length ? value : undefined
  } catch {
    return undefined
  }
}

export function storeNewSettings(projectID: string, settings?: ConversationSettings) {
  try {
    if (settings) sessionStorage.setItem(draftKey(projectID), JSON.stringify(settings))
    else sessionStorage.removeItem(draftKey(projectID))
  } catch {
    // The current tab can still use its in-memory draft if browser storage is unavailable.
  }
}
