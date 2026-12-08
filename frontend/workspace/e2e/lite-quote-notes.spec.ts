import type { Locator } from "@playwright/test"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

async function selectWords(line: Locator, words: string) {
  await line.scrollIntoViewIfNeeded()
  const points = await line.evaluate((element, words) => {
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

test("collect notes from two selected replies and deliver one editable message", async ({ page }, info) => {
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
  const note = editor.getByRole("textbox", { name: "Note", exact: true })
  const save = editor.getByRole("button", { name: "Add to draft", exact: true })
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  const opening = "Please revise both points."
  await field.fill(opening)
  await selectWords(transcript.getByText(messages[0].content), "measure")
  await expect(add).toBeHidden()
  const first = "ten complete swings"
  await selectWords(transcript.getByText(messages[1].content), first)
  await add.click()
  await expect(save).toBeDisabled()
  await note.fill("How many trials did we time?")
  await save.click()
  const firstDraft = opening + "\n\n> ten complete swings\n\nHow many trials did we time?"
  await expect(field).toHaveValue(firstDraft)
  const second = "1.8 seconds"
  const secondPassage = transcript.getByText(second, { exact: true })
  await selectWords(secondPassage, second)
  await add.click()
  await note.fill("Please give the uncertainty.")
  await page.screenshot({ path: info.outputPath("lite-quote-notes.png") })
  await save.click()
  const combined = firstDraft + "\n\n> 1.8 seconds\n\nPlease give the uncertainty."
  await expect(field).toHaveValue(combined)

  await page.setViewportSize({ width: 375, height: 812 })
  await selectWords(secondPassage, second)
  await expect(add).toBeInViewport()
  await add.click()
  await note.fill("Discard this comment")
  await expect(save).toBeInViewport()
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(field).toHaveValue(combined)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("button", { name: other.title, exact: true }).click()
  await expect(field).toHaveValue("")
  await page.getByRole("button", { name: title, exact: true }).click()
  await expect(field).toHaveValue(combined)
  expect(requests).toEqual([])
  const edited = combined.replace("give the uncertainty", "include the measurement uncertainty")
  await field.fill(edited)
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(transcript.getByRole("article", { name: "Your message" })).toHaveCount(3)
  await expect(transcript.getByText("E2E reply", { exact: true })).toBeVisible()
  expect(requests).toEqual([edited])
  const history = (await sdk.session.messages({ sessionID: data.sessionID }, { throwOnError: true })).data
  const sent = history
    .filter((row) => row.info.role === "user")
    .flatMap((row) => row.parts.flatMap((p) => (p.type === "text" && !p.synthetic && !p.ignored ? [p.text] : [])))
  expect(sent).toEqual([messages[0].content, messages[2].content, edited])
})
