import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { test, expect } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(
    process.env.OPENSCIENCE_E2E_MODE !== "isolated",
    "Creates a disposable managed project and uses the isolated model.",
  )
})

test("the rules panel honors disabled project configuration and remembers a registered skill directory", async ({
  page,
}) => {
  const project = (await createSdk().global.project.create({ name: "Lite skills" })).data!
  const library = path.join(project.worktree, "lab-library")
  await mkdir(path.join(library, "figures"), { recursive: true })
  await writeFile(path.join(project.worktree, "AGENTS.md"), "Check the plotted units.")
  await writeFile(
    path.join(library, "figures", "SKILL.md"),
    "---\nname: figures\ndescription: Check a figure in the lab.\n---\nLabel the units on both axes.",
  )
  await page.goto(`/lite?project=${project.id}&session=new`)
  const open = page.getByRole("button", { name: "Skills and rules", exact: true })
  await open.click()
  // The isolated harness explicitly disables project config. Its AGENTS.md must stay out.
  await expect(page.locator(".lite-rules ol")).toBeVisible()
  await expect(page.locator(".lite-rules ol code")).not.toContainText([path.join(project.worktree, "AGENTS.md")])
  await page.getByLabel("Add local skill directory").fill(library)
  await page.getByRole("button", { name: "Add directory" }).click()
  await expect(page.getByText("Skills found in the new directory: 1.")).toBeVisible()
  await page.reload()
  await open.click()
  await expect(page.locator(".lite-rules ul").getByText(library, { exact: true })).toBeVisible()
})

test("the composer works with model discovery blocked and reopening a run preserves the reply", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Lite streaming" })).data!
  const requests: string[] = []
  page.on("request", (req) => requests.push(new URL(req.url()).pathname))
  await page.route("**/config/providers*", (route) => route.abort())
  await page.route("**/provider?*", (route) => route.abort())
  await page.goto(`/lite?project=${project.id}&session=new`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  await field.fill("Please reply with E2E_OK_3104")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const reply = page.getByTestId("lite-transcript").getByText("E2E_OK_3104", { exact: true })
  await expect(reply).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId("lite-status")).toHaveText("Completed")
  await page.reload()
  await expect(reply).toBeVisible()
  expect(requests.filter((p) => p.includes("/api/repo") || p === "/config/providers")).toEqual([])
  expect(requests.filter((p) => p.endsWith("/runtime/prompt"))).toHaveLength(1)
  await page.screenshot({ path: info.outputPath("lite-dialogue.png") })
})

test("worker history loads only when its row opens", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Lite workers" })).data!
  const sdk = createSdk(project.worktree)
  const parent = (await sdk.session.create({ title: "Parallel run" })).data!
  const ids: string[] = []
  for (let i = 0; i < 6; i++) {
    const child = (await sdk.session.create({ parentID: parent.id, title: `Worker ${i + 1}` })).data!
    ids.push(child.id)
  }
  const urls: string[] = []
  page.on("request", (req) => urls.push(new URL(req.url()).pathname))
  const histories = () => urls.filter((p) => ids.some((id) => p === "/session/" + id + "/message"))
  await page.goto(`/lite?project=${project.id}&session=${parent.id}`)
  await expect(page.getByTestId("lite-child")).toHaveCount(6)
  expect(histories()).toEqual([])
  await page.getByRole("button", { name: /Worker 1$/ }).click()
  await expect.poll(histories).toEqual(["/session/" + ids[0] + "/message"])
})

test("project Markdown resolves inline PNG and PDF previews reach the third page", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Lite reports" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "報告與圖表" })).data!
  const reports = path.join(project.worktree, "reports")
  await mkdir(path.join(reports, "figures"), { recursive: true })
  const repo = fileURLToPath(new URL("../../../", import.meta.url))
  await copyFile(path.join(repo, "backend/cli/test/fixture/paper/figure.png"), path.join(reports, "figures", "a b.png"))
  const pdf = path.join(reports, "Conference template.pdf")
  await copyFile(
    path.join(repo, "backend/cli/skills/core/ml-paper-writing/assets/templates/icml2026/example_paper.pdf"),
    pdf,
  )
  await writeFile(
    path.join(reports, "summary.md"),
    `# Observation report\n\n![Sample plot](./figures/a%20b.png)\n\n[Read the PDF](${pathToFileURL(pdf).pathname})\n`,
  )
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("button", { name: "Files", exact: true }).click()
  await page.getByRole("button", { name: "reports", exact: true }).click()
  await page.getByRole("button", { name: "summary.md", exact: true }).click()
  const plot = page.getByRole("img", { name: "Sample plot" })
  await expect.poll(() => plot.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  expect(new URL((await plot.getAttribute("src")) ?? "", page.url()).searchParams.get("path")).toBe(
    "reports/figures/a b.png",
  )
  await page.screenshot({ path: info.outputPath("lite-markdown.png") })
  await page.getByText("Read the PDF", { exact: true }).click()
  const viewer = page.getByRole("complementary", { name: "Files", exact: true })
  const body = viewer.locator('[data-slot="pdf-body"]')
  await expect(viewer.getByRole("heading", { name: path.basename(pdf) })).toBeVisible()
  const gap = () =>
    body.evaluate((el) =>
      Math.round(el.closest("aside")!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom),
    )
  for (const viewport of [
    { width: 1859, height: 1024 },
    { width: 390, height: 750 },
  ]) {
    await page.setViewportSize(viewport)
    await expect.poll(gap).toBeLessThanOrEqual(18)
    expect(await gap()).toBeGreaterThanOrEqual(0)
  }
  await page.setViewportSize({ width: 1600, height: 950 })
  await expect(viewer).not.toContainText(project.worktree)
  await expect(viewer).not.toContainText("raw?path=")
  expect(
    await viewer.locator("[title]").evaluateAll((els) => els.map((el) => el.getAttribute("title")).join(" ")),
  ).not.toMatch(/\/file\/raw|raw\?path=|%2F/i)
  const next = page.getByRole("button", { name: "Next page" })
  await expect(next).toBeEnabled()
  await next.click()
  await expect(page.locator(".pdf-viewer-page-status strong")).toHaveText("2")
  await next.click()
  await expect(page.locator(".pdf-viewer-page-status strong")).toHaveText("3")
  await expect(page.getByLabel("Rendered PDF page 3", { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath("lite-pdf.png") })
  const downloadEvent = page.waitForEvent("download")
  await viewer.getByRole("button", { name: "Download", exact: true }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe(path.basename(pdf))
  const saved = info.outputPath(download.suggestedFilename())
  await download.saveAs(saved)
  expect(await readFile(saved)).toEqual(await readFile(pdf))
  await expect(next).toBeVisible()
})
