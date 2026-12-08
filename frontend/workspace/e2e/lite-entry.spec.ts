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
  const field = page.getByRole("textbox", { name: "Message" })
  await expect(field).toBeFocused()
  const draft = "Please reply with E2E_OK_6441"
  await page.keyboard.type(draft)
  await expect(field).toHaveValue(draft)
  await expect(page).toHaveURL(/\/lite$/)
  discovery.resolve()
  const send = page.getByRole("button", { name: "Send", exact: true })
  await expect(send).toBeEnabled()
  await expect(field).toBeFocused()
  await expect(page.getByRole("form", { name: "Create project" })).toHaveCount(0)
  await send.click()
  await page.getByRole("textbox", { name: "Project name" }).fill("First manuscript")
  await page.getByRole("button", { name: "Create and send" }).click()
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
  await expect(page.getByRole("link", { name: /Full workspace/ })).toHaveCount(0)
  await expect(page.locator('a[href*="workspace=classic"]')).toHaveCount(0)
  await page.getByRole("button", { name: "Project manager", exact: true }).click()
  await expect(page.getByRole("textbox", { name: "Search projects" })).toBeVisible()
  await expect(page).toHaveURL(/\/lite/)
  await page.getByRole("button", { name: "Close panel" }).click()
  await page.goto("/?workspace=classic")
  await expect(page).toHaveURL(/\/?\?workspace=classic$/)
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.getByRole("link", { name: "Lite workspace" }).click()
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible()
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
    const field = page.getByRole("textbox", { name: "Message" })
    await field.fill("Please reply with E2E_OK_6442")
    await page.getByRole("button", { name: "Send", exact: true }).click()
    await expect(page.getByTestId("lite-transcript").getByText("E2E_OK_6442", { exact: true })).toBeVisible()
  } finally {
    sidebar.resolve()
  }
})

test("a reply notification opens the right conversation in Lite and survives a reload", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Notification project" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Notified conversation" })).data!
  await page.addInitScript(() => {
    Object.defineProperty(document, "hasFocus", { value: () => false })
    Object.defineProperty(window, "Notification", {
      value: class {
        static permission = "granted"
        onclick?: () => void
        close() {}
        constructor(_title: string, options: NotificationOptions) {
          document.documentElement.dataset.testNotification = options.body
          window.addEventListener("test-click-notification", () => this.onclick?.(), { once: true })
        }
      },
    })
  })
  await page.goto(`/lite?project=${project.id}&session=new`)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible()
  await sdk.session.prompt(
    { sessionID: session.id, parts: [{ type: "text", text: "Please reply with E2E_OK_6421" }] },
    { throwOnError: true },
  )
  await expect(page.locator("html")).toHaveAttribute("data-test-notification", /Notified conversation|ses_/)
  await page.evaluate(() => window.dispatchEvent(new Event("test-click-notification")))
  await expect(page).toHaveURL(`/lite?project=${project.id}&session=${session.id}`)
  const reply = page.getByTestId("lite-transcript").getByText("E2E_OK_6421", { exact: true })
  await expect(reply).toBeVisible()
  await page.reload()
  await expect(reply).toBeVisible()
})

test("the icon rail expands on hover or keyboard focus and preserves the conversation layout", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Research notebook" })).data!
  const sdk = createSdk(project.worktree)
  const paper = (await sdk.session.create({ title: "Papers on stellar distances" })).data!
  await sdk.session.create({ title: "Plot the measured distances" })
  await sdk.session.create({ title: "Review the draft" })
  await page.setViewportSize({ width: 1366, height: 840 })
  await page.goto(`/lite?project=${project.id}&session=new`)
  const nav = page.getByRole("complementary", { name: "Workspace navigation" })
  const article = nav.getByRole("button", { name: paper.title, exact: true })
  const chart = nav.getByRole("button", { name: "Plot the measured distances", exact: true })
  await expect(article).toBeVisible()
  await page.mouse.move(800, 300)
  await expect(article.locator("span").last()).toHaveCSS("opacity", "0")
  await expect(nav).toHaveCSS("width", "58px")
  const icon = (button: typeof article) => button.locator(".lite-icon").evaluate((el) => getComputedStyle(el).maskImage)
  expect(await icon(article)).not.toBe(await icon(chart))
  const composer = page.getByRole("textbox", { name: "Message" })
  const left = (await composer.boundingBox())!.x
  await page.screenshot({ path: info.outputPath("lite-rail.png") })
  await nav.hover({ position: { x: 20, y: 40 } })
  await expect(article.locator("span").last()).toHaveCSS("opacity", "1")
  await expect(nav).toHaveCSS("width", "246px")
  expect((await composer.boundingBox())!.x).toBe(left)
  await page.screenshot({ path: info.outputPath("lite-rail-expanded.png") })
  await article.click()
  await expect(page.getByRole("heading", { name: paper.title })).toBeVisible()
  await page.mouse.move(800, 300)
  await expect(nav).toHaveCSS("width", "58px")
  await composer.focus()
  await page.keyboard.press("Tab")
  await article.focus()
  await expect(nav).toHaveCSS("width", "246px")
  await composer.focus()
  await expect(nav).toHaveCSS("width", "58px")
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "Open navigation" }).click()
  await expect(chart).toBeVisible()
  await chart.click()
  await expect(nav).toBeHidden()
  await expect(composer).toBeVisible()
})

test.describe("English Lite controls", () => {
  test.use({ locale: "zh-TW" })
  test("the shell and embedded settings open in English on a Chinese browser", async ({ page }) => {
    await page.goto("/lite")
    await expect(page.locator("html")).toHaveAttribute("lang", "en")
    await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible()
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    await expect(page.getByRole("region", { name: "Settings", exact: true })).toBeVisible()
    await expect(page.locator("html")).toHaveAttribute("lang", "en")
  })
})
