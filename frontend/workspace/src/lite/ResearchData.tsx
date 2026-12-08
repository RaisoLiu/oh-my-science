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
        if (!selected) throw new Error("Choose a local file.")
        if (selected.size > datasetByteLimit) throw new Error("Each file can be up to 8 MiB.")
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
          throw new Error("A project file with this name has different content. Choose another filename.")
        setResult({ path, size: bytes.length, exists: true })
      } else {
        if (!saved.ok) throw new Error("Could not save the file to the project (HTTP " + saved.status + ").")
        setResult({ path, size: bytes.length, exists: false })
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="research-data" aria-label="Dataset import">
      <h3>Import a dataset</h3>
      <p>
        Save a data file of up to 8 MiB in the project’s datasets/ folder. Supported formats include CSV, JSON, PNG,
        NetCDF, HDF5, and FITS.
      </p>
      <div class="research-actions" role="group" aria-label="Data sources">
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
          Local file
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
              Choose data file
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
            Object HTTPS URL
            <input
              type="password"
              value={address()}
              autocomplete="off"
              spellcheck={false}
              disabled={busy()}
              onInput={(e) => setAddress(e.currentTarget.value)}
            />
          </label>
          <p>
            Use a public object or a valid signed URL. Your browser downloads the file directly, so the storage service
            must allow cross-origin access.
          </p>
          <button
            type="button"
            disabled={busy()}
            onClick={() => {
              setAddress(sample)
              setName("noaa-ghcnd-1763.csv")
            }}
          >
            Use NOAA’s 1763 climate data sample
          </button>
        </Show>
        <label>
          Project filename
          <input
            required
            value={name()}
            disabled={busy()}
            placeholder="observations.csv"
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <details>
          <summary>Supported formats</summary>
          <p>{datasetExtensions.replaceAll(",", "、")}</p>
        </details>
        <button
          type="submit"
          disabled={busy() || !name().trim() || (source() === "cloud" ? !address().trim() : !file())}
        >
          {busy() ? "Importing…" : "Import into project"}
        </button>
      </form>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={result()}>
        {(r) => (
          <p role="status">
            {r().exists ? "The project already has an identical copy" : "Imported"} · {r().path} · {r().size} bytes{" "}
            <button onClick={() => props.onFile(r().path)}>Open data file</button>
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
