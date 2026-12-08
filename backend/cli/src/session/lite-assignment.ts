import path from "node:path"
import fs from "node:fs/promises"
import { GitHubPublish } from "@/project/github-publish"
import { SafeFileIO } from "@/file/safe-io"
import type { ReviewTarget } from "./review-target"
import { Session } from "./index"
import { resolveAccessRoute, type AccessRoute } from "./access-route"
import { LiteRoles } from "@/config/lite-roles"
import { Global } from "@/global"
import { Instance } from "@/project/instance"
import { ProjectTrust } from "@/project/trust"
import { FileLease } from "@/util/file-lease"
import { Storage } from "@/storage/storage"
import { SessionFilesystem } from "./filesystem"
import { Identifier } from "@/id/id"

export namespace LiteAssignment {
  export async function pin(
    sessionID: string,
    role: LiteRoles.Role,
    lead: { providerID: string; modelID: string },
    inherited?: string,
  ) {
    Identifier.schema("session").parse(sessionID)
    const key = ["lite_assignment", Instance.project.id, sessionID]
    const providerID = role.providerID ?? lead.providerID
    const modelID = role.modelID ?? lead.modelID
    const route = await resolveAccessRoute(providerID, modelID)
    const selection = await Storage.upsert<LiteRoles.Role & { route: AccessRoute }>(
      key,
      (current) =>
        current ?? {
          ...role,
          providerID,
          modelID,
          route,
          variant: role.modelID ? role.variant : inherited,
        },
    )
    if (selection.id !== role.id) throw new Error("This task belongs to another role")
    if (selection.route !== (await resolveAccessRoute(selection.providerID!, selection.modelID!)))
      throw new Error("The model access route changed; reconnect the saved connection")
    await LiteRoles.validateModel(selection)
    return selection
  }

  const git = async (sessionID: string, cwd: string, args: string[], signal: AbortSignal, writable?: string[]) =>
    (await GitHubPublish.git(sessionID, cwd, args, signal, undefined, { writable, maxBytes: 128 * 1024 })).toString()

