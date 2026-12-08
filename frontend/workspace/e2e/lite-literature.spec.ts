import { readFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("discover, annotate, export and reopen a project paper library in Lite", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Writes papers to a disposable project.")
  const project = (await createSdk().global.project.create({ name: "Clock metrology" })).data!
  const title = "Resolving the gravitational redshift across a millimetre-scale atomic sample"
  const doi = "10.1038/s41586-021-04349-7"
  const query = "atomic clock gravitational redshift"
  await page.route("**/literature/search", (route) => {
    expect(route.request().postDataJSON()).toEqual({ query, sources: ["crossref", "openalex"] })
    return route.fulfill({
      json: {
        query,
        sources: [
          { source: "crossref", count: 1 },
          { source: "openalex", count: 1 },
        ],
        candidates: [
          {
            title,
            doi,
            authors: ["T. Bothwell"],
            year: 2022,
            venue: "Nature",
            sources: ["crossref", "openalex"],
            score: 2,
          },
        ],
      },
    })
  })
  const open = async () => {
    await page.getByRole("button", { name: "Research", exact: true }).click()
    await page
      .getByRole("navigation", { name: "Research workflow" })
      .getByRole("button", { name: "Literature", exact: true })
      .click()
  }
  await page.goto(`/lite?project=${project.id}`)
  await open()
  const panel = page.getByRole("region", { name: "Literature research" })
  await panel.getByLabel("Search terms").fill(query)
  await panel.getByRole("button", { name: "Search", exact: true }).click()
  await expect(panel.getByRole("link", { name: title })).toHaveAttribute("href", "https://doi.org/" + doi)
  await panel.getByRole("button", { name: "Add to library" }).click()
  await panel.getByRole("button", { name: "Project library (1)" }).click()
  const note = "Compare the clock frequency shift across the sample."
  await panel.getByLabel("Research notes").fill(note)
  await panel.getByRole("button", { name: "Save notes" }).click()
  const projectFile = (file: string) => readFile(path.join(project.worktree, file), "utf8")
  await expect.poll(async () => JSON.parse(await projectFile("literature-library.json")).entries[0].note).toBe(note)
  await page.reload()
  await open()
  await panel.getByRole("button", { name: "Project library (1)" }).click()
  await expect(panel.getByLabel("Research notes")).toHaveValue(note)
  await panel.getByRole("button", { name: "Export CSL-JSON citations" }).click()
  await expect(panel.getByRole("status")).toContainText("literature-csl-")
  const exportPath = async (pattern: RegExp) => (await panel.getByRole("status").innerText()).match(pattern)![0]
  expect(JSON.parse(await projectFile(await exportPath(/literature-csl-[\w-]+\.json/)))[0].DOI).toBe(doi)
  await panel.getByRole("button", { name: "Export Markdown notes" }).click()
  await expect(panel.getByRole("status")).toContainText("literature-evidence-")
  const markdown = await projectFile(await exportPath(/literature-evidence-[\w-]+\.md/))
  expect(markdown).toContain(note)
  expect(markdown).toContain(doi)
  expect(markdown).toContain(query)
  await page.screenshot({ path: info.outputPath("lite-literature.png") })
  await panel.getByRole("button", { name: "Open exported file" }).click()
  await expect(page.getByRole("heading", { name: title, exact: false })).toBeVisible()
})
