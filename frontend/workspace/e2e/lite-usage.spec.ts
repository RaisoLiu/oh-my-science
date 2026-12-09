import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses disposable projects and registered SSH hosts.")
})

test("inspect subscription windows and per-GPU VRAM on demand, then refresh the readings", async ({ page }, info) => {
  const project = (await createSdk().global.project.create({ name: "Imaging lab" })).data!
  const sdk = createSdk(project.worktree)
  const host = (
    await sdk.settings.compute.ssh.add({ label: "Imaging cluster", host: "imaging.invalid", scheduler: "none" })
  ).data!.ssh_hosts.find((h) => h.host === "imaging.invalid")!
  const session = (await sdk.session.create({ title: "Reconstruct MRI scans", liteSettings: { sshHostID: host.id } }))
    .data!
  let codexReads = 0
  let gpuReads = 0
  await page.route(/\/settings\/usage\/codex(?:\?|$)/, (route) => {
    codexReads++
    const observedAt = Date.now()
    return route.fulfill({
      json: {
        status: "ok",
        source: "live",
        plan: "plus",
        observedAt,
        windows: [
          { name: "primary", windowMinutes: 300, usedPercent: 24, resetAt: observedAt + 7200000 },
          { name: "secondary", windowMinutes: 10080, usedPercent: 61, resetAt: observedAt + 172800000 },
        ],
      },
    })
  })
  await page.route(/\/settings\/compute\/ssh\/[^/]+\/gpus(?:\?|$)/, (route) => {
    expect(new URL(route.request().url()).pathname).toBe(`/settings/compute/ssh/${host.id}/gpus`)
    gpuReads++
    return route.fulfill({
      json: {
        status: "available",
        hostLabel: "Imaging cluster",
        observedAt: Date.now(),
        gpus: [
          {
            vendor: "nvidia",
            index: 0,
            name: "NVIDIA L4",
            memoryUsedMiB: gpuReads === 1 ? 8192 : 12288,
            memoryTotalMiB: 24576,
          },
          { vendor: "nvidia", index: 1, name: "NVIDIA A100", memoryUsedMiB: 0, memoryTotalMiB: 40960 },
        ],
      },
    })
  })
  await page.clock.install()
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await expect(page.getByRole("button", { name: "Conversation settings", exact: true })).toContainText("SSH")
  const trigger = page.getByRole("button", { name: "Usage", exact: true })
  expect([codexReads, gpuReads]).toEqual([0, 0])
  await trigger.click()
  const panel = page.getByRole("dialog", { name: "Usage", exact: true })
  await expect(panel).toContainText("24% used")
  await expect(panel).toContainText("61% used")
  await expect(panel).toContainText("Imaging cluster")
  await expect(panel).toContainText(/8\s*\/\s*24 GiB/)
  await expect(panel).toContainText(/0\s*\/\s*40 GiB/)
  await page.screenshot({ path: info.outputPath("lite-usage.png"), animations: "disabled" })
  await panel.getByRole("button", { name: "Refresh usage" }).click()
  await expect(panel).toContainText(/12\s*\/\s*24 GiB/)
  await page.clock.fastForward(15_001)
  await expect.poll(() => [codexReads, gpuReads]).toEqual([2, 3])
  await page.keyboard.press("Escape")
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
  await page.clock.fastForward(30_000)
  expect([codexReads, gpuReads]).toEqual([2, 3])
})

test("mobile usage follows the selected conversation and distinguishes an unverified host from zero VRAM", async ({
  page,
}) => {
  const project = (await createSdk().global.project.create({ name: "Simulation lab" })).data!
  const sdk = createSdk(project.worktree)
  const host = (
    await sdk.settings.compute.ssh.add({ label: "Simulator", host: "simulator.invalid", scheduler: "none" })
  ).data!.ssh_hosts.find((h) => h.host === "simulator.invalid")!
  const session = (await sdk.session.create({ title: "Simulations", liteSettings: { sshHostID: host.id } })).data!
  const local = (await sdk.session.create({ title: "Local analysis" })).data!
  await page.setViewportSize({ width: 375, height: 812 })
  const trigger = page.getByRole("button", { name: "Usage", exact: true })
  const panel = page.getByRole("dialog", { name: "Usage", exact: true })
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  await expect(page.getByRole("button", { name: "Conversation settings", exact: true })).toContainText("SSH")
  await trigger.click()
  await expect(panel).toContainText("Simulator")
  await expect(panel).toContainText(/verify|verified|test (the|this) host/i)
  await expect(panel).toContainText(/connect|sign in/i)
  await expect(panel).not.toContainText("0 GiB")
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.goto(`/lite?project=${project.id}&session=${local.id}`)
  await trigger.click()
  await expect(panel).toContainText(/choose|select/i)
  await expect(panel).not.toContainText("Simulator")
})
