import z from "zod"

export const databases = [
  "crossref",
  "openalex",
  "arxiv",
  "semantic-scholar",
  "pubmed",
  "europepmc",
  "biorxiv",
] as const
export const Database = z.enum(databases)
export type Database = z.infer<typeof Database>

export const Paper = z.object({
  title: z.string(),
  authors: z.array(z.string()),
  year: z.number().optional(),
  date: z.string().optional(),
  venue: z.string().optional(),
  doi: z.string().optional(),
  arxiv: z.string().optional(),
  url: z.string().optional(),
  pdf: z.string().optional(),
  pdfs: z.array(z.string()).optional(),
  abstract: z.string().optional(),
  citedBy: z.number().optional(),
  sources: z.array(z.string()),
  score: z.number(),
})
export type Paper = z.infer<typeof Paper>

export const SearchReport = z.object({
  source: z.string(),
  count: z.number(),
  error: z.string().optional(),
  via: z.string().optional(),
})
export const LiteratureResult = z.object({
  query: z.string(),
  candidates: z.array(Paper),
  sources: z.array(SearchReport),
})
export type LiteratureResult = z.infer<typeof LiteratureResult>

export const SearchProvenance = z.object({
  query: z.string(),
  searchedAt: z.string(),
  sources: z.array(SearchReport),
})
export const LibraryEntry = z.object({ paper: Paper, discovery: SearchProvenance, note: z.string() })
export type LibraryEntry = z.infer<typeof LibraryEntry>
export const PaperLibrary = z.object({ version: z.literal(1), entries: z.array(LibraryEntry) })
export type PaperLibrary = z.infer<typeof PaperLibrary>

export function paperID(paper: Paper) {
  return paper.doi
    ? "doi:" + paper.doi.toLowerCase()
    : paper.arxiv
      ? "arxiv:" + paper.arxiv.toLowerCase()
      : paper.url || "title:" + paper.title.trim().toLowerCase() + ":" + (paper.year ?? "")
}

export function paperURL(value?: string) {
  if (!value || !URL.canParse(value)) return
  const url = new URL(value)
  if (url.protocol === "https:" || url.protocol === "http:") return url.href
}

export function citationURL(paper: Paper) {
  return paperURL(
    paper.doi ? "https://doi.org/" + paper.doi : paper.arxiv ? "https://arxiv.org/abs/" + paper.arxiv : paper.url,
  )
}

export function citations(entries: LibraryEntry[]) {
  return entries.map(({ paper }) => ({
    id: paperID(paper),
    type: paper.arxiv && !paper.doi ? "manuscript" : "article",
    title: paper.title,
    author: paper.authors.map((literal) => ({ literal })),
    ...(paper.year && { issued: { "date-parts": [[paper.year]] } }),
    "container-title": paper.venue,
    DOI: paper.doi,
    URL: citationURL(paper),
  }))
}

export function evidenceMarkdown(entries: LibraryEntry[]) {
  const plain = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]<>()!#|~]/g, "\\$&")
  return (
    "# 文獻證據筆記\n\n" +
    entries
      .map(({ paper, discovery, note }, index) =>
        [
          "## " + (index + 1) + ". " + plain(paper.title),
          [paper.authors.join(", "), paper.year, paper.venue]
            .filter(Boolean)
            .map((v) => plain(String(v)))
            .join(" · "),
          [paper.doi && "DOI " + plain(paper.doi), paper.arxiv && "arXiv " + plain(paper.arxiv)]
            .filter(Boolean)
            .join(" · "),
          citationURL(paper) ? "<" + citationURL(paper)!.replace(/[<>]/g, encodeURIComponent) + ">" : "",
          "**收錄來源** " + paper.sources.map(plain).join(", "),
          "**搜尋紀錄** " + plain(discovery.searchedAt) + " · " + plain(discovery.query),
          discovery.sources
            .map(
              (s) =>
                plain(s.source) +
                (s.error
                  ? "（失敗：" + plain(s.error) + "）"
                  : "（" + s.count + (s.via ? "，經由 " + plain(s.via) : "") + "）"),
            )
            .join("、"),
          paper.abstract ? "**資料庫摘要**\n\n" + plain(paper.abstract) : "來源未提供摘要。",
          note.trim()
            ? "**研究者筆記**\n\n" +
              note
                .split(/\r?\n/)
                .map((line) => "> " + plain(line))
                .join("\n")
            : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      )
      .join("\n\n") +
    "\n"
  )
}
