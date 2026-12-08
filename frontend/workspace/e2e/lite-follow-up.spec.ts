import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses the isolated streaming provider.")
})

test("a follow-up joins the live text response after reload and the model answers it on the next step", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Live follow-ups" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Compare measurements" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const field = page.getByRole("textbox", { name: "Message" })
  const send = page.getByRole("button", { name: "Send", exact: true })
  const stop = page.getByRole("button", { name: "Stop", exact: true })
  const transcript = page.getByTestId("lite-transcript")
  const speed = page.getByTestId("lite-speed-meter")
  const receipt = () =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith("/runtime/prompt") &&
        response.request().method() === "POST" &&
        response.status() === 202,
    )
  await field.fill("E2E_STREAM_LITE Compare the measurements.")
  const first = receipt()
  await send.click()
  const { runID } = await (await first).json()
  await page.reload()
  await expect(stop).toBeEnabled()
  await expect(transcript).toContainText("Collecting measurements")
  const followUp = "Use the revised cutoff and include E2E_OK_2471."
  await field.fill(followUp)
  const second = receipt()
  await field.press("Enter")
  expect((await (await second).json()).runID).toBe(runID)
  await expect(field).toHaveValue("")
  await expect(transcript.getByText(followUp, { exact: true })).toBeVisible()
  const revised = transcript.locator('[data-role="assistant"]').filter({ hasText: "Revised result:" })
  await expect(revised).toBeVisible()
  await expect(speed).toHaveAttribute("data-kind", "estimate")
  await expect(page.locator(".lite-activity")).toContainText("Responding")
  await expect(stop).toBeEnabled()
  await page.screenshot({ path: info.outputPath("lite-running-follow-up.png") })
  await expect(revised).toContainText("Revised result: E2E_OK_2471")
  await expect(page.getByTestId("lite-status")).toHaveText("Completed")
  await expect(speed).toHaveAttribute("data-kind", "measured")
  const runs = (await sdk.runtime.snapshot({ sessionID: session.id })).data!.runs
  expect(runs.map((run) => run.runID)).toEqual([runID])
})

test("a lost follow-up receipt preserves new typing and retries the same message exactly once", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Follow-up delivery" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Accept a follow-up" })).data!
  const followUp = "Please add E2E_OK_8251."
  const accepted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const ids: string[] = []
  await page.route("**/runtime/prompt", async (route) => {
    const body = route.request().postDataJSON()
    if (body.parts[0].text !== followUp) return route.continue()
    ids.push(body.requestID)
    if (ids.length > 1) return route.continue()
    const res = await route.fetch()
    expect(res.status()).toBe(202)
    accepted.resolve()
    await release.promise
    await route.abort("connectionfailed")
  })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const field = page.getByRole("textbox", { name: "Message" })
  const send = page.getByRole("button", { name: "Send", exact: true })
  await field.fill("E2E_STREAM_LITE Start comparing the measurements.")
  await field.press("Enter")
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled()
  await field.fill(followUp)
  await send.click()
  try {
    await accepted.promise
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled()
    await field.fill("A new draft written during delivery")
  } finally {
    release.resolve()
  }
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(field).toHaveValue("A new draft written during delivery")
  await field.fill(followUp)
  await send.click()
  await expect(field).toHaveValue("")
  const history = page.getByTestId("lite-transcript")
  await expect(history.getByText(followUp, { exact: true })).toHaveCount(1)
  await expect(history.getByText("Revised result: E2E_OK_8251", { exact: true })).toBeVisible()
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBe(ids[1])
  expect((await sdk.runtime.snapshot({ sessionID: session.id })).data!.runs).toHaveLength(1)
})
