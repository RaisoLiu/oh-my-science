import { For, Show } from "solid-js"
import type { FilePart } from "@synsci/sdk/v2/client"
import { LiteIcon } from "@synsci/ui/lite-icon"
import { getFilename } from "@synsci/util/path"
import { ATTACHMENT_ACCEPT, attachmentFormat } from "@/components/prompt-attachment"
import { chatFilePath } from "@/utils/markdown-assets"
import type { DraftAttachment } from "./quote-draft"
import "./attachments.css"

export function AttachmentPicker(props: { onFiles: (files: File[]) => void }) {
  let input!: HTMLInputElement
  return (
    <>
      <button
        type="button"
        class="lite-attach-button"
        aria-label="Attach files"
        title="Attach files"
        onClick={() => input.click()}
      >
        <LiteIcon name="Paperclip" />
      </button>
      <input
        ref={input}
        hidden
        type="file"
        aria-label="Files to attach"
        accept={ATTACHMENT_ACCEPT}
        multiple
        onChange={(event) => {
          const selected = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ""
          if (selected.length) props.onFiles(selected)
        }}
      />
    </>
  )
}

function AttachmentLabel(props: { name: string; mime: string; url: string }) {
  const preview = () => {
    const rasterMime = /^data:(image\/(?:png|jpeg|webp|gif))[,;]/i.exec(props.url)?.[1]
    return rasterMime && rasterMime.toLowerCase() === props.mime.toLowerCase()
  }
  return (
    <>
      <Show
        when={preview()}
        fallback={
          <small class="lite-attachment-format">{attachmentFormat({ name: props.name, type: props.mime })}</small>
        }
      >
        <img class="lite-attachment-thumb" src={props.url} alt={props.name} loading="lazy" decoding="async" />
      </Show>
      <span class="lite-attachment-name">{props.name}</span>
    </>
  )
}

export function AttachmentList(props: { files: DraftAttachment[]; onRemove: (id: string) => void }) {
  return (
    <Show when={props.files.length}>
      <ul class="lite-attachment-list lite-draft-attachments" aria-label="Attachments">
        <For each={props.files}>
          {(file) => {
            const name = () => getFilename(file.filename) || "Attachment"
            return (
              <li class="lite-attachment-chip">
                <AttachmentLabel name={name()} mime={file.mime} url={file.url} />
                <button
                  type="button"
                  aria-label={`Remove ${name()}`}
                  title={`Remove ${name()}`}
                  onClick={() => props.onRemove(file.id)}
                >
                  <LiteIcon name="X" />
                </button>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
  )
}

export function MessageAttachments(props: { files: FilePart[]; directory: string; onFile: (path: string) => void }) {
  return (
    <Show when={props.files.length}>
      <ul class="lite-attachment-list lite-message-attachments" aria-label="Message attachments">
        <For each={props.files}>
          {(file) => {
            const embedded = () => file.url.startsWith("data:")
            const path = () =>
              embedded() ? undefined : chatFilePath(file.url, props.directory, window.location.origin)
            const name = () => getFilename(file.filename) || getFilename(path()) || "Attachment"
            const label = () => <AttachmentLabel name={name()} mime={file.mime} url={file.url} />
            return (
              <li>
                <Show
                  when={embedded()}
                  fallback={
                    <Show when={path()} fallback={<span class="lite-attachment-chip">{label()}</span>}>
                      {(local) => (
                        <button
                          type="button"
                          class="lite-attachment-chip"
                          aria-label={`Open ${name()}`}
                          onClick={() => props.onFile(local())}
                        >
                          {label()}
                        </button>
                      )}
                    </Show>
                  }
                >
                  <a class="lite-attachment-chip" href={file.url} download={name()} aria-label={`Download ${name()}`}>
                    {label()}
                  </a>
                </Show>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
  )
}
