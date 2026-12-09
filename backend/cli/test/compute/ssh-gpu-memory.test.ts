import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { SshAdapter } from "../../src/compute/ssh/adapter"
import { SshGpuMemory } from "../../src/compute/ssh/gpu-memory"
import { ComputeSettings, ComputeSettingsRoutes } from "../../src/server/routes/settings/compute"

const sample = (text: string, code = 0, stderr = "") =>
  SshGpuMemory.reading("Test host", { code, stdout: Buffer.from(text), stderr, error: undefined })

test("reports each GPU in MiB, including a real zero, and keeps valid readings when one GPU is unreadable", () => {
  expect(sample("0, NVIDIA A100, 0, 40960\n1, NVIDIA A100, 128, 40960\n2, Legacy card, N/A, N/A")).toEqual({
    hostLabel: "Test host",
    status: "available",
    observedAt: expect.any(Number),
    partial: true,
    gpus: [
      { vendor: "nvidia", index: 0, name: "NVIDIA A100", memoryUsedMiB: 0, memoryTotalMiB: 40960 },
      { vendor: "nvidia", index: 1, name: "NVIDIA A100", memoryUsedMiB: 128, memoryTotalMiB: 40960 },
    ],
  })
})

test("distinguishes an empty inventory, missing tools, invalid counters and broken SSH without exposing diagnostics", () => {
  expect(sample("NVIDIA-QUERY-OK").status).toBe("none")
  expect(sample("").status).toBe("unavailable")
  expect(sample("No devices were found", 1).status).toBe("none")
  expect(sample("", 127)).toEqual({ hostLabel: "Test host", status: "unavailable", reason: "telemetry" })
  expect(sample("0, NVIDIA, N/A, 64")).toEqual({
    hostLabel: "Test host",
    status: "unavailable",
    reason: "invalid-reading",
  })
  expect(sample("0, GPU, 0, 0").status).toBe("unavailable")
  expect(sample("0, GPU, 65, 64").status).toBe("unavailable")
  expect(sample("", 255, "Permission denied: /secret/private.key")).toEqual({
    hostLabel: "Test host",
    status: "unavailable",
    reason: "connection",
  })
})

test.skipIf(process.platform === "win32")(
  "the fixed query reads only AMD DRM cards, converts byte counters, and tolerates a missing NVIDIA CLI",
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "openscience-gpu-metrics-"))
    try {
      for (const [card, vendor] of [
        ["card0", "0x1002"],
        ["card0-HDMI-A-1", "0x1002"],
        ["card1", "0x8086"],
      ]) {
        const device = path.join(root, card, "device")
        await fs.mkdir(device, { recursive: true })
        await fs.writeFile(path.join(device, "vendor"), vendor + "\n")
        await fs.writeFile(path.join(device, "mem_info_vram_used"), "1049088\n")
        await fs.writeFile(path.join(device, "mem_info_vram_total"), "8589934592\n")
        await fs.writeFile(path.join(device, "product_name"), "AMD Radeon\n")
      }
      const command = SshAdapter.GPU_QUERY.replace("/sys/class/drm", '"$DRM"')
      const result = Bun.spawnSync(["/bin/sh", "-c", command], { env: { PATH: root, DRM: root } })
      expect(sample(result.stdout.toString(), result.exitCode)).toEqual({
        hostLabel: "Test host",
        status: "available",
        observedAt: expect.any(Number),
        gpus: [{ vendor: "amd", index: 0, name: "AMD Radeon", memoryUsedMiB: 1.00048828125, memoryTotalMiB: 8192 }],
      })
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  },
)

test("the settings route distinguishes an unverified host and a removed host without creating a connection", async () => {
  const settings = await ComputeSettings.addSshHost({
    label: "Telemetry fixture",
    host: "example.invalid",
    scheduler: "none",
    concurrency: 1,
  })
  const host = settings.ssh_hosts.findLast((entry) => entry.label === "Telemetry fixture")!
  const url = "/ssh/" + host.id + "/gpus"
  try {
    const response = await ComputeSettingsRoutes().request(url)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(await response.json()).toEqual({ hostLabel: "Telemetry fixture", status: "unverified" })
  } finally {
    await ComputeSettings.removeSshHost(host.id)
  }
  expect((await ComputeSettingsRoutes().request(url)).status).toBe(404)
})
