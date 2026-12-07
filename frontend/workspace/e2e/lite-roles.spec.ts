import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("a reviewer runs with its own effort and the browser verifies its frozen text", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates a project and uses the isolated model.")
  const project = (await createSdk().global.project.create({ name: "Lite review" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Review evidence" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const openRoles = page.getByRole("button", { name: "角色設定", exact: true })
  await openRoles.click()
  const panel = page.getByRole("region", { name: "角色設定" })
  await panel.getByRole("combobox", { name: "模型連線", exact: true }).selectOption("e2e")
  await panel.getByRole("combobox", { name: "模型", exact: true }).selectOption("echo")
  await panel.getByRole("combobox", { name: "推理強度", exact: true }).selectOption("low")
  const reviewer = panel.getByRole("button", { name: "Reviewer", exact: true })
  await reviewer.click()
  await panel.getByRole("combobox", { name: "模型連線", exact: true }).selectOption("e2e")
  await panel.getByRole("combobox", { name: "模型", exact: true }).selectOption("echo")
  await panel.getByRole("combobox", { name: "推理強度", exact: true }).selectOption("high")
  await panel.getByRole("combobox", { name: "審查來源", exact: true }).selectOption("text")
  await panel.getByLabel("待審內容").fill("Report A. Three out of four measurements passed.")
  await panel.getByLabel("任務說明").fill("Review the report and reply with E2E_OK_8203.")
  await panel.getByRole("button", { name: "指派給Reviewer" }).click()
  await expect(panel).toHaveCount(0)
  await expect.poll(async () => (await sdk.session.children({ sessionID: session.id })).data?.length).toBe(1)
  const child = (await sdk.session.children({ sessionID: session.id })).data![0]
  await expect
    .poll(
      async () => {
        const history = (await sdk.session.messages({ sessionID: child.id })).data ?? []
        return history.some(
          (message) =>
            message.info.role === "assistant" &&
            !!message.info.finish &&
            message.parts.some((part) => part.type === "text" && part.text.includes("E2E_OK_8203")),
        )
      },
      { timeout: 30_000 },
    )
    .toBe(true)
  await expect(page.getByTestId("lite-child")).toContainText("echo · high")
  await expect(page.getByTestId("lite-child")).toContainText("已完成")
  await openRoles.click()
  await reviewer.click()
  await expect(panel.getByRole("combobox", { name: "推理強度", exact: true })).toHaveValue("high")
  await panel.getByText("核對審查版本", { exact: true }).click()
  await panel.getByRole("combobox", { name: "子任務", exact: true }).selectOption(child.id)
  await panel.getByRole("button", { name: "比對目前版本" }).click()
  await expect(panel.getByRole("status")).toContainText(/與審查時版本一致 · 提交的文字 · [0-9a-f]{12}/)
  await panel.getByRole("status").scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath("lite-review.png") })
})
