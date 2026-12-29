import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gather, stackOf, type ForgeDeps } from "./Gather.ts"
import { all, checkOf, conversationOfGitea, decisionOf, giteaApi, giteaPulse, giteaToken, postPending, remoteOf, reviewCommentOf, stackPRsOf, viewOf, type Api, type GiteaRaw } from "./Gitea.ts"
import { changes, pulseOf } from "./Watch.ts"

const raw = JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "gitea-pr.json"), "utf8")) as GiteaRaw
const md = (s: string) => `<p>${s}</p>`

/** A fake API answering from the fixture, recording every call. */
function fakeApi(calls: { path: string; init?: { method?: string; body?: unknown } }[] = []): Api {
  return async (path, init) => {
    calls.push({ path, init })
    const p = path.split("?")[0]!, page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1)
    const list = (xs: unknown[]) => (page === 1 ? xs : [])
    if (p === "/user") return { login: raw.me }
    if (p.endsWith("/pulls/7")) return raw.pr
    if (p.endsWith("/pulls/7/commits")) return list(raw.commits)
    if (p.endsWith("/pulls/7/files")) return list(raw.files)
    if (p.endsWith("/pulls/7/reviews") && init?.method === "POST") return { id: 99, state: "PENDING" }
    if (p.endsWith("/pulls/7/reviews")) return list(raw.reviews)
    if (p.endsWith("/reviews/99")) return { id: 99, state: "PENDING", html_url: "https://gitea.example/acme/relay/pulls/7#r99" }
    if (p.endsWith("/reviews/99/comments")) return [{ id: 1 }, { id: 2 }]
    if (p.endsWith("/status")) return raw.status
    if (p.endsWith("/issues/7/comments")) return raw.issueComments
    const rc = /\/reviews\/(\d+)\/comments$/.exec(p)
    if (rc) return raw.reviewComments[rc[1]!] ?? []
    if (p.endsWith("/pulls")) return list(raw.open)
    throw new Error(`unexpected ${p}`)
  }
}

describe("remoteOf", () => {
  test("tells Gitea and Forgejo hosts from the remote, as the Git skill does", () => {
    expect(remoteOf("git@gitea.com:Acme/relay.git")).toEqual({ forge: "gitea", host: "gitea.com", owner: "Acme", repo: "relay" })
    expect(remoteOf("https://codeberg.org/acme/relay")).toMatchObject({ forge: "gitea", host: "codeberg.org" })
    expect(remoteOf("ssh://git@git.forgejo.example:2222/acme/relay.git")).toMatchObject({ forge: "gitea", host: "git.forgejo.example", owner: "acme", repo: "relay" })
    expect(remoteOf("git@github.com:acme/relay.git", undefined)).toMatchObject({ forge: "github", owner: "acme", repo: "relay" })
  })
  test("a self-hosted instance under another name declares itself in its own repo (niceboard.forge)", () => {
    expect(remoteOf("https://code.acme.example/acme/relay.git", undefined)?.forge).toBe("github")
    expect(remoteOf("https://code.acme.example/acme/relay.git", "gitea")?.forge).toBe("gitea")
  })
  test("a host that names its forge wins over any declaration, and no environment variable switches it", () => {
    expect(remoteOf("git@github.com:acme/relay.git", "gitea")?.forge).toBe("github")
    expect(remoteOf("git@gitea.com:acme/relay.git", "github")?.forge).toBe("gitea")
    const was = process.env.GIT_PLATFORM
    process.env.GIT_PLATFORM = "gitea"
    try { expect(remoteOf("git@github.com:acme/relay.git")?.forge).toBe("github") } finally { if (was === undefined) delete process.env.GIT_PLATFORM; else process.env.GIT_PLATFORM = was }
  })
})

