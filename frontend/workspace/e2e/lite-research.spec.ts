import { execFile } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

const run = promisify(execFile)
test("Lite preserves a research plan, checks the project and exports a reproducible local bundle", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses a disposable managed project")
  const project = (await createSdk().global.project.create({ name: "Photometer calibration" })).data!
  const root = project.worktree
  const program = [
    "import csv, statistics",
    "from pathlib import Path",
    "values = [float(row['signal']) for row in csv.DictReader(Path('readings.csv').read_text().splitlines())]",
    "Path('results.md').write_text(f'# Calibration result\\n\\nMean signal: {statistics.mean(values):.2f} mV\\n')",
  ].join("\n")
  await Promise.all([
    writeFile(join(root, "readings.csv"), "signal\n2\n4\n6\n"),
    writeFile(join(root, "analyze.py"), program),
  ])
  await run("python3", ["analyze.py"], { cwd: root })
  await page.goto(`/lite?project=${project.id}&session=new`)
  const research = page.getByRole("button", { name: "Research", exact: true })
  await research.click()
  const plan = page.getByRole("textbox", { name: "Research plan Markdown" })
  await expect(plan).toHaveValue(/Research plan/)
  const text = "# Photometer calibration\n\nTest whether the mean signal is 4 mV."
  await plan.fill(text)
  await page.getByRole("button", { name: "Save plan" }).click()
  await expect(page.getByText("Saved RESEARCH_PLAN.md")).toBeVisible()
  expect(await readFile(join(root, "RESEARCH_PLAN.md"), "utf8")).toBe(text)
  await page.getByRole("button", { name: "Use plan in conversation" }).click()
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue(new RegExp("mean signal"))
  await research.click()
  await page.getByRole("button", { name: "Reproducibility and export" }).click()
  const panel = page.getByRole("region", { name: "Reproducibility and export" })
  for (const path of ["RESEARCH_PLAN.md", "analyze.py", "readings.csv", "results.md"])
    await panel.getByRole("checkbox", { name: path, exact: true }).check()
  await panel.getByRole("button", { name: "Run checks" }).click()
  await expect(panel.locator(".research-checks li").first()).toBeVisible()
  const download = page.waitForEvent("download")
  await panel.getByRole("button", { name: /Export research archive/ }).click()
  const archive = info.outputPath("research-bundle.zip")
  await (await download).saveAs(archive)
  const temp = info.outputPath("reproduced")
  await mkdir(temp)
  await run("python3", ["-m", "zipfile", "-e", archive, temp])
  const verified = await run("sha256sum", ["-c", "SHA256SUMS"], { cwd: temp })
  expect(verified.stdout).toContain("files/readings.csv: OK")
  const manifest = JSON.parse(await readFile(join(temp, "research.json"), "utf8"))
  expect(manifest.files).toHaveLength(4)
  expect(manifest.projectAudit.checks.length).toBeGreaterThan(0)
  const files = join(temp, "files")
  const expected = await readFile(join(files, "results.md"), "utf8")
  await writeFile(join(files, "results.md"), "")
  await run("python3", ["analyze.py"], { cwd: files })
  expect(await readFile(join(files, "results.md"), "utf8")).toBe(expected)
  expect(expected).toContain("4.00 mV")
  await page.screenshot({ path: info.outputPath("lite-research-bundle.png") })
})
