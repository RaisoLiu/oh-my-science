import { writeFile } from "node:fs/promises"
import path from "node:path"
import { test, expect } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses isolated projects and the deterministic tool model.")
})

test("Lite YOLO applies to one project, survives reload and can be turned off", async ({ page }, info) => {
  const owner = (await createSdk().global.project.create({ name: "YOLO test project" })).data!
  const other = (await createSdk().global.project.create({ name: "Separate project" })).data!
  const read = async (p: typeof owner) => (await createSdk(p.worktree).project.access.get({ projectID: p.id })).data!
  const initial = await read(owner)
  const separate = await read(other)
  await page.goto(`/lite?project=${owner.id}&session=new`)
  const select = page.getByRole("combobox", { name: "專案權限" })
  await expect(select).toHaveValue(initial.requestedMode)
  await select.selectOption("full")
  await page.getByRole("button", { name: "取消", exact: true }).click()
  await expect(select).toHaveValue(initial.requestedMode)
  expect((await read(owner)).revision).toBe(initial.revision)
  await select.selectOption("full")
  await page.getByRole("button", { name: "啟用 YOLO", exact: true }).click()
  await expect.poll(() => read(owner)).toMatchObject({ mode: "full", sandbox: { enabled: false } })
  await page.reload()
  await expect(select).toHaveValue("full")
  await page.screenshot({ path: info.outputPath("lite-yolo.png") })
  expect(await read(other)).toMatchObject({ mode: separate.mode, revision: separate.revision })
  await select.selectOption("ask")
  await expect.poll(() => read(owner)).toMatchObject({ mode: "ask", sandbox: { enabled: true } })
})

test("Lite approves or denies real tool requests and preserves the explicit read policy under YOLO", async ({
  page,
}) => {
  const project = (await createSdk().global.project.create({ name: "Permission test project" })).data!
  const sdk = createSdk(project.worktree)
  await page.goto(`/lite?project=${project.id}&session=new`)
  await page.getByRole("combobox", { name: "專案權限" }).selectOption("full")
  await page.getByRole("button", { name: "啟用 YOLO", exact: true }).click()
  await expect.poll(async () => (await sdk.project.access.get({ projectID: project.id })).data?.mode).toBe("full")
  for (const approve of [false, true]) {
    const session = (await sdk.session.create({ title: approve ? "Allow read" : "Deny read" })).data!
    const fs = (await sdk.session.filesystem.list({ sessionID: session.id })).data!
    await writeFile(path.join(fs.toolDirectory, "package.json"), '{"name":"permission-fixture"}', { flag: "wx" })
    await page.goto(`/lite?project=${project.id}&session=${session.id}`)
    await page.getByRole("textbox", { name: "訊息" }).fill("E2E_TOOL_PERMISSION_lite_workspace")
    await page.getByRole("button", { name: "送出", exact: true }).click()
    const prompt = page.getByTestId("lite-permission")
    await expect(prompt).toContainText("package.json", { timeout: 20000 })
    if (approve) {
      await page.reload()
      await prompt.getByLabel("允許範圍").selectOption("session")
    }
    await prompt.getByRole("button", { name: approve ? "允許執行" : "拒絕", exact: true }).click()
    await expect(prompt).toHaveCount(0)
    await expect
      .poll(
        async () =>
          (await sdk.session.messages({ sessionID: session.id }))
            .data!.flatMap((row) => row.parts)
            .filter((part) => part.type === "tool")
            .find((part) => part.tool === "read")?.state.status,
      )
      .toBe(approve ? "completed" : "error")
  }
})

test("Lite answers restored descendant questions in order with multiple choices and custom text", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "Worker decisions" })).data!
  const sdk = createSdk(project.worktree)
  const root = (await sdk.session.create({ title: "Research conversation" })).data!
  const worker = (await sdk.session.create({ parentID: root.id, title: "Analyst" })).data!
  const nested = (await sdk.session.create({ parentID: worker.id, title: "Figures" })).data!
  await sdk.session.promptAsync({
    sessionID: nested.id,
    model: { providerID: "e2e", modelID: "echo" },
    parts: [{ type: "text", text: "E2E_TOOL_QUESTION_lite_multi" }],
  })
  await expect
    .poll(async () => (await sdk.runtime.snapshot({ sessionID: root.id })).data?.questions[0]?.sessionID, {
      timeout: 20000,
    })
    .toBe(nested.id)
  await page.goto(`/lite?project=${project.id}&session=${root.id}`)
  const card = page.getByTestId("lite-question")
  await expect(card).toContainText("子任務 · Figures")
  const submit = card.getByRole("button", { name: "送出回答" })
  await expect(submit).toBeDisabled()
  await card.getByRole("radio", { name: /^Continue/ }).check()
  await card.getByRole("checkbox", { name: /^Chart/ }).check()
  await card.getByRole("checkbox", { name: /^Table/ }).check()
  await card.getByRole("checkbox", { name: "自行輸入" }).check()
  await expect(submit).toBeDisabled()
  await card.getByRole("textbox", { name: "Outputs 自訂答案" }).fill("Reproducible notebook")
  await page.screenshot({ path: info.outputPath("lite-worker-question.png") })
  const applied = page.waitForResponse((r) => r.url().includes("/runtime/decision") && r.request().method() === "POST")
  await submit.click()
  expect((await applied).request().postDataJSON()).toMatchObject({
    kind: "question",
    sessionID: nested.id,
    answers: [["Continue (Recommended)"], ["Chart (Recommended)", "Table", "Reproducible notebook"]],
  })
  await expect(card).toHaveCount(0)
  await expect
    .poll(
      async () =>
        (await sdk.session.messages({ sessionID: nested.id }))
          .data!.flatMap((row) => row.parts)
          .filter((part) => part.type === "tool")
          .find((part) => part.tool === "question")?.state.status,
    )
    .toBe("completed")
})

test("Lite skips a question without leaving the active conversation", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Skip question" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Clarification" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await page.getByRole("textbox", { name: "訊息" }).fill("E2E_TOOL_QUESTION_lite_skip")
  await page.getByRole("button", { name: "送出", exact: true }).click()
  const card = page.getByTestId("lite-question")
  await card.getByRole("button", { name: "略過問題" }).click({ timeout: 20000 })
  await expect(card).toHaveCount(0)
  await expect.poll(async () => (await sdk.runtime.snapshot({ sessionID: session.id })).data!.questions).toHaveLength(0)
  await expect(page).toHaveURL(new RegExp("/lite\\?.*" + session.id))
})
