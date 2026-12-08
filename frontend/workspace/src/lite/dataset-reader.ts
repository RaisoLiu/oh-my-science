import type { DatasetReply } from "./dataset-reader.worker"

export async function readCloudDataset(url: string, signal: AbortSignal): Promise<Uint8Array> {
  signal.throwIfAborted()
  const worker = new Worker(new URL("./dataset-reader.worker.ts", import.meta.url), { type: "module" })
  let abort: (() => void) | undefined
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener("abort", abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<DatasetReply>) =>
        "bytes" in data ? resolve(data.bytes) : reject(new Error(data.error))
      worker.onerror = () => reject(new Error("The data downloader could not start."))
      worker.postMessage(url)
    })
  } finally {
    if (abort) signal.removeEventListener("abort", abort)
    worker.terminate()
  }
}