describe("giteaToken", () => {
  const dir = mkdtempSync(join(tmpdir(), "tea-")), cfg = join(dir, "config.yml")
  writeFileSync(cfg, "logins:\n  - name: other\n    url: https://other.example\n    token: other-token\n  - name: main\n    url: https://gitea.example\n    token: tea-token\n")
  test("an environment token goes only to the host it names, then the tea login whose URL matches the host", () => {
    expect(giteaToken("gitea.example", { GITEA_TOKEN: "env-token", GITEA_HOST: "gitea.example" }, cfg)).toBe("env-token")
    expect(giteaToken("gitea.example", { FORGEJO_TOKEN: "fj-token", FORGEJO_HOST: "https://gitea.example/" }, cfg)).toBe("fj-token")
    // a token issued for one forge never reaches another, nor goes out unscoped
    expect(giteaToken("codeberg.org", { GITEA_TOKEN: "env-token", GITEA_HOST: "gitea.example" }, cfg)).toBeUndefined()
    expect(giteaToken("codeberg.org", { FORGEJO_TOKEN: "fj-token" }, cfg)).toBeUndefined()
    expect(giteaToken("gitea.example", { GITEA_TOKEN: "env-token" }, cfg)).toBe("tea-token")
    expect(giteaToken("gitea.example", {}, cfg)).toBe("tea-token")
    expect(giteaToken("nowhere.example", {}, cfg)).toBeUndefined()
    expect(giteaToken("gitea.example", {}, join(dir, "missing.yml"))).toBeUndefined()
  })
})

describe("giteaApi", () => {
  test("sends the token in the Authorization header, never in the URL", async () => {
    let seen: { url: string; headers: Record<string, string> } | undefined
    const f = (async (url: string, init: RequestInit) => { seen = { url, headers: init.headers as Record<string, string> }; return new Response("{}", { status: 200 }) }) as unknown as typeof fetch
    await giteaApi("gitea.example", "s3cret", f)("/repos/a/b/pulls/1")
    expect(seen!.url).toBe("https://gitea.example/api/v1/repos/a/b/pulls/1")
    expect(seen!.url).not.toContain("s3cret")
    expect(seen!.headers.authorization).toBe("token s3cret")
  })
  test("names the missing token when a read is refused", async () => {
    const f = (async () => new Response("", { status: 404 })) as unknown as typeof fetch
    await expect(giteaApi("gitea.example", undefined, f)("/repos/a/b/pulls/1")).rejects.toThrow("no token")
  })
  test("all() walks pages until a short one", async () => {
    const pages: string[] = []
    const api: Api = async (p) => { pages.push(p); const n = Number(/page=(\d+)/.exec(p)![1]); return n < 3 ? Array(50).fill(n) : [3] }
    expect((await all(api, "/x?state=open")).length).toBe(101)
    expect(pages[0]).toBe("/x?state=open&limit=50&page=1")
  })
})

describe("viewOf", () => {
  const v = viewOf(raw)
  test("gives Gather the fields gh pr view gives it", () => {
    expect(v).toMatchObject({ number: 7, title: "feat: add the relay heartbeat", url: "https://gitea.example/acme/relay/pulls/7", author: { login: "alice" }, isDraft: false, baseRefName: "refactor/state", headRefName: "feat/heartbeat", headRefOid: "2222222222222222222222222222222222222222", state: "OPEN", updatedAt: "2026-10-21T09:30:00Z" })
    expect(v.commits[0]).toEqual({ oid: "4444444444444444444444444444444444444444", messageHeadline: "feat: heartbeat timer", authors: [{ login: "alice", name: "Alice" }], committedDate: "2026-10-20T13:50:00Z" })
    expect(v.commits[1]!.authors[0]!.login ?? v.commits[1]!.authors[0]!.name).toBe("Alice Example")
    expect(v.files).toEqual([{ path: "src/relay.rs", additions: 12, deletions: 3 }, { path: "src/heartbeat.rs", additions: 40, deletions: 0 }])
  })
  test("review states read as GitHub's words; a review request and the pending review are not listed", () => {
    expect(v.reviews).toEqual([{ author: { login: "bob" }, state: "CHANGES_REQUESTED", submittedAt: "2026-10-21T08:00:00Z" }, { author: { login: "carol" }, state: "APPROVED", submittedAt: "2026-10-21T08:30:00Z" }])
  })
  test("merged and closed states", () => {
    expect(viewOf({ ...raw, pr: { ...raw.pr, state: "closed", merged: true } }).state).toBe("MERGED")
    expect(viewOf({ ...raw, pr: { ...raw.pr, state: "closed", merged: false } }).state).toBe("CLOSED")
  })
})

