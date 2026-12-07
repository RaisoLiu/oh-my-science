import { execFileSync } from "node:child_process"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { test, expect } from "./fixtures"
import { createSdk, trustProject } from "./utils"

test("opens GitHub on demand, initializes a repo and branch, commits a reviewed diff, and recovers from a GitHub error", async ({
  page,
}, info) => {
  const project = (await createSdk().global.project.create({ name: "光譜分析 · GitHub 驗證" })).data!
  const sdk = createSdk(project.worktree)
  await trustProject(sdk, project.worktree)
  const session = (await sdk.session.create({ title: "校正光譜圖表", workspace: "project" })).data!
  const git = (...args: string[]) => execFileSync("git", args, { cwd: project.worktree, encoding: "utf8" }).trim()
  const calls: string[] = []
  page.on("request", (r) => {
    if (r.url().includes("/api/repo/")) calls.push(r.url())
  })

  // Remote fixtures exercise visible failures and retries without publishing to GitHub.
  let attempts = 0
  await page.route("**/api/repo/issues", (r) =>
    ++attempts === 1
      ? r.fulfill({ status: 403, json: { error: "GitHub App needs Issues read access." } })
      : r.fulfill({
          json: [
            {
              number: 18,
              title: "校正參考光譜",
              body: "將積分時間附在圖說。",
              url: "https://github.com/fixture-lab/spectra/issues/18",
            },
          ],
        }),
  )
  await page.route("**/api/repo/checks", (r) =>
    r.fulfill({
      json: {
        commit: git("rev-parse", "HEAD"),
        total: 1,
        checks: [{ name: "verify spectra", status: "completed", conclusion: "success" }],
      },
    }),
  )
  await page.route("**/api/repo/draft", (r) => {
    expect(r.request().postDataJSON()).toEqual({
      repository: "fixture-lab/spectra",
      branch: "analysis/calibration",
      commit: git("rev-parse", "HEAD"),
      base: "main",
      title: "更新校正報告",
    })
    return r.fulfill({ json: { draft: true, number: 21, url: "https://github.com/fixture-lab/spectra/pull/21" } })
  })

  await page.setViewportSize({ width: 1440, height: 1024 })
  await page.goto("/lite?project=" + project.id + "&session=" + session.id)
  await expect(page.getByRole("button", { name: "GitHub", exact: true })).toBeVisible()
  expect(calls).toHaveLength(0)
  await page.getByRole("button", { name: "GitHub", exact: true }).click()
  const panel = page.getByRole("region", { name: "GitHub 儲存庫" })
  await panel.getByRole("button", { name: "在此專案建立 Git 儲存庫" }).click()
  await expect(panel.getByText("本機儲存庫")).toBeVisible()
  git("config", "--local", "user.name", "OpenScience fixture")
  git("config", "--local", "user.email", "fixture@example.test")
  await writeFile(path.join(project.worktree, "report.md"), "# Calibration\n")
  await panel.getByRole("button", { name: "重新整理" }).click()
  await panel.getByLabel("提交訊息").fill("Initial report")
  await panel.getByRole("button", { name: "提交全部變更" }).click()
  await expect(panel.getByText("沒有待提交的變更")).toBeVisible()
  await panel.getByLabel("新分支名稱").fill("analysis/calibration")
  await panel.getByRole("button", { name: "建立並切換分支" }).click()
  await expect(panel.getByText("analysis/calibration", { exact: true })).toBeVisible()
  expect(git("branch", "--show-current")).toBe("analysis/calibration")
  await panel.getByLabel("GitHub 遠端網址").fill("https://github.com/fixture-lab/spectra.git")
  await panel.getByRole("button", { name: "設定 origin" }).click()
  await expect(panel.getByText("fixture-lab/spectra", { exact: true })).toBeVisible()
  expect(git("remote", "get-url", "origin")).toBe("https://github.com/fixture-lab/spectra.git")
  await writeFile(path.join(project.worktree, "report.md"), "# Calibration\nExposure: 30 seconds.\n")
  await panel.getByRole("button", { name: "重新整理" }).click()
  await panel.getByRole("button", { name: "查看已追蹤檔案差異" }).click()
  await expect(panel.locator("pre")).toContainText("+Exposure: 30 seconds.")
  await panel.getByLabel("提交訊息").fill("Document exposure")
  await panel.getByRole("button", { name: "提交全部變更" }).click()
  await expect(panel.getByText("沒有待提交的變更")).toBeVisible()
  expect(git("show", "HEAD:report.md")).toContain("Exposure: 30 seconds.")
  await panel.getByRole("button", { name: "讀取 issues" }).click()
  await expect(panel.getByRole("alert")).toContainText("Issues read access")
  await panel.getByRole("button", { name: "讀取 issues" }).click()
  await panel.getByText("#18 校正參考光譜").click()
  await expect(panel.getByText("將積分時間附在圖說。")).toBeVisible()
  await panel.getByRole("button", { name: "讀取 checks" }).click()
  await expect(panel.getByText("verify spectra · success")).toBeVisible()
  await panel.getByLabel("PR 標題").fill("更新校正報告")
  await panel.getByRole("button", { name: "確認建立草稿 PR" }).click()
  await expect(panel.getByRole("link", { name: "Draft PR #21" })).toHaveAttribute(
    "href",
    "https://github.com/fixture-lab/spectra/pull/21",
  )
  await expect(panel.getByRole("link", { name: "Draft PR #21" })).toBeVisible()
  await page.screenshot({ path: info.outputPath("lite-github-passed.png") })
})
