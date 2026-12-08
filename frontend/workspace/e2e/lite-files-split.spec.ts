import { writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("Files and the conversation resize together and remember their split", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates a disposable calibration project.")
  const project = (await createSdk().global.project.create({ name: "Instrument calibration" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Compare calibration readings" })).data!
  await writeFile(
    path.join(project.worktree, "observations.md"),
    "# Calibration observations\n\n| Sample | Reading | Reference |\n| --- | ---: | ---: |\n| A | 1.01 | 1.00 |\n| B | 1.99 | 2.00 |\n| C | 3.02 | 3.00 |\n\nAll readings are in volts.",
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const open = page.getByRole("button", { name: "Files", exact: true })
  const viewer = page.getByRole("complementary", { name: "Files", exact: true })
  const main = page.getByRole("main")
  const handle = page.getByRole("separator", { name: "Resize conversation and files" })
  const filesWidth = () => viewer.evaluate((el) => el.getBoundingClientRect().width)
  const chatWidth = () => main.evaluate((el) => el.getBoundingClientRect().width)
  const share = async () => {
    const files = await filesWidth()
    return files / (files + (await chatWidth()))
  }

  await open.click()
  await viewer.getByRole("button", { name: "observations.md" }).click()
  await expect(viewer.getByRole("heading", { name: "Calibration observations" })).toBeVisible()
  await expect(handle).toBeVisible()
  const initial = await filesWidth()
  const chat = await chatWidth()
  const bounds = (await handle.boundingBox())!
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 190, y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(filesWidth).toBe(initial + 190)
  await expect.poll(chatWidth).toBe(chat - 190)
  const preferred = await share()
  await page.getByRole("textbox", { name: "Message" }).fill("Compare each reading with its reference.")
  await page.screenshot({ path: info.outputPath("lite-files-split.png") })

  await page.setViewportSize({ width: 1200, height: 800 })
  await expect.poll(share).toBeCloseTo(preferred, 2)
  await page.reload()
  await open.click()
  await expect.poll(share).toBeCloseTo(preferred, 2)
  await page.setViewportSize({ width: 820, height: 800 })
  await expect.poll(chatWidth).toBeGreaterThanOrEqual(420)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(share).toBeCloseTo(preferred, 2)

  await handle.focus()
  await handle.press("Home")
  await expect.poll(filesWidth).toBe(320)
  await handle.press("ArrowLeft")
  await expect.poll(filesWidth).toBe(336)
  await handle.press("End")
  await expect.poll(chatWidth).toBe(420)
  await handle.dblclick()
  await expect.poll(filesWidth).toBe(initial)
  await page.setViewportSize({ width: 700, height: 800 })
  await expect(handle).toBeHidden()
  await expect.poll(filesWidth).toBe(700)
  await viewer.getByRole("button", { name: "Close panel" }).click()
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible()
})
