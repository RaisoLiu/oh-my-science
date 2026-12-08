import { SETTINGS_PANELS } from "../src/components/settings/registry"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("all settings open in Lite before creating a project", async ({ page }) => {
  await page.route(/\/project(?:\?.*)?$/, (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.continue(),
  )
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto("/lite")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.getByRole("region", { name: "Settings", exact: true })
  const nav = settings.getByRole("navigation", { name: "Settings sections" })
  for (const panel of SETTINGS_PANELS) {
    await nav.getByRole("button", { name: panel.title, exact: true }).click()
    const active = settings.locator(`[data-settings-panel="${panel.id}"]`)
    await expect(active.getByRole("heading").first()).toBeVisible()
  }
  await expect(page).toHaveURL(/\/lite\/?(?:\?|$)/)
  expect(errors).toEqual([])
})

test("Lite shortcuts open GitHub credentials and save a provider key through the server", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Saves a temporary credential on the isolated server.")
  const sdk = createSdk()
  const project = (await sdk.global.project.create({ name: "Lite settings" })).data!
  const connected = async () => (await sdk.provider.list()).data?.connected.includes("openai")
  expect(await connected()).toBe(false)
  await page.goto(`/lite?project=${project.id}`)
  await page.getByRole("button", { name: "GitHub", exact: true }).click()
  await page.getByRole("button", { name: "Configure GitHub App credentials" }).click()

  const settings = page.getByRole("region", { name: "Settings", exact: true })
  const github = settings.locator("#github-app-credential")
  await expect(github).toBeFocused()
  await github.getByRole("button", { name: "Add credential" }).click()
  await expect(github.locator("textarea")).toBeVisible()
  await page.getByRole("button", { name: "Roles", exact: true }).click()
  await page.getByText("Add model connection", { exact: true }).click()
  await page.getByRole("button", { name: "Manage API keys for OpenAI and other providers" }).click()
  const keys = settings.locator("#provider-api-keys")
  await expect(keys).toBeFocused()
  await keys.getByRole("button", { name: "Add key", exact: true }).click()
  await keys.getByRole("button", { name: /^Model provider / }).click()
  await page
    .locator('[data-slot="select-select-item"]')
    .filter({ hasText: /^OpenAI$/ })
    .click()
  await keys.getByLabel("API key", { exact: true }).fill("sk-e2e-lite-local-only")
  try {
    await keys.getByRole("button", { name: "Save key", exact: true }).click()
    await expect.poll(connected).toBe(true)
    const remove = keys.getByRole("button", { name: "Remove", exact: true })
    await expect(remove).toBeVisible()
    await expect(page).toHaveURL((url) => url.pathname === "/lite" && url.searchParams.get("project") === project.id)
    await page.screenshot({ path: info.outputPath("lite-settings.png") })
    await remove.click()
    const dialog = page.getByRole("alertdialog")
    await dialog.getByRole("button", { name: "Remove key", exact: true }).click()
    await expect.poll(connected).toBe(false)
    await expect(keys).toBeVisible()
  } finally {
    await sdk.auth.remove({ providerID: "openai" })
  }
})
