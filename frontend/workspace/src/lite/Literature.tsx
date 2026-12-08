import { For, Show, createSignal, onCleanup, onMount } from "solid-js"
import type { FileContent } from "@synsci/sdk/v2/client"
import {
  PaperLibrary,
  LiteratureResult,
  databases,
  citationURL,
  citations,
  evidenceMarkdown,
  paperID,
  paperURL,
  type Database,
  type LibraryEntry,
  type Paper,
} from "@synsci/util/literature-library"
import { failure, json, type ProjectApi } from "./api"
import "./literature.css"

type Props = { api: ProjectApi; directory: string; sessionID?: string; onFile?: (path: string) => void }
const libraryPath = "literature-library.json"
const names: Record<Database, string> = {
  crossref: "Crossref",
  openalex: "OpenAlex",
  arxiv: "arXiv",
  "semantic-scholar": "Semantic Scholar",
  pubmed: "PubMed",
  europepmc: "Europe PMC",
  biorxiv: "bioRxiv / medRxiv",
}
function Reference(props: { paper: Paper }) {
  return (
    <div class="lit-reference">
      <Show when={citationURL(props.paper)} fallback={<strong>{props.paper.title}</strong>}>
        {(url) => (
          <a href={url()} target="_blank" rel="noopener noreferrer">
            {props.paper.title}
          </a>
        )}
      </Show>
      <small>
        {[
          props.paper.authors.slice(0, 5).join(", ") + (props.paper.authors.length > 5 ? " et al." : ""),
          props.paper.year,
          props.paper.venue,
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <small>
        {[
          props.paper.doi && "DOI " + props.paper.doi,
          props.paper.arxiv && "arXiv " + props.paper.arxiv,
          props.paper.sources.join(" / "),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <Show when={props.paper.abstract}>
        <details>
          <summary>Source abstract</summary>
          <p>{props.paper.abstract}</p>
        </details>
      </Show>
      <Show when={paperURL(props.paper.pdf)}>
        {(url) => (
          <a href={url()} target="_blank" rel="noopener noreferrer">
            Open full text
          </a>
        )}
      </Show>
    </div>
  )
}

function Panel(props: Props) {
  const [view, setView] = createSignal<"search" | "library">("search")
  const [query, setQuery] = createSignal("")
  const [sources, setSources] = createSignal<Database[]>(["crossref", "openalex"])
  const [result, setResult] = createSignal<{ data: LiteratureResult; time: string }>()
  const [library, setLibrary] = createSignal<{ entries: LibraryEntry[]; revision: string }>()
  const [notes, setNotes] = createSignal<Record<string, string>>({})
  const [removing, setRemoving] = createSignal<string>()
  const [searching, setSearching] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [searchError, setSearchError] = createSignal("")
  const [fileError, setFileError] = createSignal("")
  const [exported, setExported] = createSignal("")
  const abort = new AbortController()
  let searchAbort: AbortController | undefined
  onCleanup(() => {
    abort.abort()
    searchAbort?.abort()
  })
  const file = (path: string) => "/file/content?" + new URLSearchParams({ path })
  async function loadLibrary() {
    setFileError("")
    try {
      const response = await props.api.request(file(libraryPath), { signal: abort.signal })
      if (response.status === 404) {
        setLibrary({ entries: [], revision: "absent" })
        return
      }
      const item = await json<FileContent>(response)
      if (!item.revision || item.truncated || item.type !== "text")
        throw new Error("The complete library could not be read.")
      const data = PaperLibrary.safeParse(JSON.parse(item.content))
      if (!data.success) throw new Error("The project’s literature-library.json has an invalid format.")
      setLibrary({ entries: data.data.entries, revision: item.revision })
    } catch (error) {
      if (!abort.signal.aborted) {
        setFileError(failure(error))
        setLibrary(undefined)
      }
    }
  }
  onMount(() => void loadLibrary())
  async function search() {
    if (!query().trim() || !sources().length) return
    searchAbort?.abort()
    const controller = (searchAbort = new AbortController())
    setSearchError("")
    setResult(undefined)
    setSearching(true)
    try {
      const time = new Date().toISOString()
      const response = await props.api.request("/literature/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ query: query().trim(), sources: sources() }),
      })
      const data = LiteratureResult.parse(await json(response))
      if (!controller.signal.aborted) setResult({ data, time })
    } catch (error) {
      if (!controller.signal.aborted) setSearchError(failure(error))
    } finally {
      if (controller === searchAbort) setSearching(false)
    }
  }
  async function write(path: string, content: string, expectedRevision: string) {
    const response = await props.api.request("/file/content", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      signal: abort.signal,
      body: JSON.stringify({ path, content, expectedRevision }),
    })
    if (response.status === 409)
      throw new Error("The project file has changed. Reload the library before saving your notes.")
    return json<FileContent>(response)
  }
  async function edit(entries: LibraryEntry[]) {
    const prior = library()
    if (!prior || saving()) return
    setSaving(true)
    setFileError("")
    try {
      const saved = await write(
        libraryPath,
        JSON.stringify({ version: 1, entries } satisfies PaperLibrary, null, 2) + "\n",
        prior.revision,
      )
      if (!saved.revision) throw new Error("The server did not confirm the library version. Reload the library.")
      setLibrary({ entries, revision: saved.revision })
      setRemoving(undefined)
      setNotes((drafts) =>
        Object.fromEntries(
          Object.entries(drafts).filter(
            ([id, note]) => !entries.some((entry) => paperID(entry.paper) === id && note === entry.note),
          ),
        ),
      )
    } catch (error) {
      if (!abort.signal.aborted) setFileError(failure(error))
    } finally {
      setSaving(false)
    }
  }
  function add(paper: Paper) {
    const found = result(),
      data = library()
    if (!found || !data || data.entries.some((e) => paperID(e.paper) === paperID(paper))) return
    void edit([
      ...data.entries,
      { paper, note: "", discovery: { query: found.data.query, sources: found.data.sources, searchedAt: found.time } },
    ])
  }
  async function exportFile(format: "md" | "json") {
    const entries = library()?.entries
    if (!entries?.length || saving()) return
    setSaving(true)
    setFileError("")
    try {
      const path =
        (format === "md" ? "literature-evidence-" : "literature-csl-") +
        new Date().toISOString().replace(/[:.]/g, "-") +
        "." +
        format
      await write(
        path,
        format === "md" ? evidenceMarkdown(entries) : JSON.stringify(citations(entries), null, 2) + "\n",
        "absent",
      )
      setExported(path)
    } catch (error) {
      if (!abort.signal.aborted) setFileError(failure(error))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section class="lite-literature" aria-label="Literature research">
      <div class="lit-tabs" role="group" aria-label="Literature tabs">
        <button aria-pressed={view() === "search"} onClick={() => setView("search")}>
          Find papers
        </button>
        <button aria-pressed={view() === "library"} onClick={() => setView("library")}>
          Project library ({library()?.entries.length ?? "…"})
        </button>
      </div>
      <Show when={fileError()}>
        <p role="alert">
          {fileError()}{" "}
          <button disabled={saving()} onClick={() => void loadLibrary()}>
            Reload library
          </button>
        </p>
      </Show>
      <Show when={view() === "search"}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <label>
            Search terms
            <input
              type="search"
              value={query()}
              placeholder="e.g. atomic clock gravitational redshift"
              onInput={(e) => setQuery(e.currentTarget.value)}
            />
          </label>
          <fieldset>
            <legend>Databases to search</legend>
            <div class="lit-sources">
              <For each={databases}>
                {(name) => (
                  <label>
                    <input
                      type="checkbox"
                      checked={sources().includes(name)}
                      onChange={(e) =>
                        setSources(e.currentTarget.checked ? [...sources(), name] : sources().filter((s) => s !== name))
                      }
                    />
                    {names[name]}
                  </label>
                )}
              </For>
            </div>
          </fieldset>
          <button type="submit" disabled={!query().trim() || !sources().length || searching()}>
            {searching() ? "Searching…" : "Search"}
          </button>
          <Show when={searching()}>
            <button
              type="button"
              onClick={() => {
                searchAbort?.abort()
                setSearching(false)
              }}
            >
              Cancel search
            </button>
          </Show>
        </form>
        <Show when={searchError()}>
          <p role="alert">{searchError()}</p>
        </Show>
        <Show when={result()}>
          {(found) => (
            <>
              <h3>Search results ({found().data.candidates.length})</h3>
              <ul class="lit-reports" aria-label="Database responses">
                <For each={found().data.sources}>
                  {(s) => (
                    <li>
                      {s.source} ·{" "}
                      {s.error ? "Failed: " + s.error : "Results: " + s.count + (s.via ? " via " + s.via : "")}
                    </li>
                  )}
                </For>
              </ul>
              <For each={found().data.candidates}>
                {(paper) => (
                  <article>
                    <Reference paper={paper} />
                    <button
                      disabled={
                        saving() || !library() || library()!.entries.some((e) => paperID(e.paper) === paperID(paper))
                      }
                      onClick={() => add(paper)}
                    >
                      {library()?.entries.some((e) => paperID(e.paper) === paperID(paper)) ? "Saved" : "Add to library"}
                    </button>
                  </article>
                )}
              </For>
            </>
          )}
        </Show>
      </Show>
      <Show when={view() === "library"}>
        <h3>Project library</h3>
        <Show when={library()}>
          {(data) => (
            <>
              <Show
                when={data().entries.length}
                fallback={<p>Search for papers and save them here to organize citations and evidence notes.</p>}
              >
                <div class="lit-actions">
                  <button disabled={saving()} onClick={() => void exportFile("md")}>
                    Export Markdown notes
                  </button>
                  <button disabled={saving()} onClick={() => void exportFile("json")}>
                    Export CSL-JSON citations
                  </button>
                </div>
              </Show>
              <Show when={exported()}>
                {(path) => (
                  <p role="status">
                    Saved to project: {path()}{" "}
                    <Show when={props.onFile}>
                      {(open) => <button onClick={() => open()(path())}>Open exported file</button>}
                    </Show>
                  </p>
                )}
              </Show>
              <For each={data().entries}>
                {(entry) => {
                  const id = paperID(entry.paper)
                  return (
                    <article>
                      <Reference paper={entry.paper} />
                      <p class="lit-provenance">
                        Search: “{entry.discovery.query}” · {entry.discovery.searchedAt}
                      </p>
                      <label>
                        Research notes
                        <textarea
                          value={notes()[id] ?? entry.note}
                          onInput={(e) => {
                            const value = e.currentTarget.value
                            setNotes((p) => ({ ...p, [id]: value }))
                          }}
                        />
                      </label>
                      <div class="lit-actions">
                        <button
                          disabled={saving() || (notes()[id] ?? entry.note) === entry.note}
                          onClick={() =>
                            void edit(
                              data().entries.map((e) =>
                                paperID(e.paper) === id ? { ...e, note: notes()[id] ?? entry.note } : e,
                              ),
                            )
                          }
                        >
                          Save notes
                        </button>
                        <Show
                          when={removing() === id}
                          fallback={
                            <button disabled={saving()} onClick={() => setRemoving(id)}>
                              Remove paper
                            </button>
                          }
                        >
                          <button
                            disabled={saving()}
                            onClick={() => void edit(data().entries.filter((e) => paperID(e.paper) !== id))}
                          >
                            Confirm removal of paper and notes
                          </button>
                          <button disabled={saving()} onClick={() => setRemoving(undefined)}>
                            Cancel
                          </button>
                        </Show>
                      </div>
                    </article>
                  )
                }}
              </For>
            </>
          )}
        </Show>
      </Show>
    </section>
  )
}

export default function Literature(props: Props) {
  return (
    <Show when={props.directory} keyed>
      {(_directory) => <Panel {...props} />}
    </Show>
  )
}
