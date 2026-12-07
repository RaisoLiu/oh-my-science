import { chromium } from "@playwright/test"
import { createOpenScienceClient } from "@synsci/sdk/v2/client"

const [baseUrl, count = "30"] = process.argv.slice(2)
const samples = Number(count)
if (!baseUrl || !Number.isInteger(samples) || samples < 1)
  throw new Error("Usage: bun script/measure-lite-turns.ts <isolated echo server URL> [samples]")
const global = createOpenScienceClient({ baseUrl, throwOnError: true })
if ((await global.config.get()).data.model !== "e2e/echo")
  throw new Error("Start an isolated OpenScience server with the e2e/echo model.")
const project = (await global.global.project.create({ name: "Lite interaction benchmark" })).data
const api = createOpenScienceClient({ baseUrl, projectID: project.id, directory: project.worktree, throwOnError: true })
const session = (await api.session.create({ title: "Interaction benchmark" })).data
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
type Reading = {
  marker: string
  click?: number
  feedback?: number
  accepted?: number
  received?: number
  painted?: number
}
declare global {
  interface Window {
    liteSample: Reading
    liteStream: boolean
  }
}
try {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    const afterPaint = (record: (t: number) => void) =>
      requestAnimationFrame(() => requestAnimationFrame(() => record(performance.now())))
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = async (...args) => {
      const response = await fetchOriginal(...args)
      if (!response.body || !response.url.includes("/runtime/events")) return response
      const decoder = new TextDecoder()
      let buffer = ""
      window.liteStream = true
      const copy = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, out) {
            const now = performance.now()
            buffer += decoder.decode(chunk, { stream: true })
            const lines = buffer.split("\n")
            buffer = lines.pop() ?? ""
            for (const line of lines) {
              if (!line.startsWith("data:")) continue
              const item = JSON.parse(line.substring(5))
              const s = window.liteSample
              if (!s || s.click === undefined) continue
              if (item.type === "runtime.accepted") s.accepted ??= now
              if (
                item.type === "message.part.updated" &&
                item.properties.part?.type === "text" &&
                item.properties.part.text === s.marker
              )
                s.received ??= now
            }
            out.enqueue(chunk)
          },
        }),
      )
      return new Response(copy, { status: response.status, headers: response.headers })
    }
    addEventListener(
      "click",
      (ev) => {
        const button = ev.target instanceof Element ? ev.target.closest("button") : undefined
        if (button?.getAttribute("aria-label") === "送出") window.liteSample.click = performance.now()
      },
      true,
    )
    new MutationObserver(() => {
      const s = window.liteSample
      if (s?.click === undefined) return
      const status = document.querySelector('[data-testid="lite-status"]')?.textContent?.trim()
      if (s.feedback === undefined && status === "正在送出")
        afterPaint((t) => {
          s.feedback ??= t
        })
      if (s.received !== undefined && s.painted === undefined) {
        const rendered = [
          ...document.querySelectorAll<HTMLElement>('.lite-turn[data-role="assistant"] .lite-turn-body'),
        ].some((el) => el.innerText.includes(s.marker) && el.getBoundingClientRect().height > 0)
        if (rendered)
          afterPaint((t) => {
            s.painted ??= t
          })
      }
    }).observe(document, { childList: true, characterData: true, subtree: true })
  })
  const connected = page.waitForRequest((request) => new URL(request.url()).pathname === "/runtime/events")
  await page.goto(`${baseUrl}/lite?project=${project.id}&session=${session.id}`)
  await connected
  const rows = []
  for (let i = 0; i < samples; i++) {
    const marker = "E2E_OK_" + (1000 + i)
    await page.evaluate((marker) => {
      window.liteSample = { marker }
    }, marker)
    await page.getByRole("textbox", { name: "訊息", exact: true }).fill("Reply with " + marker)
    await page.getByRole("button", { name: "送出", exact: true }).click()
    await page
      .waitForFunction(
        () =>
          window.liteSample.painted !== undefined &&
          document.querySelector('[data-testid="lite-status"]')?.textContent?.trim() === "已完成",
      )
      .catch(async (error) => {
        throw new Error(
          JSON.stringify(
            await page.evaluate(() => ({
              sample: window.liteSample,
              stream: window.liteStream,
              status: document.querySelector('[data-testid="lite-status"]')?.textContent,
            })),
          ) + String(error),
        )
      })
    const s = await page.evaluate(() => window.liteSample)
    if (
      s.click === undefined ||
      s.feedback === undefined ||
      s.accepted === undefined ||
      s.received === undefined ||
      s.painted === undefined
    )
      throw new Error("Missing event: " + JSON.stringify(s))
    rows.push({
      feedbackMs: Math.round(s.feedback - s.click),
      acceptedToTextMs: Math.round(s.received - s.accepted),
      textToPaintMs: Math.round(s.painted - s.received),
    })
  }
  console.log(JSON.stringify({ browser: browser.version(), samples, rows }, null, 2))
} finally {
  await browser.close()
}
