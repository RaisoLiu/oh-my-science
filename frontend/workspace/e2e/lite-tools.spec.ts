import { test, expect } from "./fixtures"
import { createSdk, terminalSelector, trustProject } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Requires a disposable local project and terminal.")
})

test("Lite opens research surfaces in place and its terminal executes a shell command", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Lite research tools" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ workspace: "project", title: "Terminal experiment" })).data!
  await trustProject(sdk, project.worktree)
  let output = ""
  const terminalIDs = new Set<string>()
  page.on("websocket", (socket) => {
    const id = /\/pty\/([^/]+)\/connect(?:\?|$)/.exec(socket.url())?.[1]
    if (!id) return
    terminalIDs.add(decodeURIComponent(id))
    socket.on("framereceived", ({ payload }) => {
      output += payload.toString()
    })
  })
  try {
    await page.goto(`/lite?project=${project.id}&session=${session.id}`)
    await page.getByRole("button", { name: "Workbench", exact: true }).click()
    const nav = page.getByRole("navigation", { name: "Workbench tools" })
    await nav.getByRole("button", { name: "Files and results" }).click()
    await expect(page.getByRole("region", { name: "Files", exact: true })).toBeVisible()
    for (const [button, region] of [
      ["Compute", "Compute"],
      ["Browser references", "Browser references"],
      ["Autoresearch", "Autoresearch"],
    ]) {
      await nav.getByRole("button", { name: button, exact: true }).click()
      await expect(page.getByRole("region", { name: region, exact: true })).toBeVisible()
    }
    await nav.getByRole("button", { name: "Terminal" }).click()
    const input = page
      .getByRole("region", { name: "Session terminal" })
      .locator(terminalSelector)
      .first()
      .locator("textarea")
    await expect(input).toHaveCount(1, { timeout: 20_000 })
    await expect.poll(() => output.length).toBeGreaterThan(0)
    await input.focus()
    await page.keyboard.type("printf 'LITE_TERMINAL_%s\\n' 6287")
    await page.keyboard.press("Enter")
    await expect.poll(() => output).toContain("LITE_TERMINAL_6287")
    expect(new URL(page.url()).pathname).toBe("/lite")
    await page.screenshot({ path: info.outputPath("lite-workbench-terminal.png") })
  } finally {
    await Promise.all([...terminalIDs].map((ptyID) => sdk.pty.remove({ ptyID })))
  }
})

test("Lite renames and exports a conversation, opens review, and forks it in place", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Lite session actions" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ workspace: "project", title: "First trial" })).data!
  const config = (await sdk.config.liteRoles()).data!
  await sdk.config.setLiteRoles({
    roles: config.roles.map((role) =>
      role.id === "main" ? { ...role, providerID: "e2e", modelID: "echo", variant: "low" } : role,
    ),
  })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("button", { name: "Workbench", exact: true }).click()
  await page.getByRole("button", { name: "Conversation tools and advanced input" }).click()
  await page.getByRole("button", { name: "Rename", exact: true }).click()
  const modal = page.getByRole("dialog")
  await modal.getByRole("textbox").fill("Renamed trial")
  await modal.getByRole("button", { name: "OK", exact: true }).click()
  await expect.poll(async () => (await sdk.session.get({ sessionID: session.id })).data?.title).toBe("Renamed trial")
  const downloaded = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export JSON", exact: true }).click()
  expect((await downloaded).suggestedFilename()).toBe(session.id + ".json")
  await page.getByRole("button", { name: "Peer review", exact: true }).click()
  await expect(modal).toContainText("Session review")
  await page.keyboard.press("Escape")
  await page.getByText("Advanced messages and attachments", { exact: true }).click()
  const editor = page.locator('[data-component="prompt-input"][contenteditable="true"]')
  await expect(editor).toBeVisible()
  await editor.fill("Please reply with E2E_OK_6288")
  const prompt = page.waitForRequest(
    (request) => request.method() === "POST" && new URL(request.url()).pathname.endsWith("/runtime/prompt"),
  )
  await editor.press("Enter")
  expect((await prompt).postDataJSON()).toMatchObject({
    sessionID: session.id,
    lite: true,
    model: { providerID: "e2e", modelID: "echo" },
    variant: "low",
  })
  await page.getByText("Turn history, tool calls, and revert", { exact: true }).click()
  await expect(
    page.locator('[data-slot="session-turn-response-section"]').filter({ hasText: "E2E_OK_6288" }),
  ).toBeVisible({ timeout: 30_000 })
  await page.screenshot({ path: info.outputPath("lite-workbench-session.png") })
  await page.getByRole("button", { name: "Fork conversation", exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get("session")).not.toBe(session.id)
  const forkID = new URL(page.url()).searchParams.get("session")
  expect(forkID).toBeTruthy()
  await expect.poll(async () => (await sdk.session.get({ sessionID: forkID! })).data?.title).toMatch(/Renamed trial/)
  expect(new URL(page.url()).pathname).toBe("/lite")
})
