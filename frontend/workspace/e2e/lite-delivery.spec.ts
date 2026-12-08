import { execFileSync } from "node:child_process"
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { test, expect } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses an isolated managed project and test model.")
})

test("typing while project and history requests are pending preserves the first draft", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Lite typing" })).data!
  const sdk = createSdk(project.worktree)
  await sdk.session.create({ title: "Existing conversation" })
  const projects = Promise.withResolvers<void>()
  const history = Promise.withResolvers<void>()
  await page.route(/\/project(?:\?|$)/, async (route) => {
    await projects.promise
    await route.continue()
  })
  await page.route(/\/session\?[^/]*roots=/, async (route) => {
    await history.promise
    await route.continue()
  })
  await page.goto(`/lite?project=${project.id}`, { waitUntil: "domcontentloaded" })
  const input = page.getByRole("textbox", { name: "Message" })
  const send = page.getByRole("button", { name: "Send", exact: true })
  await input.fill("typed before project was ready")
  await expect(send).toBeDisabled()
  projects.resolve()
  await expect(page.getByRole("combobox", { name: "Choose project" })).toHaveValue(project.id)
  await expect(input).toHaveValue("typed before project was ready")
  await input.fill("typed before history was ready")
  await expect(send).toBeDisabled()
  history.resolve()
  await expect(page.getByRole("heading", { name: "Existing conversation" })).toBeVisible()
  await expect(input).toHaveValue("typed before history was ready")
  await expect(send).toBeEnabled()
})

test("retrying after an accepted response is lost uses the same request and one run", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Lite retry" })).data!
  const requests: { sessionID: string; requestID: string }[] = []
  await page.route("**/runtime/prompt", async (route) => {
    const body = route.request().postDataJSON()
    requests.push({ sessionID: body.sessionID, requestID: body.requestID })
    if (requests.length === 1) {
      const accepted = await route.fetch()
      expect(accepted.status()).toBe(202)
      await route.abort("connectionfailed")
    } else await route.continue()
  })
  await page.goto(`/lite?project=${project.id}&session=new`)
  const field = page.getByRole("textbox", { name: "Message" })
  await field.fill("Please reply with E2E_OK_5381")
  const send = page.getByRole("button", { name: "Send", exact: true })
  await send.click()
  await expect(page.getByTestId("lite-transcript").getByText("E2E_OK_5381", { exact: true })).toBeVisible()
  await page.reload()
  await expect(field).toHaveValue("Please reply with E2E_OK_5381")
  await send.click()
  await expect.poll(() => requests.length).toBe(2)
  expect(requests[0]).toEqual(requests[1])
  const sdk = createSdk(project.worktree)
  const receipt = (await sdk.runtime.snapshot({ sessionID: requests[0].sessionID })).data!
  expect(receipt.runs).toHaveLength(1)
})

test("a linked git folder renders Markdown and its images before starting a session", async ({ page }) => {
  const folder = await mkdtemp(path.join(tmpdir(), "lite-reader-"))
  try {
    execFileSync("git", ["init", "--quiet", folder])
    await writeFile(path.join(folder, "linked.md"), "# Linked report\n\n![Linked plot](./figure.png)\n")
    const picture = fileURLToPath(new URL("../../../backend/cli/test/fixture/paper/figure.png", import.meta.url))
    await copyFile(picture, path.join(folder, "figure.png"))
    const project = (
      await createSdk().global.project.create({ name: "Linked manuscript", sources: [{ path: folder }] })
    ).data!
    await page.goto(`/lite?project=${project.id}&session=new`)
    await page.getByRole("button", { name: "Files", exact: true }).click()
    await page.getByRole("combobox", { name: "Linked folder" }).selectOption(folder)
    await page.getByRole("button", { name: "linked.md", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Linked report" })).toBeVisible()
    const img = page.getByRole("img", { name: "Linked plot" })
    await expect.poll(() => img.evaluate((node) => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    expect(new URL((await img.getAttribute("src")) ?? "", page.url()).searchParams.get("path")).toBe(
      path.join(folder, "figure.png"),
    )
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("browser Back and Forward restore the conversation and unsent drafts", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "History" })).data!
  const sdk = createSdk(project.worktree)
  const a = (await sdk.session.create({ title: "First conversation" })).data!
  const b = (await sdk.session.create({ title: "Second conversation" })).data!
  await page.goto(`/lite?project=${project.id}&session=${a.id}`)
  const input = page.getByRole("textbox", { name: "Message" })
  await expect(page.getByRole("heading", { name: "First conversation" })).toBeVisible()
  await input.fill("draft in first")
  await page.getByRole("button", { name: "Second conversation", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(b.id))
  await input.fill("draft in second")
  await page.goBack()
  await expect(page.getByRole("heading", { name: "First conversation" })).toBeVisible()
  await expect(input).toHaveValue("draft in first")
  await page.goForward()
  await expect(page.getByRole("heading", { name: "Second conversation" })).toBeVisible()
  await expect(input).toHaveValue("draft in second")
})

test("losing a snapshot after a successful submit does not restore an already delivered draft", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Acceptance receipt" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Successful submit" })).data!
  let failSnapshot = false,
    failed = false
  let firstSnapshot = true
  await page.route("**/runtime/prompt", async (route) => {
    const response = await route.fetch()
    expect(response.status()).toBe(202)
    failSnapshot = true
    await route.fulfill({ response })
  })
  await page.route("**/runtime/snapshot?*", async (route) => {
    if (firstSnapshot) {
      firstSnapshot = false
      await route.abort("connectionfailed")
    } else if (failSnapshot && !failed) {
      failed = true
      await route.abort("connectionfailed")
    } else await route.continue()
  })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const input = page.getByRole("textbox", { name: "Message" })
  await input.fill("Please reply with E2E_OK_5382")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect.poll(() => failed).toBe(true)
  await expect(page.getByTestId("lite-transcript").getByText("E2E_OK_5382", { exact: true })).toBeVisible()
  await expect(input).toHaveValue("")
  await expect(page.getByTestId("lite-status")).toHaveText("Completed")
})

test("a pending question remains accessible on reload and the user can stop the run", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Waiting for an answer" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Approval" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("textbox", { name: "Message" }).fill("E2E_TOOL_QUESTION_lite_reopen")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const pending = page.getByTestId("lite-question")
  await expect(pending).toBeVisible({ timeout: 20000 })
  await page.reload()
  await expect(pending).toBeVisible()
  await expect(pending.getByRole("button", { name: "Skip question" })).toBeEnabled()
  await page.getByRole("button", { name: "Stop", exact: true }).click()
  await expect(page.getByTestId("lite-status")).toHaveText("Stopped", { timeout: 20000 })
  await expect(pending).toHaveCount(0)
  const data = (await sdk.runtime.snapshot({ sessionID: session.id })).data!
  expect(data.runs[0].state).toBe("cancelled")
})
