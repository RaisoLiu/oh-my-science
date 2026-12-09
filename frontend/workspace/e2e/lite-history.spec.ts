import type { Locator, Page, Route } from "@playwright/test"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

async function history(page: Page, intercept: (route: Route) => Promise<void>) {
  const project = (await createSdk().global.project.create({ name: "Field observations" })).data!
  const sdk = createSdk(project.worktree)
  const messages = Array.from({ length: 84 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: `Observation ${String(i + 1).padStart(2, "0")}. ${i % 2 ? "The recorded values agree with the reference measurement." : "Compare the sample with the reference measurement."}`,
  }))
  const { data } = await sdk.session.importClaudeScience(
    {
      transcript: new File([JSON.stringify({ title: "Review the field observations", messages })], "field-notes.json", {
        type: "application/json",
      }),
    },
    { throwOnError: true, headers: { "x-openscience-project": project.id } },
  )
  let initial = 0
  await page.route(
    (url) => url.pathname === `/session/${data.sessionID}/message`,
    async (route) => {
      const limit = Number(new URL(route.request().url()).searchParams.get("limit"))
      if (!initial) initial = limit
      if (limit === initial) return route.continue()
      await intercept(route)
    },
  )
  await page.goto(`/lite?project=${project.id}&session=${data.sessionID}`)
  const transcript = page.getByTestId("lite-transcript")
  await expect(transcript.getByText(/^Observation 84\./)).toBeInViewport()
  await expect(transcript.getByText(/^Observation 01\./)).toHaveCount(0)
  return { transcript, scroller: page.locator(".lite-scroll") }
}

async function visibleArticle(transcript: Locator) {
  const text = await transcript.getByRole("article").evaluateAll((articles) => {
    const box = articles[0].closest(".lite-scroll")!.getBoundingClientRect()
    const visible = articles.find((article) => {
      const rect = article.getBoundingClientRect()
      return rect.top > box.top + 80 && rect.bottom < box.bottom
    })
    if (!visible) throw new Error("Expected a fully visible observation")
    return visible.textContent!.trim()
  })
  return transcript.getByRole("article").filter({ hasText: text })
}

test.beforeEach(() => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Imports a long conversation in a disposable project.")
})

test("scrolling up loads successive history pages and keeps the passage being read in place", async ({
  page,
}, info) => {
  const release = Promise.withResolvers<void>()
  let reads = 0
  const { transcript, scroller } = await history(page, async (route) => {
    reads++
    await release.promise
    await route.continue()
  })
  expect(reads).toBe(0)
  await scroller.hover()
  await page.mouse.wheel(0, -12000)
  await expect.poll(() => reads).toBe(1)
  await page.screenshot({ path: info.outputPath("lite-earlier-messages.png"), animations: "disabled" })
  await page.mouse.wheel(0, -150)
  await page.mouse.wheel(0, 260)
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
  const anchor = await visibleArticle(transcript)
  const y = (await anchor.boundingBox())!.y
  release.resolve()
  await expect(transcript.getByText(/^Observation 25\./)).toBeAttached()
  await expect.poll(async () => Math.abs((await anchor.boundingBox())!.y - y)).toBeLessThan(2)
  expect(reads).toBe(1)
  await page.mouse.wheel(0, -12000)
  await expect(transcript.getByText(/^Observation 01\./)).toBeAttached()
  await page.mouse.wheel(0, -12000)
  await expect(transcript.getByText(/^Observation 01\./)).toBeInViewport()
  await expect(transcript.getByRole("article")).toHaveCount(84)
  await expect(page.getByRole("button", { name: "Load earlier messages" })).toBeHidden()
  expect(reads).toBe(2)
})

test("keyboard scrolling can load history on a narrow screen and a failed page can be retried", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  let attempts = 0
  const { transcript, scroller } = await history(page, async (route) => {
    if (++attempts === 1) {
      await route.fulfill({ status: 503, json: { error: "History temporarily unavailable" } })
      return
    }
    await route.continue()
  })
  await scroller.focus()
  await scroller.evaluate((el) => {
    el.scrollTop = 360
  })
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(360)
  await page.keyboard.press("PageUp")
  await expect.poll(() => attempts).toBe(1)
  const retry = transcript.getByRole("button", { name: /load earlier|retry/i })
  await expect(retry).toBeEnabled()
  await retry.click()
  await expect(transcript.getByText(/^Observation 25\./)).toBeAttached()
  expect(attempts).toBe(2)
})

test("an upward wheel gesture loads history even when the recent messages fit on screen", async ({ page }) => {
  const project = (await createSdk().global.project.create({ name: "Sparse field notes" })).data!
  const sdk = createSdk(project.worktree)
  const session = (await sdk.session.create({ title: "Sparse observations" })).data!
  for (const text of ["First field note", ...Array<string>(36).fill(""), "Latest field note"]) {
    await sdk.session.prompt(
      { sessionID: session.id, noReply: true, parts: [{ type: "text", text }] },
      { throwOnError: true },
    )
  }
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const transcript = page.getByTestId("lite-transcript")
  await expect(transcript.getByText("Latest field note")).toBeInViewport()
  await expect(transcript.getByText("First field note")).toHaveCount(0)
  const scroller = page.locator(".lite-scroll")
  expect(await scroller.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  await scroller.hover()
  await page.mouse.wheel(0, -100)
  await expect(transcript.getByText("First field note")).toBeInViewport()
  await expect(transcript.getByRole("button", { name: "Load earlier messages" })).toBeHidden()
})