describe("decisionOf", () => {
  test("a live change request wins over an approval; stale, dismissed and comment reviews do not count", () => {
    expect(decisionOf(raw.reviews)).toBe("CHANGES_REQUESTED")
    expect(decisionOf(raw.reviews.map((r: any) => (r.id === 11 ? { ...r, stale: true } : r)))).toBe("APPROVED")
    expect(decisionOf([{ user: { login: "x" }, state: "COMMENT" }])).toBe("")
  })
  test("a reviewer's later approval replaces their change request", () => {
    expect(decisionOf([{ user: { login: "bob" }, state: "REQUEST_CHANGES" }, { user: { login: "bob" }, state: "APPROVED" }])).toBe("APPROVED")
  })
})

describe("checks", () => {
  test("commit statuses read as a statusCheckRollup", () => {
    expect(raw.status.statuses.map(checkOf)).toEqual([
      { name: "ci / test", workflowName: "", status: "COMPLETED", conclusion: "SUCCESS", targetUrl: "https://gitea.example/acme/relay/actions/runs/5" },
      { name: "ci / lint", workflowName: "", status: "PENDING", conclusion: "", targetUrl: undefined },
      { name: "ci / audit", workflowName: "", status: "COMPLETED", conclusion: "FAILURE", targetUrl: "https://gitea.example/acme/relay/actions/runs/6" },
    ])
  })
})

describe("conversationOfGitea", () => {
  const c = conversationOfGitea(raw, md)
  test("issue comments and submitted reviews, bodies rendered", () => {
    expect(c.comments).toEqual([{ author: "alice", at: "2026-10-20T14:05:00Z", html: "<p>Ready for a look.</p>", url: "https://gitea.example/acme/relay/pulls/7#issuecomment-201" }])
    expect(c.reviews.map((r) => [r.author, r.state])).toEqual([["bob", "CHANGES_REQUESTED"], ["carol", "APPROVED"]])
  })
  test("line comments group into threads by path, side and line", () => {
    expect(c.threads.map((t) => [t.path, t.side, t.line, t.comments.length, t.resolved, t.outdated, t.pending])).toEqual([
      ["src/relay.rs", "R", 42, 2, false, false, true],
      ["src/relay.rs", "L", 17, 1, true, true, false],
    ])
  })
  test("the viewer's own reviews, the pending one included", () => {
    expect(c.mine).toEqual([{ state: "PENDING", url: "https://gitea.example/acme/relay/pulls/7#issuecomment-14" }])
  })
})

describe("stack", () => {
  test("open Gitea PRs chain the same way GitHub's do", () => {
    const s = stackOf(stackPRsOf(raw.open), 7)
    expect(s?.prs.map((p) => p.number)).toEqual([6, 7])
    expect(s?.at).toBe(1)
    expect(s?.root).toBe("main")
  })
  test("a fork's PR from its own main is not the parent of every PR on main", () => {
    const fork = { number: 9, title: "from a fork", head: { ref: "main", repo_id: 2 }, base: { ref: "main", repo_id: 1 }, html_url: "", user: { login: "eve" } }
    const mine = { number: 8, title: "local", head: { ref: "feat/x", repo_id: 1 }, base: { ref: "main", repo_id: 1 }, html_url: "", user: { login: "alice" } }
    expect(stackOf(stackPRsOf([fork, mine]), 8)).toBeUndefined()
  })
})

