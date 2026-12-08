import type { Locator, Page } from "@playwright/test"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

async function selectWords(line: Locator, words: string) {
  const points = await line.evaluate((element, words) => {
    element.scrollIntoView({ block: "nearest", inline: "nearest" })
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const start = node.textContent?.indexOf(words) ?? -1
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + words.length)
      const rect = range.getBoundingClientRect()
      return { from: rect.left + 0.5, to: rect.right - 0.5, y: rect.top + rect.height / 2 }
    }
    throw new Error("Passage missing: " + words)
  }, words)
  const mouse = line.page().mouse
  await mouse.move(points.from, points.y)
  await mouse.down()
  await mouse.move(points.to, points.y, { steps: 10 })
  await mouse.up()
  await expect.poll(() => line.page().evaluate(() => getSelection()?.toString())).toBe(words)
}

async function addNote(page: Page, line: Locator, quote: string, comment: string) {
  await selectWords(line, quote)
  await page.getByRole("button", { name: "Add note", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "Add note", exact: true })
  const save = editor.getByRole("button", { name: "Save note", exact: true })
  await expect(save).toBeDisabled()
  await editor.getByRole("textbox", { name: "Note", exact: true }).fill(comment)
  await save.click()
}

test("collect notes above the compact composer, edit them and send them together", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates a disposable research conversation.")
  const project = (await createSdk().global.project.create({ name: "Pendulum lab" })).data!
  const sdk = createSdk(project.worktree)
  const title = "Review the pendulum measurements"
  const messages = [
    { role: "user", content: "How did we measure the period?" },
    { role: "assistant", content: "We timed ten complete swings using a stopwatch." },
    { role: "user", content: "What did the trials show?" },
    { role: "assistant", content: "The average was **1.8 seconds** per swing." },
  ]
  const { data } = await sdk.session.importClaudeScience(
    { transcript: new File([JSON.stringify({ title, messages })], "measurements.json", { type: "application/json" }) },
    { throwOnError: true, headers: { "x-openscience-project": project.id } },
  )
  const other = (await sdk.session.create({ title: "Separate experiment" })).data!
  const requests: string[] = []
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/runtime/prompt")
      requests.push(req.postDataJSON().parts[0].text)
  })
  await page.goto(`/lite?project=${project.id}&session=${data.sessionID}`)
  const transcript = page.getByTestId("lite-transcript")
  const add = page.getByRole("button", { name: "Add note", exact: true })
  const editor = page.getByRole("dialog", { name: "Add note", exact: true })
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  const badge = page.getByRole("button", { name: /^Notes \(\d+\)$/ })
  const notes = page.getByRole("dialog", { name: "Notes", exact: true })
  const opening = "Please revise both points."
  await field.fill(opening)
  const height = await field.evaluate((el) => el.getBoundingClientRect().height)
  await expect(badge).toBeHidden()
  await selectWords(transcript.getByText(messages[0].content), "measure")
  await expect(add).toBeHidden()
  const first = "ten complete swings"
  await addNote(page, transcript.getByText(messages[1].content), first, "How many trials did we time?")
  await expect(badge).toHaveAccessibleName("Notes (1)")
  const second = "1.8 seconds"
  const secondPassage = transcript.getByText(second, { exact: true })
  await addNote(page, secondPassage, second, "Please give the uncertainty.")
  await expect(badge).toHaveAccessibleName("Notes (2)")
  await expect(field).toHaveValue(opening)
  await expect(notes).toBeHidden()
  expect(await field.evaluate((el) => el.getBoundingClientRect().height)).toBe(height)
  const closed = (await field.boundingBox())!
  const icon = (await badge.boundingBox())!
  expect(icon.y + icon.height).toBeLessThanOrEqual(closed.y)
  await page.screenshot({ path: info.outputPath("lite-quote-notes.png") })
  await badge.click()
  await expect(notes.getByText(first, { exact: true })).toBeVisible()
  await expect(notes.getByText(second, { exact: true })).toBeVisible()
  const revised = "Please include the measurement uncertainty."
  await notes.getByRole("textbox", { name: "Comment 2" }).fill(revised)
  expect(await field.boundingBox()).toEqual(closed)
  await page.screenshot({ path: info.outputPath("lite-quote-notes-open.png") })
  await page.keyboard.press("Escape")
  await expect(badge).toBeFocused()

  await page.setViewportSize({ width: 375, height: 812 })
  await badge.click()
  await expect(notes.getByRole("textbox", { name: "Comment 2" })).toBeInViewport()
  await expect(notes.getByRole("textbox", { name: "Comment 2" })).toHaveValue(revised)
  await notes.getByRole("button", { name: "Close notes" }).click()
  await selectWords(secondPassage, second)
  await expect(add).toBeInViewport()
  await add.click()
  await editor.getByRole("textbox", { name: "Note", exact: true }).fill("Discard this comment")
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(badge).toHaveAccessibleName("Notes (2)")
  await addNote(page, secondPassage, second, "Remove this note.")
  await badge.click()
  await notes.getByRole("button", { name: "Remove note 3" }).click()
  await expect(badge).toHaveAccessibleName("Notes (2)")
  await field.click()
  await expect(notes).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("button", { name: other.title, exact: true }).click()
  await expect(field).toHaveValue("")
  await expect(badge).toBeHidden()
  await page.getByRole("button", { name: title, exact: true }).click()
  await expect(field).toHaveValue(opening)
  await expect(badge).toHaveAccessibleName("Notes (2)")
  expect(requests).toEqual([])
  const edited = opening + "\n\n> ten complete swings\n\nHow many trials did we time?\n\n> 1.8 seconds\n\n" + revised
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(transcript.getByRole("article", { name: "Your message" })).toHaveCount(3)
  await expect(transcript.getByText("E2E reply", { exact: true })).toBeVisible()
  expect(requests).toEqual([edited])
  await expect(badge).toBeHidden()
  await expect(field).toHaveValue("")
  const history = (await sdk.session.messages({ sessionID: data.sessionID }, { throwOnError: true })).data
  const sent = history
    .filter((row) => row.info.role === "user")
    .flatMap((row) => row.parts.flatMap((p) => (p.type === "text" && !p.synthetic && !p.ignored ? [p.text] : [])))
  expect(sent).toEqual([messages[0].content, messages[2].content, edited])
})

