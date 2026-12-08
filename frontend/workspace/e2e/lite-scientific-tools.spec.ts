import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test, expect } from "./fixtures"
import { createSdk, fileTab, openWorkspaceFile, trustProject } from "./utils"

test("Lite runs a measurement notebook, traces its code, and renders the resulting figure in a manuscript", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses a trusted disposable local project and Python.")
  test.setTimeout(100_000)
  const project = (await createSdk().global.project.create({ name: "Optical calibration" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ workspace: "project", title: "Calibration trial" })).data!
  await trustProject(sdk, project.worktree)
  const code = [
    "from pathlib import Path",
    "import csv, statistics",
    "root = Path(" + JSON.stringify(project.worktree) + ")",
    "with (root / 'readings.csv').open() as data:",
    "    values = [float(row['amplitude']) for row in csv.DictReader(data)]",
    'bars = \'\'.join(f\'<rect x="{i*24}" y="{60-v*8}" width="16" height="{v*8}" fill="teal"/>\' for i,v in enumerate(values))',
    '(root / \'calibration.svg\').write_text(f\'<svg xmlns="http://www.w3.org/2000/svg" width="72" height="60">{bars}</svg>\')',
    "print('Mean amplitude:', statistics.mean(values))",
  ].join("\n")
  await Promise.all([
    writeFile(join(project.worktree, "readings.csv"), "amplitude\n2\n4\n6\n"),
    writeFile(
      join(project.worktree, "analysis.ipynb"),
      JSON.stringify({
        nbformat: 4,
        nbformat_minor: 5,
        metadata: { kernelspec: { display_name: "Python 3", language: "python", name: "python3" } },
        cells: [{ cell_type: "code", id: "amplitude", execution_count: null, outputs: [], metadata: {}, source: code }],
      }),
    ),
    writeFile(
      join(project.worktree, "references.bib"),
      "@article{calibration, title={A synthetic calibration standard}, author={Sample, Alice}, year={2026}}\n",
    ),
    writeFile(
      join(project.worktree, "manuscript.md"),
      "---\ntitle: Optical calibration\nbibliography: references.bib\n---\n\n# Optical calibration\n\n![Recorded amplitudes](./calibration.svg)\n",
    ),
  ])
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("button", { name: "Workbench", exact: true }).click()
  const navigation = page.getByRole("navigation", { name: "Workbench tools" })
  await navigation.getByRole("button", { name: "Files and results" }).click()
  await openWorkspaceFile(page, "analysis.ipynb")
  await page.getByRole("button", { name: "Run cell 1 in Python", exact: true }).click()
  await expect(page.locator('[aria-label="Cell 1"] .atlas-file-notebook-output')).toContainText(/Mean amplitude: 4/, {
    timeout: 30_000,
  })
  await expect
    .poll(async () => readFile(join(project.worktree, "calibration.svg"), "utf8"))
    .toMatch(/<rect.*<rect.*<rect/)
  await navigation.getByRole("button", { name: "Research provenance", exact: true }).click()
  const provenance = page.getByRole("region", { name: "Research provenance" })
  await provenance.getByRole("searchbox", { name: "Search records" }).fill("run")
  const run = provenance.locator(".lite-provenance-row").first()
  await expect(run).toBeVisible()
  await run.click()
  await expect(provenance.getByRole("region", { name: "Executed code" })).toContainText("statistics.mean(values)")
  await expect(provenance.locator(".lite-provenance-raw pre")).toContainText(session.id)
  const exported = page.waitForEvent("download")
  await provenance.getByRole("button", { name: "Export provenance bundle" }).click()
  const downloaded = await exported
  expect(downloaded.suggestedFilename()).toBe("provenance-audit.json")
  const packet = JSON.parse(await readFile((await downloaded.path())!, "utf8"))
  expect(packet.format).toBe("openscience.provenance.audit.v1")
  expect(packet.nodes.some((node: { sessionID?: string }) => node.sessionID === session.id)).toBe(true)
  await page.screenshot({ path: info.outputPath("lite-science-provenance.png") })
  await navigation.getByRole("button", { name: "Search projects and commands" }).click()
  await page.getByRole("combobox", { name: "Search this project" }).fill("manuscript.md")
  await page
    .getByRole("listbox", { name: "Commands and search results" })
    .getByRole("option")
    .filter({ hasText: "manuscript.md" })
    .first()
    .click()
  const manuscript = page.locator('[data-component="manuscript-workbench"]')
  const preview = manuscript.locator('[data-slot="manuscript-preview"]')
  await expect(preview.getByRole("heading", { name: "Optical calibration" })).toBeVisible()
  await expect
    .poll(() =>
      preview
        .getByRole("img", { name: "Recorded amplitudes" })
        .evaluate((node) => (node as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0)
  await manuscript.getByRole("button", { name: "Citations", exact: true }).click()
  await manuscript.getByRole("button", { name: "Insert @calibration", exact: true }).click()
  await expect(manuscript.getByLabel("Manuscript source")).toHaveValue(/\[@calibration\]/)
  await navigation.getByRole("button", { name: "Research provenance", exact: true }).click()
  await expect(manuscript).toHaveCount(0)
  await navigation.getByRole("button", { name: "Files and results" }).click()
  await fileTab(page, "manuscript.md").click()
  await expect(manuscript.getByLabel("Manuscript source")).toHaveValue(/\[@calibration\]/)
  await page.screenshot({ path: info.outputPath("lite-science-manuscript.png") })
  expect(new URL(page.url()).pathname).toBe("/lite")
})
