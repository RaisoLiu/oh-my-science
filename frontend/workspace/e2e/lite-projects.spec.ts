import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("Lite switches, archives and restores projects while retaining an unsent draft", async ({ page }) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Changes an isolated project catalog")
  const sdk = createSdk()
  const first = (await sdk.global.project.create({ name: "Draft workspace" })).data!
  const second = (await sdk.global.project.create({ name: "Archive workspace" })).data!
  await page.goto(`/lite?project=${first.id}&session=new`)
  const field = page.getByRole("textbox", { name: "Message" })
  await field.fill("Unsent project notes")
  await page.getByRole("button", { name: "Project manager", exact: true }).click()
  await page.getByRole("textbox", { name: "Search projects" }).fill(second.id)
  const row = page.getByRole("listitem").filter({ hasText: "Archive workspace" })
  await row.getByRole("button", { name: "Favorite" }).click()
  await expect(row.getByRole("button", { name: "Favorite" })).toHaveAttribute("aria-pressed", "true")
  await row.getByRole("button", { name: "Archive" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Archive", exact: true }).click()
  await expect(row.getByRole("button", { name: "Restore" })).toBeVisible()
  await row.getByRole("button", { name: "Restore" }).click()
  await row.getByRole("button", { name: "Open" }).click()
  await expect(page.getByRole("combobox", { name: "Choose project" })).toHaveValue(second.id)
  await page.getByRole("combobox", { name: "Choose project" }).selectOption(first.id)
  await expect(field).toHaveValue("Unsent project notes")
  await expect(page).toHaveURL(/\/lite\?/)
})
