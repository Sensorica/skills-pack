import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type ForgeDeps, gather, sh } from "./Gather.ts"

// A PR whose author rebased could not be gathered again. Gather fetched `pull/N/head` into
// `refs/pr/N` without `+`, git refused the non-fast-forward update, and the gather died on a bare `git fetch -q:`.
describe("a PR whose head was rewritten", () => {
  const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example" } }); if (r.exitCode !== 0) throw new Error(r.stderr.toString()); return r.stdout.toString().trim() }

  test("gathers again after a force-push, at the new head", async () => {
    const root = mkdtempSync(join(tmpdir(), "regather-")), bare = join(root, "origin.git"), work = join(root, "seed"), dir = join(root, "checkout")
    git(root, "init", "-q", "--bare", "-b", "main", bare)
    git(root, "init", "-q", "-b", "main", work)
    mkdirSync(join(work, "src"))
    writeFileSync(join(work, "src", "relay.rs"), "fn relay() {}\n")
    git(work, "add", "."); git(work, "commit", "-q", "-m", "base"); git(work, "push", "-q", bare, "main")
    writeFileSync(join(work, "src", "relay.rs"), "fn relay() { heartbeat() }\n")
    git(work, "commit", "-q", "-am", "feat: heartbeat")
    const first = git(work, "rev-parse", "HEAD")
    git(work, "push", "-q", bare, `${first}:refs/pull/7/head`)
    git(root, "clone", "-q", bare, dir)
    git(dir, "config", "remote.origin.url", "git@github.com:acme/relay.git")
    git(dir, "config", `url.${bare}.insteadOf`, "git@github.com:acme/relay.git")

    let head = first
    const deps: ForgeDeps = {
      gh: (args) => {
        if (args[0] === "repo") return JSON.stringify({ nameWithOwner: "acme/relay" })
        if (args[0] === "pr" && args[1] === "list") return "[]"
        if (args[0] === "api") return JSON.stringify({ data: { viewer: { login: "me" }, repository: { pullRequest: { comments: { nodes: [] }, reviews: { nodes: [] }, mine: { nodes: [] }, reviewThreads: { nodes: [] } } } } })
        return JSON.stringify({ number: 7, title: "feat: heartbeat", url: "https://github.com/acme/relay/pull/7", author: { login: "alice" }, isDraft: false, baseRefName: "main", headRefName: "feat/hb", headRefOid: head, body: "b", createdAt: "2026-10-20T00:00:00Z",
          commits: [{ oid: head, messageHeadline: "feat: heartbeat", authors: [{ login: "alice" }], committedDate: "2026-10-20T00:00:00Z" }], files: [{ path: "src/relay.rs", additions: 1, deletions: 1 }],
          statusCheckRollup: [], state: "OPEN", reviewDecision: "", reviews: [], updatedAt: "2026-10-21T00:00:00Z" })
      },
      gitea: () => { throw new Error("no gitea here") },
      viewed: () => ({}),
    }
    const out = join(dir, ".local", "forge")
    expect((await gather("7", dir, out, false, false, deps)).data.headSha).toBe(first)

    // the author rewrites the commit and force-pushes: the new head is not a descendant of the old one
    git(work, "commit", "-q", "--amend", "-m", "feat: heartbeat, reworded")
    head = git(work, "rev-parse", "HEAD")
    expect(head).not.toBe(first)
    git(work, "push", "-q", "--force", bare, `${head}:refs/pull/7/head`)

    const again = await gather("7", dir, out, false, false, deps)
    expect(again.data.headSha).toBe(head)
    expect(git(dir, "rev-parse", "refs/pr/7")).toBe(head)
  }, 60_000)
})

describe("a failing git command", () => {
  test("names git's reason, the last line it prints, not the From line a fetch opens with", () => {
    const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", ...a], { cwd, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example" } })
    const root = mkdtempSync(join(tmpdir(), "gather-err-")), bare = join(root, "o.git"), work = join(root, "w")
    git(root, "init", "-q", "--bare", "-b", "main", bare); git(root, "init", "-q", "-b", "main", work)
    writeFileSync(join(work, "a"), "1\n"); git(work, "add", "."); git(work, "commit", "-q", "-m", "one")
    git(work, "push", "-q", bare, "HEAD:refs/pull/7/head"); git(work, "fetch", "-q", bare, "refs/pull/7/head:refs/pr/7")
    git(work, "commit", "-q", "--amend", "-m", "one, rewritten"); git(work, "push", "-q", "--force", bare, "HEAD:refs/pull/7/head")
    git(work, "reset", "-q", "--hard", "refs/pr/7")
    // a fetch refused as non-fast-forward prints "From <remote>" first and the reason after it (and, with -q, no
    // reason at all); the reason is the line naming the refused update, in whatever language git speaks here
    expect(() => sh(["git", "fetch", bare, "refs/pull/7/head:refs/pr/7"], work)).toThrow(/^git fetch \S+: .*refs\/pull\/7\/head -> refs\/pr\/7/)
  })
})
