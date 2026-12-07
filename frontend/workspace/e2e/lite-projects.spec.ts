import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("Lite switches, archives and restores projects while retaining an unsent draft", async ({ page }) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Changes an isolated project catalog")
  const sdk = createSdk()
  const first = (await sdk.global.project.create({ name: "Draft workspace" })).data!
  const second = (await sdk.global.project.create({ name: "Archive workspace" })).data!
  await page.goto(`/lite?project=${first.id}&session=new`)
  const field = page.getByRole("textbox", { name: "訊息" })
  await field.fill("Unsent project notes")
  await page.getByRole("button", { name: "專案管理", exact: true }).click()
  await page.getByRole("textbox", { name: "搜尋專案" }).fill(second.id)
  const row = page.getByRole("listitem").filter({ hasText: "Archive workspace" })
  await row.getByRole("button", { name: "收藏" }).click()
  await expect(row.getByRole("button", { name: "收藏" })).toHaveAttribute("aria-pressed", "true")
  await row.getByRole("button", { name: "封存" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "封存", exact: true }).click()
  await expect(row.getByRole("button", { name: "還原" })).toBeVisible()
  await row.getByRole("button", { name: "還原" }).click()
  await row.getByRole("button", { name: "開啟" }).click()
  await expect(page.getByRole("combobox", { name: "選擇專案" })).toHaveValue(second.id)
  await page.getByRole("combobox", { name: "選擇專案" }).selectOption(first.id)
  await expect(field).toHaveValue("Unsent project notes")
  await expect(page).toHaveURL(/\/lite\?/)
})
