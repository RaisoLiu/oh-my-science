import { datasetBytes, datasetURL } from "./dataset-import"

export type DatasetReply = { bytes: Uint8Array<ArrayBuffer> } | { error: string }

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const response = await fetch(datasetURL(event.data), {
      mode: "cors",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    })
    const bytes = await datasetBytes(response)
    self.postMessage({ bytes } satisfies DatasetReply, { transfer: [bytes.buffer] })
  } catch (err) {
    // Network errors can include a signed URL. Report only our own size error.
    const error =
      err instanceof Error && err.message.includes("8 MiB")
        ? err.message
        : "下載失敗。請檢查網址與跨來源讀取設定，或改選本機檔案。"
    self.postMessage({ error } satisfies DatasetReply)
  }
}
