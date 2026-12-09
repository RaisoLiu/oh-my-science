import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

const badge = new URL("../public/web-app-manifest-192x192.png", import.meta.url)
const csv = Buffer.from("trial,seconds\n1,1.82\n2,1.79\n")

test.beforeEach(() => {
  test.skip(
    process.env.OPENSCIENCE_E2E_MODE !== "isolated",
    "Creates disposable conversations and sends to a local model.",
  )
})

test("pick and drop files, send actual image and text to the model and download the saved CSV", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Calibration lab" })).data!
  const session = (await createSdk(project.worktree).session.create({ title: "Review the lab files" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  await field.fill("Check that you received the badge and its caption.")
  const picker = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Attach files", exact: true }).click()
  await (
    await picker
  ).setFiles([
    { name: "orion-badge.png", mimeType: "image/png", buffer: await readFile(badge) },
    { name: "readings.csv", mimeType: "text/csv", buffer: csv },
    { name: "scratch.md", mimeType: "text/markdown", buffer: Buffer.from("# Scratchpad") },
  ])
  const attachments = page.getByRole("list", { name: "Attachments", exact: true })
  await attachments.getByRole("button", { name: "Remove scratch.md" }).click()
  const drop = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(["Orion calibration caption"], "caption.txt", { type: "text/plain" }))
    return transfer
  })
  await field.dispatchEvent("drop", { dataTransfer: drop })
  await drop.dispose()
  await expect(attachments.getByRole("listitem")).toHaveCount(3)
  await expect
    .poll(() => attachments.getByAltText("orion-badge.png").evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBe(192)
  await page.screenshot({ path: info.outputPath("lite-composer-attachments.png") })
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const transcript = page.getByTestId("lite-transcript")
  await expect(
    transcript.getByText("Received the PNG and the Orion calibration caption.", { exact: true }),
  ).toBeVisible({ timeout: 30000 })
  await expect(attachments).toBeHidden()
  await page.reload()
  const saved = transcript.getByRole("list", { name: "Message attachments" })
  await expect(saved.getByRole("listitem")).toHaveCount(3)
  await expect(saved.getByRole("img", { name: "orion-badge.png" })).toBeVisible()
  const download = page.waitForEvent("download")
  await saved.getByRole("link", { name: "Download readings.csv" }).click()
  const result = await download
  expect(result.suggestedFilename()).toBe("readings.csv")
  expect(await readFile((await result.path())!)).toEqual(csv)
  await page.screenshot({ path: info.outputPath("lite-attachment-history.png") })
})

test("paste a screenshot into a new conversation and send it without typing", async ({ page, context }) => {
  const project = (await createSdk().global.project.create({ name: "Microscope notebook" })).data!
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.goto(`/lite?project=${project.id}&session=new`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  await field.focus()
  await page.evaluate(
    async (base64) => {
      const image = await (await fetch("data:image/png;base64," + base64)).blob()
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })])
    },
    (await readFile(badge)).toString("base64"),
  )
  await field.press("Control+v")
  await expect(page.getByRole("list", { name: "Attachments", exact: true }).getByRole("img")).toBeVisible()
  await expect(field).toHaveValue("")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page).toHaveURL(/session=ses_/)
  const saved = page.getByRole("list", { name: "Message attachments" })
  await expect(saved.getByRole("img")).toBeVisible()
  await page.reload()
  await expect(saved.getByRole("link", { name: /^Download .*\.png$/i })).toBeVisible()
})

test("recover the original attachment on reload and retry with the same request ID", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Recovery lab" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Retry the notebook upload" })).data!
  const bytes = Buffer.from("4,0\n".repeat(1_060_000))
  const ids: string[] = []
  const fileLengths: number[] = []
  await page.route("**/runtime/prompt", async (route) => {
    const request = route.request().postDataJSON()
    ids.push(request.requestID)
    fileLengths.push(
      Buffer.from(request.parts.find((p: { type: string }) => p.type === "file").url.split(",")[1], "base64").length,
    )
    if (ids.length === 1) await route.abort("connectionfailed")
    else await route.continue()
  })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByLabel("Files to attach").setInputFiles({ name: "timings.csv", mimeType: "text/csv", buffer: bytes })
  const send = page.getByRole("button", { name: "Send", exact: true })
  await send.click()
  await expect.poll(() => ids.length).toBe(1)
  await page.reload()
  await expect(page.getByRole("button", { name: "Remove timings.csv" })).toBeVisible()
  await send.click()
  await expect(page.getByRole("link", { name: "Download timings.csv" })).toBeVisible({ timeout: 30000 })
  expect(ids).toEqual([ids[0], ids[0]])
  expect(fileLengths).toEqual([bytes.length, bytes.length])
})

test("keep attachments with their conversation and show which file the composer could not attach", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Draft lab" })).data!
  const sdk = createSdk(project.worktree)
  const first = (await sdk.session.create({ title: "Draft with plot" })).data!
  const other = (await sdk.session.create({ title: "Separate analysis" })).data!
  await page.goto(`/lite?project=${project.id}&session=${first.id}`)
  await page.getByLabel("Files to attach").setInputFiles([
    { name: "measurement.PNG", mimeType: "application/octet-stream", buffer: await readFile(badge) },
    { name: "instrument.bin", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3]) },
  ])
  await expect(page.getByRole("alert")).toContainText("instrument.bin")
  const preview = page
    .getByRole("list", { name: "Attachments", exact: true })
    .getByRole("img", { name: "measurement.PNG" })
  await expect(preview).toBeVisible()
  await page.getByRole("button", { name: other.title, exact: true }).click()
  await expect(preview).toBeHidden()
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
  await page.getByRole("button", { name: first.title, exact: true }).click()
  await expect(preview).toBeVisible()
  await page.getByRole("button", { name: "Remove measurement.PNG", exact: true }).click()
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled()
})

test("upload a ZIP, reopen the conversation and download the original archive", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Pendulum lab" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Pendulum measurements" })).data!
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  await writer.add("trials/readings.csv", new TextReader(csv.toString()))
  const bytes = Buffer.from(await writer.close())
  const filename = "pendulum-trials.zip"

  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const picker = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Attach files", exact: true }).click()
  await (await picker).setFiles({ name: filename, mimeType: "application/x-zip-compressed", buffer: bytes })
  await expect(page.getByRole("button", { name: "Remove " + filename })).toBeVisible()
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const attachment = page
    .getByRole("list", { name: "Message attachments" })
    .getByRole("link", { name: "Download " + filename })
  await expect(attachment).toBeVisible()
  const { workspace } = (await sdk.session.filesystem.list({ sessionID: session.id })).data!
  const copies = (await readdir(workspace.scratchRoot)).filter((name) => name.endsWith(filename))
  expect(copies).toHaveLength(1)
  expect(await readFile(path.join(workspace.scratchRoot, copies[0]!))).toEqual(bytes)

  await page.reload()
  const download = page.waitForEvent("download")
  await attachment.click()
  const result = await download
  expect(result.suggestedFilename()).toBe(filename)
  expect(await readFile((await result.path())!)).toEqual(bytes)
  await page.screenshot({ path: info.outputPath("lite-zip-attachment.png") })
})
