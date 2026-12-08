import { test, expect } from "./fixtures"
import { createSdk } from "./utils"

test("Lite shows thinking, streams the response, restores its measured rate and clears activity on cancel", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Requires the deterministic streaming model.")
  test.setTimeout(60_000)
  const project = (await createSdk().global.project.create({ name: "Response activity" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Streaming measurements" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const field = page.getByRole("textbox", { name: "Message" })
  const send = page.getByRole("button", { name: "Send", exact: true })
  const activity = page.locator('.lite-activity[role="status"]')
  const rate = page.getByTestId("lite-speed-meter")
  await expect(rate).toBeVisible()
  await expect(rate).toHaveText("— token/s")
  await expect(activity).toHaveCount(0)
  await field.fill("E2E_STREAM_LITE Please compare the measurements.")
  await send.click()
  await expect(activity).toContainText("Thinking")
  await expect(rate).toHaveText("Measuring token/s…")
  await page.screenshot({ path: info.outputPath("lite-thinking.png") })
  await expect(activity).toContainText("Responding")
  await expect(page.locator('[data-role="assistant"]')).toContainText("Collecting measurements")
  await expect(rate).toHaveText(/\d+(\.\d+)? token\/s est\./)
  await expect(activity).toHaveCount(0, { timeout: 20000 })
  await expect(rate).toHaveText(/\d+(\.\d+)?\s*token\/s/)
  const receipt = (await sdk.session.messages({ sessionID: session.id })).data!.find(
    (row) => row.info.role === "assistant",
  )
  expect(receipt?.info.role === "assistant" && receipt.info.tokens.output).toBe(24)
  const measured = receipt?.parts.find((part) => part.type === "step-finish")
  const elapsed = measured?.usage?.providerDurationMs
  if (!elapsed) throw new Error("Expected the measured duration from the real provider step")
  const finishedRate = await rate.innerText()
  await expect(page.locator(".lite-turn-rate")).toHaveText(finishedRate)
  expect(parseFloat(finishedRate)).toBeCloseTo(24_000 / elapsed, 1)
  await page.reload()
  await expect(rate).toHaveText(finishedRate)
  await expect(activity).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("lite-response-rate.png") })
  await field.fill("E2E_STREAM_LITE Repeat the comparison.")
  await send.click()
  await expect(activity).toContainText("Thinking")
  await page.getByRole("button", { name: "Stop", exact: true }).click()
  await expect(page.getByTestId("lite-status")).toHaveText("Stopped", { timeout: 20000 })
  await expect(activity).toHaveCount(0)
})
