import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { datasetByteLimit } from "@synsci/util/dataset"
import { Instance } from "../../src/project/instance"
import { FileRoutes } from "../../src/server/routes/file"
import { tmpdir } from "../fixture/fixture"

test("dataset imports preserve binary bytes, stay within the project, and never replace an existing file", async () => {
  await using project = await tmpdir()
  await Instance.provide({
    directory: project.path,
    fn: async () => {
      const router = FileRoutes()
      const put = (file: string, content: string, expectedRevision?: string) =>
        router.request("/file/content", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: file, content, encoding: "base64", expectedRevision }),
        })
      const data = Buffer.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a, 0, 255])
      const name = "datasets/sample.h5"
      expect((await put(name, data.toString("base64"), "absent")).status).toBe(200)
      expect(await fs.readFile(path.join(project.path, name))).toEqual(data)
      expect((await put(name, Buffer.from("different").toString("base64"), "absent")).status).toBe(409)
      expect(await fs.readFile(path.join(project.path, name))).toEqual(data)
      expect((await put("datasets/invalid.h5", "bad !", "absent")).status).toBe(400)
      expect((await put("datasets/invalid.h5", "YQ==")).status).toBe(400)
      expect(
        (await put("datasets/invalid.h5", "A".repeat(4 * Math.ceil(datasetByteLimit / 3) + 4), "absent")).status,
      ).toBe(413)
      expect((await put("../outside.h5", data.toString("base64"), "absent")).status).toBeGreaterThanOrEqual(400)
      expect(await Bun.file(path.join(project.path, "datasets/invalid.h5")).exists()).toBe(false)
      await Instance.dispose()
    },
  })
})
