import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

async function actions(page: Page, title: string) {
  await page.getByRole("button", { name: title, exact: true }).hover()
  await page.getByRole("button", { name: "Actions for " + title, exact: true }).click()
}

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Changes only disposable conversations.")
})

test("archive a background conversation and restore its history, then cancel and confirm permanent deletion", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Pendulum lab" })).data!
  const sdk = createSdk(project.worktree)
  const current = (await sdk.session.create({ title: "Timing experiment" })).data!
  const target = (await sdk.session.create({ title: "Pendulum notebook" })).data!
  const evidence = "We timed ten swings in each trial."
  await sdk.session.prompt(
    { sessionID: target.id, noReply: true, parts: [{ type: "text", text: evidence }] },
    { throwOnError: true },
  )
  await page.goto(`/lite?project=${project.id}&session=${current.id}`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  await field.fill("Compare the trials.")
  await actions(page, target.title)
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("button", { name: "Delete conversation", exact: true })).toBeVisible()
  await page.screenshot({ animations: "disabled", path: info.outputPath("lite-conversation-actions.png") })
  await dialog.getByRole("button", { name: "Archive conversation", exact: true }).click()
  await expect(page.getByRole("button", { name: target.title, exact: true })).toBeHidden()
  await expect(field).toHaveValue("Compare the trials.")
  await expect(page).toHaveURL(new RegExp(current.id))
  await expect
    .poll(async () => (await sdk.session.get({ sessionID: target.id })).data?.time.archived)
    .toBeGreaterThan(0)
  await page.reload()
  await page.getByRole("button", { name: "Archived conversations", exact: true }).click()
  await page.getByRole("button", { name: "Actions for " + target.title, exact: true }).click()
  await page.getByRole("button", { name: "Restore conversation", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(target.id))
  await expect(page.getByTestId("lite-transcript").getByText(evidence, { exact: true })).toBeVisible()
  await actions(page, target.title)
  await dialog.getByRole("button", { name: "Delete conversation", exact: true }).click()
  await expect(dialog).toContainText(target.title)
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toBeHidden()
  expect((await sdk.session.get({ sessionID: target.id })).data?.id).toBe(target.id)
  await actions(page, target.title)
  await dialog.getByRole("button", { name: "Delete conversation", exact: true }).click()
  await dialog.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page).not.toHaveURL(new RegExp(target.id))
  await expect
    .poll(async () => (await sdk.session.get({ sessionID: target.id }, { throwOnError: false })).response.status)
    .toBe(404)
  expect((await sdk.session.get({ sessionID: current.id })).data?.id).toBe(current.id)
})

test("archive and restore a conversation with a pending question from touch navigation", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Lab notes" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Mobile notebook" })).data!
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("E2E_TOOL_QUESTION_archive_restore")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const question = page.getByTestId("lite-question")
  await expect(question).toBeVisible({ timeout: 20000 })
  await page.getByRole("button", { name: "Open navigation" }).click()
  await page.getByRole("button", { name: "Actions for " + session.title }).click()
  await page.getByRole("button", { name: "Archive conversation", exact: true }).click()
  await expect(page).not.toHaveURL(new RegExp(session.id))
  if (await page.getByRole("button", { name: "Open navigation" }).isVisible())
    await page.getByRole("button", { name: "Open navigation" }).click()
  await page.getByRole("button", { name: "Archived conversations", exact: true }).click()
  await page.getByRole("button", { name: "Actions for " + session.title }).click()
  await page.getByRole("button", { name: "Restore conversation", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(session.id))
  await question.getByRole("button", { name: "Skip question" }).click()
  await expect(question).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
