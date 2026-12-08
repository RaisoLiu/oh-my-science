export type QuoteNote = { id: string; quote: string; comment: string }
export type DraftAttachment = { id: string; filename: string; mime: string; url: string }
export type QuoteDraft = { text: string; notes: QuoteNote[] }
export type ConversationDraft = QuoteDraft & { attachments: DraftAttachment[] }

export function draftMessage(draft: QuoteDraft) {
  const notes = draft.notes.map(({ quote, comment }) => {
    const passage = quote
      .split(/\r?\n/)
      .map((line) => "> " + line)
      .join("\n")
    return passage + "\n\n" + comment.trim()
  })
  return [draft.text.trim(), ...notes].filter(Boolean).join("\n\n")
}

export function isQuoteDraft(value: unknown): value is QuoteDraft {
  if (!value || typeof value !== "object" || !("text" in value) || typeof value.text !== "string") return false
  return (
    "notes" in value &&
    Array.isArray(value.notes) &&
    value.notes.every(
      (note: unknown) =>
        !!note &&
        typeof note === "object" &&
        "id" in note &&
        typeof note.id === "string" &&
        "quote" in note &&
        typeof note.quote === "string" &&
        "comment" in note &&
        typeof note.comment === "string",
    )
  )
}