  async function repository(parentID: string, cwd: string, access: "read" | "write", signal: AbortSignal) {
    const authorize = (target: string) => SessionFilesystem.authorize({ sessionID: parentID, path: target, access })
    await SessionFilesystem.authorize({ sessionID: parentID, path: cwd, access: "read" })
    if (
      !(await fs.lstat(path.join(cwd, ".git")).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false
          throw e
        },
      ))
    )
      return
    await ProjectTrust.require(Instance.project, "repository")
    await authorize(cwd)
    const common = (
      await git(parentID, cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"], signal)
    ).trim()
    const gitDir = (await git(parentID, cwd, ["rev-parse", "--absolute-git-dir"], signal)).trim()
    await Promise.all([authorize(common), authorize(gitDir), authorize(path.join(common, "objects"))])
    const sha = (await git(parentID, cwd, ["rev-parse", "--verify", "HEAD^{commit}"], signal)).trim()
    if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error("The selected Git folder needs a commit")
    return { root: cwd, common, sha }
  }

  export type Work = {
    revision?: string
    location?: string
    evidence?: string
    hash?: string
    source?: string
    target?: ReviewTarget
  }
  const workKey = (id: string) => ["lite_work", Instance.project.id, Identifier.schema("session").parse(id)]
  async function capture(parentID: string, target: ReviewTarget, signal: AbortSignal): Promise<Work> {
    let source: string
    let evidence: string
    let revision: string | undefined
    if (target.kind === "text") {
      source = "Submitted text"
      evidence = target.text
    } else {
      const owner = target.childID ?? parentID
      if (target.childID && (await Session.get(owner)).parentID !== parentID)
        throw new Error("Select a direct worker of this conversation")
      const cwd = await SessionFilesystem.toolDirectory(owner)
      if (target.kind === "file") {
        const ref = await SessionFilesystem.authorize({
          sessionID: parentID,
          path: path.resolve(cwd, target.path),
          access: "read",
        })
        source = ref.path
        const binding = await SessionFilesystem.bindAuthorization({
          sessionID: parentID,
          authorized: ref,
          access: "read",
        })
        try {
          const file = await SafeFileIO.read(source, { maxBytes: 128 * 1024 })
          await SessionFilesystem.revalidateAuthorization(binding, { path: source, access: "read" })
          if (file.bytes.includes(0)) throw new Error("Choose a UTF-8 text file for review")
          evidence = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes)
        } finally {
          SessionFilesystem.releaseAuthorization(binding)
        }
      } else {
        const repo = await repository(parentID, cwd, "read", signal)
        if (!repo) throw new Error("This folder has no Git commit. Select a file or paste the text to review.")
        revision = repo.sha
        source = cwd
        evidence = await git(parentID, cwd, ["diff", "--no-ext-diff", "--no-textconv", repo.sha, "--"], signal)
        // An untracked artifact is intentionally selected with the file target.
        if (!evidence)
          evidence = await git(
            parentID,
            cwd,
            ["show", "--format=medium", "--no-ext-diff", "--no-textconv", repo.sha, "--"],
            signal,
          )
      }
    }
    return { revision, source, target, evidence, hash: new Bun.CryptoHasher("sha256").update(evidence).digest("hex") }
  }

  export async function reviewStatus(parentID: string, childID: string, signal: AbortSignal) {
    if ((await Session.get(childID)).parentID !== parentID)
      throw new Error("Review does not belong to this conversation")
    const saved = await Storage.read<Work>(workKey(childID))
    if (!saved.target) throw new Error("This worker has no review snapshot")
    const fresh = await capture(parentID, saved.target, signal)
    return {
      source: saved.source,
      revision: saved.revision,
      hash: saved.hash,
      stale: fresh.hash !== saved.hash || fresh.revision !== saved.revision,
    }
  }

  export async function prepare(
    role: LiteRoles.Role,
    childID: string,
    parentID: string,
    target: ReviewTarget | undefined,
    signal: AbortSignal,
  ) {
    if (role.id !== "reviewer" && role.access !== "write") {
      await SessionFilesystem.shareWorkingDirectory({ parentSessionID: parentID, childSessionID: childID })
      await SessionFilesystem.pinAssignmentWrites(childID, null)
      return
    }
    await using _ = await FileLease.acquire(path.join(Global.Path.data, "lite-work", childID), 30_000, signal)
    const key = workKey(childID)
    const prior = await Storage.read<Work>(key).catch((e) => {
      if (Storage.NotFoundError.isInstance(e)) return
      throw e
    })
    if (prior) return prior
    if (role.id === "reviewer") {
      const work = await capture(parentID, target ?? { kind: "git" }, signal)
      await SessionFilesystem.pinAssignmentWrites(childID, null)
      await Storage.write(key, work)
      return work
    }
    const scratch = await SessionFilesystem.workspace(childID)
    const cwd = await SessionFilesystem.toolDirectory(parentID)
    const repo = await repository(parentID, cwd, "write", signal)
    let location = scratch
    if (repo) {
      location = path.join(scratch, "checkout")
      const branch = "openscience/" + childID
      const exists = await fs.lstat(path.join(location, ".git")).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false
          throw e
        },
      )
      if (exists) {
        const current = (await git(childID, location, ["rev-parse", "--abbrev-ref", "HEAD"], signal)).trim()
        if (current !== branch) throw new Error("Existing checkout belongs to another branch")
      } else {
        await git(parentID, cwd, ["worktree", "add", "-b", branch, "--", location, repo.sha], signal, [
          scratch,
          repo.common,
        ])
      }
      await SessionFilesystem.grant({
        sessionID: childID,
        path: location,
        access: "write",
        scope: "session",
        source: "api",
      })
    }
    await SessionFilesystem.setWorkingRoot(childID, repo ? location : "scratch")
    await SessionFilesystem.pinAssignmentWrites(childID, location)
    const work: Work = { revision: repo?.sha, location }
    await Storage.write(key, work)
    return work
  }
}