test("a notes-only message retries once and retains notes added during delivery", async ({ page }) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses the isolated streaming provider.")
  const project = (await createSdk().global.project.create({ name: "Notes delivery" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Check a sample" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  const send = page.getByRole("button", { name: "Send", exact: true })
  await field.fill("Return the sample label E2E_OK_61742.")
  await send.click()
  const result = "E2E_OK_61742"
  const passage = page
    .getByRole("article", { name: "Assistant reply" })
    .locator(".lite-md")
    .getByText(result, { exact: true })
    .first()
  await expect(passage).toBeVisible()
  await expect(page.getByTestId("lite-status")).toHaveText("Completed")

  const ids: string[] = []
  const accepted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const original = "Check this sample ID."
  await page.route("**/runtime/prompt", async (route) => {
    const body = route.request().postDataJSON()
    expect(body.parts[0].text).toBe("> " + result + "\n\n" + original)
    ids.push(body.requestID)
    const response = await route.fetch()
    expect(response.status()).toBe(202)
    if (ids.length === 1) return route.abort("connectionfailed")
    accepted.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  const badge = page.getByRole("button", { name: /^Notes \(\d+\)$/ })
  const notes = page.getByRole("dialog", { name: "Notes", exact: true })
  await addNote(page, passage, result, original)
  await expect(field).toHaveValue("")
  await expect(send).toBeEnabled()
  await send.click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.getByRole("article", { name: "Assistant reply" }).getByText(result, { exact: true })).toHaveCount(2)
  await page.reload()
  await expect(field).toHaveValue("")
  await expect(badge).toHaveAccessibleName("Notes (1)")
  await badge.click()
  await expect(notes.getByRole("textbox", { name: "Comment 1" })).toHaveValue(original)
  await page.keyboard.press("Escape")
  const next = "Compare with the next batch."
  try {
    await send.click()
    await accepted.promise
    await addNote(page, passage, result, next)
    await field.fill("For the next turn.")
    await expect(badge).toHaveAccessibleName("Notes (2)")
  } finally {
    release.resolve()
  }
  await expect(badge).toHaveAccessibleName("Notes (1)")
  await expect(field).toHaveValue("For the next turn.")
  expect(ids).toHaveLength(2)
  expect(ids[1]).toBe(ids[0])
  await badge.click()
  await expect(notes.getByRole("textbox", { name: "Comment 1" })).toHaveValue(next)
  await notes.getByRole("button", { name: "Remove note 1" }).click()
  await expect(badge).toBeHidden()
  await expect(field).toBeFocused()
})
