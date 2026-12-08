import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("the reviewer automatically checks a completed reply and its report survives reopening Lite", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates a project with the isolated model.")
  const project = (await createSdk().global.project.create({ name: "Automatic review" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Check the answer" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("button", { name: "Roles", exact: true }).click()
  const roles = page.getByRole("region", { name: "Roles" })
  await roles.getByRole("button", { name: "Reviewer", exact: true }).click()
  const automatic = roles.getByRole("checkbox", { name: "Automatically review completed replies" })
  await expect(automatic).not.toBeChecked()
  await roles.getByRole("combobox", { name: "Model connection", exact: true }).selectOption("e2e")
  await roles.getByRole("combobox", { name: "Model", exact: true }).selectOption("echo")
  await roles.getByRole("combobox", { name: "Reasoning effort", exact: true }).selectOption("high")
  await automatic.check()
  await roles.getByRole("button", { name: "Save settings" }).click()
  await expect(roles.getByRole("status")).toContainText("saved", { ignoreCase: true })
  await page.getByRole("button", { name: "Close panel" }).click()
  await page
    .getByRole("textbox", { name: "Message" })
    .fill("In calibration batch Q7, three of four samples passed. What percentage passed?")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const workers = page.getByRole("button", { name: "Workers", exact: true })
  await workers.click()
  const child = page.getByTestId("lite-child")
  const toggle = child.getByRole("button", { name: /Review · In calibration batch Q7/ })
  await expect(toggle).toBeVisible({ timeout: 30_000 })
  await expect(child).toContainText("echo · high")
  await expect(child).toContainText("Completed", { timeout: 30_000 })
  await toggle.click()
  await expect(
    child.getByText("Arithmetic correction: 3 ÷ 4 = 0.75. The pass rate was 75%.", { exact: true }),
  ).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await workers.click()
  await expect(child).toHaveCount(1)
  await toggle.click()
  await expect(
    child.getByText("Arithmetic correction: 3 ÷ 4 = 0.75. The pass rate was 75%.", { exact: true }),
  ).toBeVisible()
  const findings = child.getByText("Arithmetic correction: 3 ÷ 4 = 0.75. The pass rate was 75%.", { exact: true })
  const input = child.getByText("Review input", { exact: true })
  const quoted = child.locator("pre").filter({ hasText: "<conversation-reference" })
  await expect(quoted).toBeHidden()
  await input.click()
  await expect(quoted).toBeVisible()
  await input.click()
  await child.scrollIntoViewIfNeeded()
  await expect(toggle).toBeInViewport()
  await expect(child.getByText("echo · high")).toBeInViewport()
  await expect(child.getByText("Reviewer", { exact: true })).toBeInViewport()
  await expect(findings).toBeInViewport()
  await page.screenshot({ path: info.outputPath("automatic-review.png") })
})
