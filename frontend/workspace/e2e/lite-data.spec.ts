import { readFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "./fixtures"
import { createSdk } from "./utils"

test("S3 and GCS import objects directly into the project, with a binary file fallback", async ({ page }, info) => {
  test.skip(process.env.OPENSCIENCE_E2E_MODE !== "isolated", "Creates real project files on the isolated server.")
  const project = (await createSdk().global.project.create({ name: "Dataset import" })).data!
  const csv = "ID,DATE,ELEMENT,DATA_VALUE\nITE00100554,17630101,TMAX,-36\n"
  const signed = "https://fixture.s3.us-east-2.amazonaws.com/clock.csv?X-Amz-Signature=not-a-real-signature"
  const gcs = "https://storage.googleapis.com/download/storage/v1/b/fixture/o/research%2Fmeasurements.csv?alt=media"
  const requestsToServer: string[] = []
  page.on("request", (r) => {
    if (new URL(r.url()).hostname.match(/^(localhost|127\.0\.0\.1)$/))
      requestsToServer.push(r.url(), r.postData() ?? "")
  })
  for (const url of [signed, gcs])
    await page
      .context()
      .route(url, (route) =>
        route.fulfill({ body: csv, contentType: "text/csv", headers: { "access-control-allow-origin": "*" } }),
      )
  await page.goto(`/lite?project=${project.id}`)
  await page.getByRole("button", { name: "研究", exact: true }).click()
  await page.getByRole("navigation", { name: "研究流程" }).getByRole("button", { name: "資料", exact: true }).click()
  const panel = page.getByRole("region", { name: "資料集匯入" })
  const importButton = panel.getByRole("button", { name: "匯入專案" })
  await panel.getByLabel("物件 HTTPS 網址").fill(signed)
  await panel.getByLabel("專案檔名").fill("climate.csv")
  await importButton.click()
  await expect(panel.getByRole("status")).toContainText("已匯入")
  await expect(panel.getByLabel("物件 HTTPS 網址")).toHaveValue("")
  const stored = (name: string) => readFile(path.join(project.worktree, "datasets", name))
  expect((await stored("climate.csv")).toString()).toBe(csv)
  expect(requestsToServer.join("\n")).not.toContain("not-a-real-signature")
  await panel.getByLabel("物件 HTTPS 網址").fill("https://storage.googleapis.com/fixture/research/measurements.csv")
  await importButton.click()
  await expect(panel.getByRole("status")).toContainText("專案已有相同內容")
  await panel.getByRole("button", { name: "本機檔案" }).click()
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lJkAAAAASUVORK5CYII=",
    "base64",
  )
  await panel.getByLabel("選擇資料檔").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: png })
  await importButton.click()
  await expect(panel.getByRole("status")).toContainText("datasets/pixel.png")
  expect(await stored("pixel.png")).toEqual(png)
  await page.screenshot({ path: info.outputPath("lite-datasets.png") })
  await panel
    .getByLabel("選擇資料檔")
    .setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: Buffer.from([1, 2, 3]) })
  await importButton.click()
  await expect(panel.getByRole("alert")).toContainText("內容不同")
  expect(await stored("pixel.png")).toEqual(png)
})
