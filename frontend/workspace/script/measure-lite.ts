import { chromium, type Page } from "@playwright/test"

// Pass two production session URLs for equivalent data. This types a draft and never submits it.
const [classic, lite, count = "30"] = process.argv.slice(2)
const samples = Number(count)
if (!classic || !lite || !Number.isInteger(samples) || samples < 1)
  throw new Error("Usage: bun script/measure-lite.ts <classic-session-url> <lite-session-url> [samples]")
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
const targets = [
  {
    name: "classic",
    url: classic,
    selector:
      '[data-component="prompt-input"][contenteditable="true"],[data-component="prompt-input"] [contenteditable="true"]',
  },
  { name: "lite", url: lite, selector: 'textarea[aria-label="訊息"]' },
]
async function sample(page: Page, target: (typeof targets)[number]) {
  const sessions = new Set<string>()
  const collect = (request: { url(): string }) => {
    const match = /\/session\/([^/]+)\/message$/.exec(new URL(request.url()).pathname)
    if (match) sessions.add(match[1])
  }
  page.on("request", collect)
  try {
    await page.goto(target.url, { waitUntil: "commit" })
    await page.waitForFunction((selector) => {
      const field = document.querySelector<HTMLElement>(selector)
      if (!field || !field.getBoundingClientRect().height || field.matches(":disabled")) return false
      field.focus()
      return field === document.activeElement
    }, target.selector)
    await page.keyboard.insertText("x")
    const time = await page.evaluate(
      () =>
        new Promise<number>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))),
        ),
    )
    // Collect child history requests for the first second after input, including snapshots started in the background.
    await page.waitForTimeout(1000)
    const retained = await page
      .locator(target.selector)
      .first()
      .evaluate((el) => (el instanceof HTMLTextAreaElement ? el.value : el.textContent)?.includes("x"))
    if (!retained) throw new Error(target.name + ": the draft disappeared after project load")
    await page.locator(target.selector).first().fill("")
    return { milliseconds: Math.round(time), histories: sessions.size }
  } finally {
    page.off("request", collect)
  }
}
try {
  const results: Record<string, Awaited<ReturnType<typeof sample>>[]> = { classic: [], lite: [] }
  const pages = await Promise.all(targets.map(() => browser.newPage({ viewport: { width: 1440, height: 900 } })))
  for (const [index, target] of targets.entries()) await sample(pages[index], target)
  for (let run = 0; run < samples; run++) {
    for (const i of run % 2 === 0 ? [0, 1] : [1, 0]) {
      const target = targets[i]
      results[target.name].push(await sample(pages[i], target))
    }
  }
  const summary = Object.fromEntries(
    Object.entries(results).map(([name, rows]) => {
      const times = rows.map((row) => row.milliseconds).sort((a, b) => a - b)
      const at = (p: number) => times[Math.ceil(times.length * p) - 1]
      return [
        name,
        {
          samples: rows.length,
          min: times[0],
          p50: at(0.5),
          p95: at(0.95),
          max: times.at(-1),
          distinctHistories: Array.from(new Set(rows.map((row) => row.histories))).sort(),
        },
      ]
    }),
  )
  console.log(JSON.stringify({ browser: browser.version(), summary, results }, null, 2))
} finally {
  await browser.close()
}