describe("Watch on Gitea", () => {
  test("a pulse read from Gitea compares equal to the pulse of the data gathered from it", async () => {
    const v = viewOf(raw)
    const data = { forge: "gitea", repo: "acme/relay", number: 7, headSha: v.headRefOid, state: v.state, decision: v.reviewDecision, updatedAt: v.updatedAt, draft: false,
      checks: v.statusCheckRollup.map((c) => ({ name: c.name, workflow: "", status: c.status, conclusion: c.conclusion, url: c.targetUrl })), files: [], conversation: conversationOfGitea(raw, md) } as any
    const now = await giteaPulse(fakeApi(), "acme", "relay", 7)
    expect(changes(pulseOf(data), now)).toEqual([])
    expect(changes(pulseOf(data), { ...now, head: "3333333333333333" })).toEqual(["head 22222222 → 33333333"])
  })
})

describe("postPending", () => {
  test("a range keeps its last line and names the range; sides map to new and old positions", () => {
    expect(reviewCommentOf({ path: "a.rs", line: 9, startLine: 7, side: "RIGHT", body: "x" })).toEqual({ path: "a.rs", body: "Lines 7 to 9:\n\nx", new_position: 9, old_position: 0 })
    expect(reviewCommentOf({ path: "a.rs", line: 3, side: "LEFT", body: "y" })).toEqual({ path: "a.rs", body: "y", new_position: 0, old_position: 3 })
  })
  test("creates one pending review at the gathered head, no body, no verdict, then reads it back", async () => {
    const calls: { path: string; init?: { method?: string; body?: unknown } }[] = []
    const back = await postPending(fakeApi(calls), "acme", "relay", 7, "2222", [{ path: "src/relay.rs", line: 42, side: "RIGHT", body: "race" }, { path: "src/relay.rs", line: 17, side: "LEFT", body: "guard" }])
    const post = calls.find((c) => c.init?.method === "POST")!
    expect(post.path).toBe("/repos/acme/relay/pulls/7/reviews")
    expect(post.init!.body).toEqual({ event: "PENDING", commit_id: "2222", body: "", comments: [
      { path: "src/relay.rs", body: "race", new_position: 42, old_position: 0 },
      { path: "src/relay.rs", body: "guard", new_position: 0, old_position: 17 },
    ] })
    expect(calls.filter((c) => c.init?.method === "POST").length).toBe(1)
    expect(back).toEqual({ id: 99, state: "PENDING", url: "https://gitea.example/acme/relay/pulls/7#r99", onForge: 2 })
  })
})

