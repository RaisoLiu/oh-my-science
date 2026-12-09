import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

async function preferences(page: Page) {
  await page.getByRole("button", { name: "Conversation settings", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Conversation settings" })
  await expect(dialog).toBeVisible()
  return dialog
}

test("conversations keep independent models, reasoning and SSH hosts across sends and reloads", async ({
  page,
}, info) => {
  test.skip(
    process.env.OPENSCIENCE_E2E_MODE !== "isolated",
    "Creates two conversations and two disposable compute hosts.",
  )
  const project = (await createSdk().global.project.create({ name: "Observatory" })).data!
  const sdk = createSdk(project.worktree)
  async function host(label: string, hostname: string) {
    const created = await sdk.settings.compute.ssh.add(
      { label, host: hostname, scheduler: "none" },
      { throwOnError: true },
    )
    return created.data.ssh_hosts.find((entry) => entry.host === hostname)!.id
  }
  const cpu = await host("CPU cluster", "cpu-lab.invalid")
  const gpu = await host("GPU cluster", "gpu-lab.invalid")
  const first = (await sdk.session.create({ title: "Calibration" })).data!
  const route = (id: string) => `/lite?project=${project.id}&session=${id}`
  const field = page.getByRole("textbox", { name: "Message", exact: true })

  await page.goto(route(first.id))
  await field.fill("E2E_TIER_COMMAND Verify calibration.")
  let dialog = await preferences(page)
  const provider = () => dialog.getByRole("combobox", { name: "Model provider", exact: true })
  const model = () => dialog.getByRole("combobox", { name: "Main model", exact: true })
  const effort = () => dialog.getByRole("combobox", { name: "Reasoning effort", exact: true })
  const ssh = () => dialog.getByRole("combobox", { name: "SSH compute host", exact: true })
  const save = async () => {
    await dialog.getByRole("button", { name: "Save settings", exact: true }).click()
    await expect(dialog).toBeHidden()
  }
  await provider().selectOption("e2e")
  await model().selectOption("echo")
  await effort().selectOption("low")
  await ssh().selectOption(cpu)
  await save()
  await expect(field).toHaveValue("E2E_TIER_COMMAND Verify calibration.")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(
    page.getByTestId("lite-transcript").getByText("E2E_TIER_COMMAND_echo_standard", { exact: true }),
  ).toBeVisible()

  await page.getByRole("button", { name: "New conversation", exact: true }).click()
  dialog = await preferences(page)
  await expect(provider()).toHaveValue("")
  await expect(ssh()).toHaveValue("")
  await provider().selectOption("e2e")
  await model().selectOption("echo-other")
  await effort().selectOption("high")
  await ssh().selectOption(gpu)
  await save()
  await page.reload()
  dialog = await preferences(page)
  await expect(model()).toHaveValue("echo-other")
  await expect(effort()).toHaveValue("high")
  await expect(ssh()).toHaveValue(gpu)
  await effort().selectOption("low")
  await ssh().selectOption(cpu)
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await field.fill("E2E_TIER_COMMAND Fit the spectrum.")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(
    page.getByTestId("lite-transcript").getByText("E2E_TIER_COMMAND_echo-other_standard", { exact: true }),
  ).toBeVisible()
  const second = new URL(page.url()).searchParams.get("session")!
  expect(second).not.toBe(first.id)
  expect((await sdk.session.get({ sessionID: second })).data?.liteSettings).toEqual({
    model: { providerID: "e2e", modelID: "echo-other", variant: "high" },
    sshHostID: gpu,
  })
  await page.reload()
  dialog = await preferences(page)
  await expect(ssh()).toHaveValue(gpu)
  await page.screenshot({ path: info.outputPath("lite-conversation-model-ssh.png"), animations: "disabled" })
  await ssh().selectOption("")
  await save()
  await expect
    .poll(async () => (await sdk.session.get({ sessionID: second })).data?.liteSettings?.sshHostID)
    .toBeUndefined()
  await page.getByRole("button", { name: first.title, exact: true }).click()
  dialog = await preferences(page)
  await expect(model()).toHaveValue("echo")
  await expect(effort()).toHaveValue("low")
  await expect(ssh()).toHaveValue(cpu)
  await provider().selectOption("")
  await save()
  await expect
    .poll(async () => (await sdk.session.get({ sessionID: first.id })).data?.liteSettings)
    .toEqual({ sshHostID: cpu })
  expect((await sdk.session.get({ sessionID: second })).data?.liteSettings?.model?.modelID).toBe("echo-other")
})

test("the automatic reviewer and a named worker run with their conversation overrides", async ({ page }) => {
  test.skip(
    process.env.OPENSCIENCE_E2E_MODE !== "isolated",
    "Runs the local reviewer and worker in a disposable project.",
  )
  const project = (await createSdk().global.project.create({ name: "Review lab" })).data!
  const sdk = createSdk(project.worktree)
  const defaults = (await sdk.config.liteRoles()).data!.roles.map((role) => ({
    ...role,
    providerID: "e2e",
    modelID: "echo",
    variant: "low",
    ...(role.id === "reviewer" && { autoReview: true }),
  }))
  await sdk.config.setLiteRoles({ roles: defaults })
  const session = (await sdk.session.create({ title: "Cross-check the sample" })).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const dialog = await preferences(page)
  const role = dialog.getByRole("combobox", { name: "Model role", exact: true })
  const provider = dialog.getByRole("combobox", { name: "Model provider", exact: true })
  const variant = dialog.getByRole("combobox", { name: "Reasoning effort", exact: true })
  for (const [id, label, effort] of [
    ["reviewer", "Reviewer model", "high"],
    ["worker", "Worker model", ""],
  ]) {
    await role.selectOption(id)
    await provider.selectOption("e2e")
    await dialog.getByRole("combobox", { name: label, exact: true }).selectOption("echo-other")
    await variant.selectOption(effort)
  }
  await dialog.getByRole("button", { name: "Save settings", exact: true }).click()
  await expect(dialog).toBeHidden()
  expect((await sdk.config.liteRoles()).data!.roles).toEqual(defaults)
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("In calibration batch Q7, three of four samples passed. What percentage passed?")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  async function completedChild(title: RegExp) {
    const children = (await sdk.session.children({ sessionID: session.id })).data ?? []
    for (const child of children.filter((child) => title.test(child.title))) {
      const messages = (await sdk.session.messages({ sessionID: child.id })).data ?? []
      const user = messages.find((m) => m.info.role === "user")?.info
      const reply = messages.find((m) => m.info.role === "assistant" && m.info.finish)?.info
      if (user?.role === "user" && reply?.role === "assistant") return [reply.modelID, user.variant ?? ""]
    }
  }
  await expect.poll(() => completedChild(/Review/), { timeout: 30000 }).toEqual(["echo-other", "high"])
  await sdk.runtime.prompt({
    sessionID: session.id,
    requestID: crypto.randomUUID(),
    lite: true,
    effort: "normal",
    parts: [
      { type: "subtask", agent: "lite-worker", description: "Check trial counts", prompt: "Reply with E2E_OK_3193." },
    ],
  })
  await expect.poll(() => completedChild(/Check trial counts/i), { timeout: 30000 }).toEqual(["echo-other", ""])
})

test("register a compute host from mobile conversation settings without losing the conversation draft", async ({
  page,
}) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Registers a disposable SSH host.")
  const project = (await createSdk().global.project.create({ name: "Telescope array" })).data!
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/lite?project=${project.id}&session=new`)
  const field = page.getByRole("textbox", { name: "Message", exact: true })
  await field.fill("Estimate the background noise.")
  const dialog = await preferences(page)
  await dialog.getByRole("combobox", { name: "Model provider", exact: true }).selectOption("e2e")
  await dialog.getByRole("combobox", { name: "Main model", exact: true }).selectOption("echo-other")
  await dialog.getByRole("button", { name: "Manage SSH hosts", exact: true }).click()
  const section = page.getByRole("region", { name: "Remote hosts", exact: true })
  await section
    .getByRole("button", { name: /^Add (another )?host$/i })
    .first()
    .click()
  await section.getByPlaceholder("Lab cluster").fill("Array compute")
  await section.getByPlaceholder("hpc.example.edu").fill("array-lab.invalid")
  await section.locator('button[type="submit"]').click()
  await expect(section.getByText("Array compute", { exact: true }).first()).toBeVisible()
  await page.getByRole("button", { name: "Close panel", exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole("combobox", { name: "Main model", exact: true })).toHaveValue("echo-other")
  await dialog
    .getByRole("combobox", { name: "SSH compute host", exact: true })
    .selectOption({ label: "Array compute · array-lab.invalid" })
  await dialog.getByRole("button", { name: "Save settings", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(field).toHaveValue("Estimate the background noise.")
  await expect(page.getByRole("button", { name: "Conversation settings", exact: true })).toContainText("SSH")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
