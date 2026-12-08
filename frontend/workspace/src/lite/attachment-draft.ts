import { blobDataUrl } from "@/artifacts/bytes"
import { attachmentMime, MAX_ATTACHMENT_BYTES } from "@/components/prompt-attachment"
import { Identifier } from "@/utils/id"
import type { DraftAttachment } from "./quote-draft"

export async function readAttachment(file: File): Promise<DraftAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name} exceeds the 20 MiB attachment limit.`)
  const mime = attachmentMime(file)
  if (!mime) throw new Error(`${file.name} is an unsupported file type.`)
  try {
    const url = await blobDataUrl(file.type === mime ? file : file.slice(0, file.size, mime))
    return { id: Identifier.ascending("part"), filename: file.name, mime, url }
  } catch {
    throw new Error(`Could not read ${file.name}. Try attaching it again.`)
  }
}

// Pending requests are tab-scoped. Their small receipt keys fit in sessionStorage,
// while the attachment bytes may exceed its quota even for a single file.
async function attachmentTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("openscience.lite.pending", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("attachments")
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("attachments", mode)
      const request = operation(transaction.objectStore("attachments"))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export function savePendingAttachments(messageID: string, files: DraftAttachment[]) {
  return attachmentTransaction("readwrite", (store) => store.put(files, messageID))
}

export function deletePendingAttachments(messageID: string) {
  return attachmentTransaction("readwrite", (store) => store.delete(messageID))
}

export async function loadPendingAttachments(messageID: string, ids: string[]): Promise<DraftAttachment[]> {
  const files: unknown = await attachmentTransaction("readonly", (store) => store.get(messageID))
  if (
    !Array.isArray(files) ||
    files.length !== ids.length ||
    !files.every(
      (file, i) =>
        file &&
        file.id === ids[i] &&
        typeof file.filename === "string" &&
        typeof file.mime === "string" &&
        typeof file.url === "string" &&
        file.url.startsWith("data:"),
    )
  )
    throw new Error("Reattach the files from the unconfirmed message before retrying.")
  return files
}
