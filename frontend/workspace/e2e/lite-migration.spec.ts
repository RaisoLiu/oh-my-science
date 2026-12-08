import { execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("a selected Claude Science export becomes a local chat with browsable files and can continue", async ({
  page,
}, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Uses an isolated project and local deterministic model.")
  const dir = await mkdtemp(path.join(tmpdir(), "science-export-"))
  try {
    await writeFile(path.join(dir, "report.md"), "# Imported observation\n\nMeasured a pendulum period of 1.8 seconds.")
    execFileSync("git", ["-C", dir, "init", "-q"])
    execFileSync("git", ["-C", dir, "add", "report.md"])
    const tree = execFileSync("git", ["-C", dir, "write-tree"], { encoding: "utf8" }).trim()
    const zip = execFileSync("git", ["-C", dir, "archive", "--format=zip", tree])
    const project = (await createSdk().global.project.create({ name: "Pendulum lab" })).data!
    await page.goto(`/lite?project=${project.id}&session=new`)
    await page.getByRole("button", { name: "Project manager", exact: true }).click()
    await page.getByRole("button", { name: "Import from Claude Science", exact: true }).click()
    const panel = page.getByRole("region", { name: "Import from Claude Science", exact: true })
    await panel.getByLabel("Import destination project").selectOption(project.id)
    await panel.getByLabel("Conversation JSON").setInputFiles({
      name: "pendulum.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          title: "Pendulum measurements",
          messages: [
            { role: "user", content: "What did we measure?" },
            { role: "assistant", content: "The period was 1.8 seconds." },
          ],
        }),
      ),
    })
    await panel
      .getByLabel("Artifact ZIP")
      .setInputFiles({ name: "artifacts.zip", mimeType: "application/zip", buffer: zip })
    await panel
      .getByLabel("Additional research files")
      .setInputFiles({ name: "readings.csv", mimeType: "text/csv", buffer: Buffer.from("period\n1.8\n") })
    await panel.getByRole("button", { name: "Copy to project" }).click()
    await expect(panel.getByRole("status")).toContainText("Messages: 2 · Files: 2")
    await page.screenshot({ path: info.outputPath("lite-science-import.png") })
    await panel.getByRole("button", { name: "Continue research" }).click()
    await expect(page.getByTestId("lite-transcript")).toContainText("The period was 1.8 seconds.")
    await page.getByRole("button", { name: "Files", exact: true }).click()
    await page.getByRole("button", { name: "Conversation artifacts", exact: true }).click()
    for (const name of ["claude-science", "artifacts", "report.md"])
      await page.getByRole("button", { name, exact: true }).click()
    await expect(page.getByRole("heading", { name: "Imported observation" })).toBeVisible()
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("Reply with E2E_OK_774321")
    await page.getByRole("button", { name: "Send", exact: true }).click()
    await expect(page.locator('[data-role="assistant"]').getByText("E2E_OK_774321", { exact: true })).toBeVisible({
      timeout: 20000,
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