describe("one run, two forges", () => {
  const git = (cwd: string, ...a: string[]) => { const r = Bun.spawnSync(["git", ...a], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example" } }); if (r.exitCode !== 0) throw new Error(r.stderr.toString()); return r.stdout.toString().trim() }
  /** A bare origin with main and a PR head at refs/pull/7/head, cloned into a checkout whose origin URL names `url`; fetches go to the bare repo through insteadOf. */
  function repoFor(url: string): { dir: string; head: string } {
    const root = mkdtempSync(join(tmpdir(), "forge-")), bare = join(root, "origin.git"), work = join(root, "seed"), dir = join(root, "checkout")
    git(root, "init", "-q", "--bare", "-b", "main", bare)
    git(root, "init", "-q", "-b", "main", work)
    mkdirSync(join(work, "src"))
    writeFileSync(join(work, "src", "relay.rs"), "fn relay() {}\n")
    git(work, "add", "."); git(work, "commit", "-q", "-m", "base"); git(work, "push", "-q", bare, "main")
    writeFileSync(join(work, "src", "relay.rs"), "fn relay() { heartbeat() }\n")
    git(work, "commit", "-q", "-am", "feat: heartbeat")
    const head = git(work, "rev-parse", "HEAD")
    git(work, "push", "-q", bare, `${head}:refs/pull/7/head`)
    git(root, "clone", "-q", bare, dir)
    git(dir, "config", "remote.origin.url", url)
    git(dir, "config", `url.${bare}.insteadOf`, url)
    return { dir, head }
  }

  test("a GitHub repo and a Gitea repo each gather through their own forge, in one run", async () => {
    const gh = repoFor("git@github.com:acme/relay.git"), gt = repoFor("git@gitea.com:acme/relay.git")
    const calls = { gh: [] as string[], gitea: [] as string[], viewed: 0 }
    const ghAnswers = (args: string[]): string => {
      if (args[0] === "repo") return JSON.stringify({ nameWithOwner: "acme/relay" })
      if (args[0] === "pr" && args[1] === "list") return JSON.stringify([{ number: 7, title: "feat: heartbeat", headRefName: "feat/hb", baseRefName: "main", isDraft: false, url: "https://github.com/acme/relay/pull/7", author: { login: "alice" } }])
      if (args[0] === "api") return JSON.stringify({ data: { viewer: { login: "me" }, repository: { pullRequest: { comments: { nodes: [{ author: { login: "alice" }, body: "hi", createdAt: "2026-10-20T00:00:00Z", url: "u" }] }, reviews: { nodes: [] }, mine: { nodes: [] }, reviewThreads: { nodes: [] } } } } })
      return JSON.stringify({ number: 7, title: "feat: heartbeat", url: "https://github.com/acme/relay/pull/7", author: { login: "alice" }, isDraft: false, baseRefName: "main", headRefName: "feat/hb", headRefOid: gh.head, body: "b", createdAt: "2026-10-20T00:00:00Z",
        commits: [{ oid: gh.head, messageHeadline: "feat: heartbeat", authors: [{ login: "alice" }], committedDate: "2026-10-20T00:00:00Z" }], files: [{ path: "src/relay.rs", additions: 1, deletions: 1 }],
        statusCheckRollup: [{ name: "test", workflowName: "ci", status: "COMPLETED", conclusion: "SUCCESS" }], state: "OPEN", reviewDecision: "APPROVED", reviews: [], updatedAt: "2026-10-21T00:00:00Z" })
    }
    const fake = fakeApi()
    const deps: ForgeDeps = {
      gh: (args, cwd) => { calls.gh.push(cwd); return ghAnswers(args) },
      gitea: (host) => async (path, init) => {
        calls.gitea.push(host)
        const got = await fake(path, init)
        // the fixture's PR, pointed at this repo's real refs
        return path.split("?")[0]!.endsWith("/pulls/7") ? { ...got, base: { ref: "main" }, head: { ref: "feat/hb", sha: gt.head } } : got
      },
      viewed: () => { calls.viewed++; return { "src/relay.rs": true } },
    }
    const a = await gather("7", gh.dir, join(gh.dir, ".local", "forge"), false, false, deps)
    const b = await gather("7", gt.dir, join(gt.dir, ".local", "forge"), false, false, deps)

    expect(a.data).toMatchObject({ forge: "github", repo: "acme/relay", headSha: gh.head, base: "main", decision: "APPROVED", url: "https://github.com/acme/relay/pull/7" })
    expect(a.data.host).toBeUndefined()
    expect(a.data.files.map((f) => [f.path, f.status, f.viewed])).toEqual([["src/relay.rs", "modified", true]])
    expect(a.data.checks.map((c) => c.conclusion)).toEqual(["SUCCESS"])

    expect(b.data).toMatchObject({ forge: "gitea", host: "gitea.com", repo: "acme/relay", headSha: gt.head, base: "main", decision: "CHANGES_REQUESTED", url: "https://gitea.example/acme/relay/pulls/7", author: "alice" })
    expect(b.data.files.map((f) => [f.path, f.status, f.viewed])).toEqual([["src/relay.rs", "modified", undefined]])
    expect(b.data.files[0]!.rows.some((r) => r[0] === "m")).toBe(true)
    expect(b.data.checks.map((c) => `${c.name}:${c.conclusion || c.status}`)).toEqual(["ci / test:SUCCESS", "ci / lint:PENDING", "ci / audit:FAILURE"])
    expect(b.data.conversation?.threads.length).toBe(2)

    // each repo used its own forge only: gh never ran for the Gitea checkout, and the Gitea API never for the GitHub one
    expect(calls.gh.every((cwd) => cwd === gh.dir)).toBe(true)
    expect(calls.gh.length).toBeGreaterThan(0)
    expect(new Set(calls.gitea)).toEqual(new Set(["gitea.com"]))
    expect(calls.viewed).toBe(1)
    expect(existsSync(a.json) && existsSync(b.json)).toBe(true)
  })
})
