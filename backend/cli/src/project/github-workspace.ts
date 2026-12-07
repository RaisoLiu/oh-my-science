import z from "zod"
import { GitHubApp } from "./github-app"
import { GitHubPublish } from "./github-publish"
import { ProjectTrust } from "./trust"
import { Instance } from "./instance"
import { AuthoritySignal } from "./authority-signal"
import { CredentialLifecycle } from "@/credentials/lifecycle"

export namespace GitHubWorkspace {
  const sha = z.string().regex(/^[a-f0-9]{40}$/)
  export const Repository = z
    .string()
    .regex(/^[a-z0-9-]+\/[a-z0-9_.-]+$/i)
    .refine((s) => !/^\.{1,2}$/.test(s.split("/")[1]))
  export const Target = z.object({ repository: Repository, branch: z.string().min(1).max(240), commit: sha })
  export type Target = z.infer<typeof Target>
  export const Draft = Target.extend({
    base: z.string().trim().min(1).max(240),
    title: z.string().trim().min(1).max(256),
  }).strict()
  const issue = z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullable(),
    pull_request: z.unknown().optional(),
  })
  const check = z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() })
  const ref = z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }).nullable(), sha })
  const pr = z.object({ number: z.number().int().positive(), draft: z.boolean(), base: ref, head: ref })

  export async function issues(repository: string, signal: AbortSignal) {
    const app = await GitHubApp.installation(repository, "read", signal, { issues: "read" })
    const rows = await GitHubApp.api(
      "/repos/" + repository + "/issues?state=open&per_page=30",
      app.token,
      issue.array(),
      signal,
    )
    return rows
      .filter((row) => !row.pull_request)
      .map(({ number, title, body }) => ({
        number,
        title,
        body,
        url: "https://github.com/" + repository + "/issues/" + number,
      }))
  }

  export async function checks(target: Target, signal: AbortSignal) {
    const app = await GitHubApp.installation(target.repository, "read", signal, { checks: "read" })
    const result = await GitHubApp.api(
      "/repos/" + target.repository + "/commits/" + target.commit + "/check-runs?per_page=100",
      app.token,
      z.object({ total_count: z.number(), check_runs: check.array() }),
      signal,
    )
    return { commit: target.commit, total: result.total_count, checks: result.check_runs }
  }

  export async function draft(input: z.infer<typeof Draft>, current: () => Promise<Target>, signal: AbortSignal) {
    const verify = async () => {
      const local = await current()
      if (local.repository !== input.repository || local.branch !== input.branch || local.commit !== input.commit)
        throw new Error("The repository, branch, or commit changed. Refresh and review the new revision.")
    }
    await verify()
    if (input.base === input.branch) throw new Error("Choose a base branch different from the current branch.")
    const app = await GitHubApp.installation(input.repository, "read", signal, { pull_requests: "write" })
    const path = "/repos/" + input.repository + "/pulls"
    const query = new URLSearchParams({
      state: "open",
      head: input.repository.split("/")[0] + ":" + input.branch,
      base: input.base,
    })
    const matches = (item: z.infer<typeof pr>) =>
      item.head.ref === input.branch &&
      item.base.ref === input.base &&
      item.base.repo?.full_name.toLowerCase() === input.repository.toLowerCase() &&
      item.head.repo?.full_name.toLowerCase() === input.repository.toLowerCase()
    const existing = async () => (await GitHubApp.api(path + "?" + query, app.token, pr.array(), signal)).find(matches)
    const receipt = (item: z.infer<typeof pr>) => {
      if (!matches(item) || item.head.sha !== input.commit)
        throw new Error("The pull request points to a different revision. Refresh before continuing.")
      return {
        number: item.number,
        draft: item.draft,
        url: "https://github.com/" + input.repository + "/pull/" + item.number,
      }
    }
    const found = await existing()
    if (found) return receipt(found)
    await verify()
    // Recheck local selection outside the authority lease: its git launches acquire that same lease.
    return CredentialLifecycle.serialized(() =>
      AuthoritySignal.exclusive(async () => {
        await ProjectTrust.require(Instance.project, "repository")
        if ((await GitHubApp.credentialRevision()) !== app.revision)
          throw new Error("The GitHub App connection changed. Refresh before continuing.")
        if ((await GitHubPublish.remote(input.repository, input.branch, app.token, signal)) !== input.commit)
          throw new Error("Push the reviewed revision to GitHub before opening a draft.")
        try {
          return receipt(
            await GitHubApp.api(path, app.token, pr, signal, {
              base: input.base,
              head: input.branch,
              title: input.title,
              draft: true,
            }),
          )
        } catch (error) {
          // A competing request or a lost response can leave a valid open PR.
          const recovered = await existing().catch(() => undefined)
          if (recovered) return receipt(recovered)
          throw error
        }
      }),
    )
  }
}
