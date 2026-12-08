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
  const other = (await sdk.session.create({ title: "Separate experiment" })).data!
  await sdk.session.prompt(
    {
      sessionID: parent.id,
      noReply: true,
      parts: [{ type: "text", text: Array.from({ length: 60 }, (_, i) => `Observation ${i + 1}`).join("\n") }],
    },
    { throwOnError: true },
  )
  const ids: string[] = []
  for (let i = 0; i < 6; i++) {
    const child = (await sdk.session.create({ parentID: parent.id, title: `Worker ${i + 1}` })).data!
    ids.push(child.id)
  }
  const urls: string[] = []
  page.on("request", (req) => urls.push(new URL(req.url()).pathname))
  const histories = () => urls.filter((p) => ids.some((id) => p === "/session/" + id + "/message"))
  await page.goto(`/lite?project=${project.id}&session=${parent.id}`)
  const workers = page.getByRole("main").locator("header").getByRole("button", { name: "Workers", exact: true })
  const popover = page.getByRole("dialog", { name: "Workers", exact: true })
  const transcript = page.getByTestId("lite-transcript")
  await expect(workers).toBeVisible()
  await expect(popover).toBeHidden()
  await expect(transcript.getByTestId("lite-child")).toHaveCount(0)
  await page.getByRole("button", { name: "Files", exact: true }).click()
  const files = page.getByRole("complementary", { name: "Files", exact: true })
  await expect(transcript.getByText(/Observation 60/)).toBeVisible()
  const scroll = page.locator(".lite-scroll")
  await scroll.evaluate((el) => {
    el.scrollTop = 120
  })
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(120)
  await workers.click()
  await expect(popover.getByTestId("lite-child")).toHaveCount(6)
  await expect(files).toBeVisible()
  expect(histories()).toEqual([])
  await popover.getByRole("button", { name: /Worker 1$/ }).click()
  await expect.poll(histories).toEqual(["/session/" + ids[0] + "/message"])
  await page.keyboard.press("Escape")
  await expect(popover).toBeHidden()
  await expect(workers).toBeFocused()
  await expect(files).toBeVisible()
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(120)
  await files.getByRole("button", { name: "Close panel" }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await workers.click()
  await expect(popover.getByRole("button", { name: /Worker 6$/ })).toBeInViewport()
  await page.getByRole("textbox", { name: "Message", exact: true }).click()
  await expect(popover).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("button", { name: other.title, exact: true }).click()
  await expect(page.getByRole("heading", { name: other.title, exact: true })).toBeVisible()
  await workers.click()
  await expect(popover).toBeVisible()
  await expect(popover.getByTestId("lite-child")).toHaveCount(0)
})

test("project Markdown resolves inline PNG and PDF previews reach the third page", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Lite reports" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Review the conference manuscript and figure captions" })).data!
  await sdk.session.prompt(
    {
      sessionID: session.id,
      noReply: true,
      parts: [{ type: "text", text: "Open the manuscript so I can compare the figure captions on page 3." }],
    },
    { throwOnError: true },
  )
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
  const title = page.getByRole("main").locator("header").getByRole("heading", { name: session.title, exact: true })
  await expect(title).toHaveAttribute("title", session.title)
  const access = page.locator("form").getByRole("combobox", { name: "Project access" })
  await expect(access).toBeEnabled()
  await access.selectOption("full")
  await expect(access).toHaveValue("full")
  await expect(page.locator(".lite-access-value")).toHaveText("YOLO")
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
  const header = viewer.locator("header").filter({ hasText: path.basename(pdf) })
  const name = header.getByRole("heading", { name: path.basename(pdf) })
  const footer = viewer.locator("footer")
  const next = footer.getByRole("button", { name: "Next page" })
  await expect(name).toBeVisible()
  await expect(next).toBeEnabled()
  for (const viewport of [
    { width: 1859, height: 1024 },
    { width: 390, height: 750 },
  ]) {
    await page.setViewportSize(viewport)
    await expect(async () => {
      const bar = (await header.boundingBox())!
      for (const control of [
        name,
        header.getByRole("button", { name: /Files/i }),
        header.getByRole("button", { name: "Download" }),
        header.getByRole("button", { name: "Close panel" }),
      ]) {
        const box = (await control.boundingBox())!
        expect(Math.abs(box.y + box.height / 2 - (bar.y + bar.height / 2))).toBeLessThan(3)
        expect(box.x).toBeGreaterThanOrEqual(bar.x)
        expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width + 1)
      }
      const pages = (await body.boundingBox())!
      const bottom = (await footer.boundingBox())!
      expect(pages.y - bar.y - bar.height).toBeLessThanOrEqual(16)
      expect(Math.abs(pages.y + pages.height - bottom.y)).toBeLessThanOrEqual(1)
      expect(viewport.height - bottom.y - bottom.height).toBeLessThanOrEqual(18)
    }).toPass({ timeout: 3000 })
  }
  await page.setViewportSize({ width: 1600, height: 950 })
  await expect(viewer).not.toContainText(project.worktree)
  await expect(viewer).not.toContainText("raw?path=")
  expect(
    await viewer.locator("[title]").evaluateAll((els) => els.map((el) => el.getAttribute("title")).join(" ")),
  ).not.toMatch(/\/file\/raw|raw\?path=|%2F/i)
  await footer.getByRole("button", { name: "Zoom in" }).click()
  await footer.getByRole("button", { name: "Fit page width", exact: true }).click()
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
  await header.getByRole("button", { name: /Files/i }).click()
  await expect(viewer.getByRole("button", { name: path.basename(pdf), exact: true })).toBeVisible()
  await viewer.getByRole("button", { name: "Close panel" }).click()
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(title).toBeVisible()
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect(title).toHaveAttribute("title", session.title)
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeInViewport()
})
