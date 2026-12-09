import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("Files written collapses at four files, keeps its open state as files arrive, and opens a file in the viewer", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Writes calibration tables in a disposable workspace.")
  const project = (await createSdk().global.project.create({ name: "Calibration lab" })).data!
  const sdk = createSdk(project.worktree)
  const session = (
    await sdk.session.create({
      title: "Calibration tables",
      permission: [{ permission: "edit", pattern: "*", action: "allow" }],
    })
  ).data!
  await page.goto(`/lite?project=${project.id}&session=${session.id}`)
  const files = page.getByRole("region", { name: "Files written" })
  async function writeTable(n: number) {
    await page.getByRole("textbox", { name: "Message", exact: true }).fill(`Save calibration table ${n}.`)
    await page.getByRole("button", { name: "Send", exact: true }).click()
    await expect(page.getByRole("article", { name: "Assistant reply" })).toHaveCount(n)
    await expect(page.getByTestId("lite-status")).toHaveText("Completed")
  }
  for (const n of [1, 2, 3]) await writeTable(n)
  await expect(files.getByRole("button")).toHaveCount(3)

  await writeTable(4)
  const summary = files.getByText(/^Files written \(\d+\)$/)
  await expect(summary).toHaveText("Files written (4)")
  await expect(files.getByRole("button", { name: /\.md$/ })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("lite-files-written-collapsed.png"), animations: "disabled" })
  await summary.focus()
  await page.keyboard.press("Enter")
  await expect(files.getByRole("button", { name: /\.md$/ })).toHaveCount(4)
  await writeTable(5)
  await expect(summary).toHaveText("Files written (5)")
  await expect(files.getByRole("button", { name: /\.md$/ })).toHaveCount(5)
  await files.getByRole("button", { name: "calibration-5.md" }).click()
  await expect(page.getByRole("heading", { name: "Calibration table 5", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Close panel", exact: true }).click()
  await summary.click()
  await expect(files.getByRole("button", { name: /\.md$/ })).toHaveCount(0)
  await expect(summary).toBeVisible()
})
