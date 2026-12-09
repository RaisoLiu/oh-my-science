import z from "zod"
import { SshAdapter } from "./adapter"

export namespace SshGpuMemory {
  const Device = z.object({
    vendor: z.enum(["amd", "nvidia"]),
    index: z.number().int().nonnegative(),
    name: z.string().min(1).max(256),
    memoryUsedMiB: z.number().nonnegative(),
    memoryTotalMiB: z.number().positive(),
  })
  const Host = z.object({ hostLabel: z.string() })
  const Sample = Host.extend({ observedAt: z.number().int() })
  export const Reading = z
    .discriminatedUnion("status", [
      Sample.extend({
        status: z.literal("available"),
        gpus: Device.array().min(1),
        partial: z.literal(true).optional(),
      }),
      Sample.extend({ status: z.literal("none") }),
      Host.extend({ status: z.literal("unverified") }),
      Host.extend({ status: z.literal("unavailable"), reason: z.enum(["connection", "telemetry", "invalid-reading"]) }),
    ])
    .meta({ ref: "SshGpuMemoryReading" })
  export type Reading = z.infer<typeof Reading>

  export function reading(hostLabel: string, result: Awaited<ReturnType<typeof SshAdapter.queryGpuMemory>>): Reading {
    if (result.code === null || result.code === 255 || result.error)
      return { hostLabel, status: "unavailable", reason: "connection" }
    const gpus: z.infer<typeof Device>[] = []
    const seen = new Set<string>()
    let invalid = false
    let nvidiaPresent = false
    let nvidiaEnumerated = false
    for (const line of result.stdout.toString("utf8").split("\n")) {
      const row = line.trim()
      if (!row) continue
      if (row === "NVIDIA-DRM") {
        nvidiaPresent = true
        continue
      }
      if (row === "NVIDIA-QUERY-OK" || /^No devices were found\.?$/i.test(row)) {
        nvidiaEnumerated = true
        continue
      }
      const amd = row.startsWith("AMD\t")
      const cells = amd
        ? row.match(/^AMD\t(\d+)\t([^\t]+)\t(\d+)\t(\d+)$/)
        : row.match(/^(\d+),\s*(.+),\s*(\d+),\s*(\d+)$/)
      if (!amd && !cells && result.code !== 0) continue
      const unit = amd ? 1_048_576 : 1
      const device =
        cells &&
        Device.safeParse({
          vendor: amd ? "amd" : "nvidia",
          index: Number(cells[1]),
          name: cells[2].trim(),
          memoryUsedMiB: Number(cells[3]) / unit,
          memoryTotalMiB: Number(cells[4]) / unit,
        })
      const key = device?.success && device.data.vendor + ":" + device.data.index
      if (!device?.success || !key || seen.has(key) || device.data.memoryUsedMiB > device.data.memoryTotalMiB) {
        invalid = true
        continue
      }
      seen.add(key)
      gpus.push(device.data)
    }
    const missing = !nvidiaEnumerated && result.code !== 0 && (result.code !== 127 || nvidiaPresent)
    if (gpus.length)
      return {
        hostLabel,
        status: "available",
        observedAt: Date.now(),
        gpus,
        ...(invalid || missing ? { partial: true } : {}),
      }
    if (invalid) return { hostLabel, status: "unavailable", reason: "invalid-reading" }
    if (nvidiaEnumerated) return { hostLabel, status: "none", observedAt: Date.now() }
    return { hostLabel, status: "unavailable", reason: "telemetry" }
  }

  export async function read(host: SshAdapter.Host, signal: AbortSignal): Promise<Reading> {
    if (
      !host.host_key ||
      !host.fingerprint ||
      (host.proxy_jump && host.proxy_jump.split(",").length !== host.proxy_jump_host_keys?.length)
    )
      return { hostLabel: host.label, status: "unverified" }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    const result = await SshAdapter.queryGpuMemory(host, deadline).catch(() => undefined)
    if (!result) return { hostLabel: host.label, status: "unavailable", reason: "connection" }
    return reading(host.label, result)
  }
}
