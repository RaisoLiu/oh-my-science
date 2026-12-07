import "./research-data.css"
import { createSignal, onCleanup, Show } from "solid-js"
import { datasetByteLimit } from "@synsci/util/dataset"
import { readCloudDataset } from "./dataset-reader"
import { datasetBase64, datasetBytes, datasetExtensions, datasetPath, datasetURL } from "./dataset-import"
import { failure, type ProjectApi } from "./api"

type Props = { api: ProjectApi; directory: string; onFile: (path: string) => void }
const sample = "https://noaa-ghcn-pds.s3.amazonaws.com/csv/by_year/1763.csv"

function Import(props: Props) {
  const [source, setSource] = createSignal<"cloud" | "file">("cloud")
  const [address, setAddress] = createSignal("")
  const [file, setFile] = createSignal<File>()
  const [name, setName] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [result, setResult] = createSignal<{ path: string; size: number; exists: boolean }>()
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  async function importData() {
    if (busy()) return
    setBusy(true)
    setError("")
    setResult(undefined)
    try {
      const path = datasetPath(name())
      let bytes: Uint8Array
      if (source() === "cloud") {
        const url = datasetURL(address().trim())
        setAddress("")
        bytes = await readCloudDataset(url, controller.signal)
      } else {
        const selected = file()
        if (!selected) throw new Error("請選擇本機檔案。")
        if (selected.size > datasetByteLimit) throw new Error("單檔上限為 8 MiB。")
        bytes = new Uint8Array(await selected.arrayBuffer())
      }
      controller.signal.throwIfAborted()
      const saved = await props.api.request("/file/content", {
        method: "PUT",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, encoding: "base64", content: datasetBase64(bytes), expectedRevision: "absent" }),
      })
      if (saved.status === 409) {
        const existing = await props.api.request("/file/raw", { signal: controller.signal }, { path })
        const data = await datasetBytes(existing)
        if (bytes.length !== data.length || !bytes.every((v, i) => v === data[i]))
          throw new Error("專案已有同名檔案且內容不同，請另取檔名。")
        setResult({ path, size: bytes.length, exists: true })
      } else {
        if (!saved.ok) throw new Error("專案儲存失敗（HTTP " + saved.status + "）。")
        setResult({ path, size: bytes.length, exists: false })
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="research-data" aria-label="資料集匯入">
      <h3>匯入資料集</h3>
      <p>將最多 8 MiB 的資料檔存至專案的 datasets/。支援 CSV、JSON、PNG、NetCDF、HDF5、FITS 及其他下列格式。</p>
      <div class="research-actions" role="group" aria-label="資料來源">
        <button
          type="button"
          disabled={busy()}
          aria-pressed={source() === "cloud"}
          onClick={() => {
            setSource("cloud")
            setError("")
          }}
        >
          S3 / GCS
        </button>
        <button
          type="button"
          disabled={busy()}
          aria-pressed={source() === "file"}
          onClick={() => {
            setAddress("")
            setSource("file")
            setError("")
          }}
        >
          本機檔案
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void importData()
        }}
      >
        <Show
          when={source() === "cloud"}
          fallback={
            <label>
              選擇資料檔
              <input
                type="file"
                disabled={busy()}
                accept={datasetExtensions}
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0]
                  setFile(f)
                  if (f) setName(f.name)
                }}
              />
            </label>
          }
        >
          <label>
            物件 HTTPS 網址
            <input
              type="password"
              value={address()}
              autocomplete="off"
              spellcheck={false}
              disabled={busy()}
              onInput={(e) => setAddress(e.currentTarget.value)}
            />
          </label>
          <p>可用公開物件或仍有效的簽名網址。瀏覽器直接下載，儲存空間需允許跨來源讀取。</p>
          <button
            type="button"
            disabled={busy()}
            onClick={() => {
              setAddress(sample)
              setName("noaa-ghcnd-1763.csv")
            }}
          >
            使用 NOAA 1763 年氣候資料範例
          </button>
        </Show>
        <label>
          專案檔名
          <input
            required
            value={name()}
            disabled={busy()}
            placeholder="observations.csv"
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <details>
          <summary>支援格式</summary>
          <p>{datasetExtensions.replaceAll(",", "、")}</p>
        </details>
        <button
          type="submit"
          disabled={busy() || !name().trim() || (source() === "cloud" ? !address().trim() : !file())}
        >
          {busy() ? "匯入中…" : "匯入專案"}
        </button>
      </form>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={result()}>
        {(r) => (
          <p role="status">
            {r().exists ? "專案已有相同內容" : "已匯入"} · {r().path} · {r().size} bytes{" "}
            <button onClick={() => props.onFile(r().path)}>開啟資料檔</button>
          </p>
        )}
      </Show>
    </section>
  )
}

export default function ResearchData(props: Props) {
  return (
    <Show when={props.directory} keyed>
      {(_dir) => <Import {...props} />}
    </Show>
  )
}
