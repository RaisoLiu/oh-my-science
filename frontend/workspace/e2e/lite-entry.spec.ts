import { test, expect } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates a managed project on an isolated server.")
})

test("the default browser entry accepts a draft on a clean installation, then creates its project on Send", async ({
  page,
}) => {
  const discovery = Promise.withResolvers<void>()
  await page.route(/\/project(?:\?|$)/, async (route) => {
    if (route.request().method() !== "GET" || new URL(route.request().url()).pathname !== "/project")
      return route.continue()
    await discovery.promise
    return route.fulfill({ json: [] })
  })
  await page.goto("/", { waitUntil: "commit" })
  const field = page.getByRole("textbox", { name: "訊息" })
  await expect(field).toBeFocused()
  const draft = "Please reply with E2E_OK_6441"
  await page.keyboard.type(draft)
  await expect(field).toHaveValue(draft)
  await expect(page).toHaveURL(/\/lite$/)
  discovery.resolve()
  const send = page.getByRole("button", { name: "送出", exact: true })
  await expect(send).toBeEnabled()
  await expect(field).toBeFocused()
  await expect(page.getByRole("form", { name: "建立專案" })).toHaveCount(0)
  await send.click()
  await page.getByRole("textbox", { name: "專案名稱" }).fill("First manuscript")
  await page.getByRole("button", { name: "建立並送出" }).click()
  await expect(page.getByTestId("lite-transcript").getByText("E2E_OK_6441", { exact: true })).toBeVisible()
  await expect(field).toHaveValue("")
})

test("Lite contains its project manager and preserves compatibility with explicitly opened classic links", async ({
  page,
}) => {
  await page.route(/\/project(?:\?|$)/, (route) => {
    if (new URL(route.request().url()).pathname === "/project") return route.fulfill({ json: [] })
    return route.continue()
  })
  await page.goto("/")
  await expect(page.getByRole("link", { name: /完整工作區/ })).toHaveCount(0)
  await page.getByRole("button", { name: "專案管理", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "搜尋專案" })).toBeVisible()
  await expect(page).toHaveURL(/\/lite/)
  await page.getByRole("button", { name: "關閉面板" }).click()
  await page.goto("/?workspace=classic")
  await expect(page).toHaveURL(/\/?\?workspace=classic$/)
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "Lite workspace" }).click()
  await expect(page.getByRole("textbox", { name: "訊息" })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByRole("textbox", { name: "訊息" })).toBeVisible()
  await page.goto("/?desktop=1")
  await expect(page.getByRole("heading", { name: /^(Welcome to OpenScience|Projects)$/ })).toBeVisible()
  await expect(page).toHaveURL(/\?desktop=1$/)
})

test("a new conversation can be sent while the recent conversation list is still loading", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Slow sidebar" })).data!
  const sidebar = Promise.withResolvers<void>()
  await page.route(/\/session\?[^/]*roots=/, async (route) => {
    await sidebar.promise
    await route.continue()
  })
  try {
    await page.goto(`/lite?project=${project.id}&session=new`, { waitUntil: "commit" })
    const field = page.getByRole("textbox", { name: "訊息" })
    await field.fill("Please reply with E2E_OK_6442")
    await page.getByRole("button", { name: "送出", exact: true }).click()
    await expect(page.getByTestId("lite-transcript").getByText("E2E_OK_6442", { exact: true })).toBeVisible()
  } finally {
    sidebar.resolve()
  }
})
