import { describe, expect, test } from "bun:test"
import { conversationOf, diffRows, stackOf } from "./Gather.ts"
import { tokenClass, unrepr } from "../shared/highlight.ts"
import { checkAnchors, isPRSource, parsePR, PRBoardError, stackBoard } from "./PR.ts"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { changes, type Pulse } from "./Watch.ts"

describe("diffRows", () => {
  test("pairs a deleted run with the added run after it, and skips the file header", () => {
    const u = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,4 +1,4 @@", " a", "-b", "-c", "+B", " d", "--- deleted dashes"].join("\n")
    expect(diffRows(u)).toEqual([["c", 1, 1], ["m", 2, 2], ["d", 3, 0], ["c", 4, 3], ["d", 5, 0]])
  })
  test("an added run with no deletion stays added", () => {
    expect(diffRows("@@ -1,1 +1,3 @@\n a\n+b\n+c")).toEqual([["c", 1, 1], ["a", 0, 2], ["a", 0, 3]])
  })
})

describe("highlight", () => {
  test("unrepr reads python reprs, escapes included", () => {
    expect(unrepr("'a\\nb'")).toBe("a\nb")
    expect(unrepr('"it\'s"')).toBe("it's")
    expect(unrepr("'\\x41\\t'")).toBe("A\t")
  })
  test("token types fold to six classes", () => {
    expect(tokenClass("Token.Keyword.Declaration")).toBe("tk")
    expect(tokenClass("Token.Literal.String.Double")).toBe("ts")
    expect(tokenClass("Token.Literal.String.Doc")).toBe("tc")
    expect(tokenClass("Token.Text")).toBe("")
  })
})

const SRC = `---
template: pr
data: x.json
---
# Title

Reading.

\`\`\`board-findings
- severity: low
  file: a.rs
  line: 2
  title: "T"
\`\`\`

\`\`\`board-verdict
lean: approve
why: "fine"
\`\`\`
`

describe("parsePR", () => {
  test("reads frontmatter, title, prose, findings and verdict", () => {
    expect(isPRSource(SRC)).toBe(true)
    const p = parsePR(SRC)
    expect(p.title).toBe("Title")
    expect(p.summary).toBe("Reading.")
    expect(p.findings).toEqual([{ id: "f1", severity: "low", file: "a.rs", line: 2, side: "new", status: "verified", title: "T", body: "" }])
    expect(p.verdict).toEqual({ lean: "approve", why: "fine" })
  })
  test("a bad severity names the block and line", () => {
    expect(() => parsePR(SRC.replace("severity: low", "severity: huge"))).toThrow(/board-findings at line 9: "item 1.severity"/)
  })
  test("critical is a severity", () => {
    expect(parsePR(SRC.replace("severity: low", "severity: critical")).findings[0]!.severity).toBe("critical")
  })
  test("a finding on a line the file does not have stops the build", () => {
    const p = parsePR(SRC)
    const d = { number: 1, files: [{ path: "a.rs", old: null, new: ["x"] }] } as never
    expect(() => checkAnchors(p, d)).toThrow(PRBoardError)
  })
})

describe("stackOf", () => {
  const pr = (number: number, base: string, head: string) => ({ number, base, head, title: `t${number}`, draft: false, url: "", author: "" })
  const open = [pr(213, "dev", "a"), pr(301, "a", "b"), pr(304, "b", "c"), pr(308, "c", "d"), pr(320, "dev", "z")]
  test("walks down through bases and up through heads, bottom first", () => {
    const s = stackOf(open, 304)!
    expect(s.prs.map((p) => p.number)).toEqual([213, 301, 304, 308])
    expect(s.at).toBe(2)
    expect(s.root).toBe("dev")
  })
  test("a PR on its own has no stack", () => {
    expect(stackOf(open, 320)).toBeUndefined()
  })
  test("a stack links each PR's board in its own folder, a flat neighbour, or nothing", () => {
    const forge = mkdtempSync(join(tmpdir(), "forge-"))
    for (const n of [301, 304]) { mkdirSync(join(forge, `pr${n}`)); writeFileSync(join(forge, `pr${n}`, `pr${n}.html`), "x") }
    writeFileSync(join(forge, "pr304", "pr213.html"), "x")
    const here = join(forge, "pr304")
    expect(stackBoard(here, 304, 304)).toBe("pr304.html")
    expect(stackBoard(here, 301, 304)).toBe("../pr301/pr301.html")
    expect(stackBoard(here, 213, 304)).toBe("pr213.html")
    expect(stackBoard(here, 308, 304)).toBe("")
  })
})

describe("board-review", () => {
  test("a review comment on a block is read with its range, and a line past the file stops the build", () => {
    const src = SRC.replace("```board-verdict", '```board-review\n- file: a.rs\n  start: 1\n  line: 2\n  text: "Tighten this."\n```\n\n```board-verdict')
    const p = parsePR(src)
    expect(p.review).toEqual([{ id: "r1", file: "a.rs", line: 2, start: 1, side: "new", text: "Tighten this." }])
    const d = { number: 1, files: [{ path: "a.rs", old: null, new: ["x", "y", "z"] }] } as never
    expect(() => checkAnchors({ ...p, findings: [] }, d)).not.toThrow()
    expect(() => checkAnchors({ ...p, findings: [], review: [{ ...p.review[0]!, line: 9 }] }, d)).toThrow(/board-review r1/)
  })
  test("a review comment may carry a severity, checked like a finding's", () => {
    const src = (sev: string) => SRC.replace("```board-verdict", '```board-review\n- file: a.rs\n  line: 2\n  severity: ' + sev + '\n  text: "Tighten this."\n```\n\n```board-verdict')
    expect(parsePR(src("medium")).review[0]!.severity).toBe("medium")
    expect(() => parsePR(src("huge"))).toThrow(/item 1.severity/)
  })
})

describe("board-answers", () => {
  test("an answer keeps the note it answers in `to`", () => {
    const src = SRC.replace("```board-verdict", '```board-answers\n- finding: f1\n  to: "Should we standardise?"\n  text: "Yes."\n- finding: f1\n  text: "Old."\n```\n\n```board-verdict')
    const p = parsePR(src)
    expect(p.answers.map((a) => a.to)).toEqual(["Should we standardise?", undefined])
  })
})

describe("Publish", () => {
  test("only lines GitHub's diff shows can carry a comment: changes and three lines of context", async () => {
    const { commentable } = await import("./Publish.ts")
    const rows = Array.from({ length: 20 }, (_, i) => ["c", i + 1, i + 1]) as [string, number, number][]
    rows[9] = ["a", 0, 10]
    const c = commentable({ files: [{ path: "x.rs", rows }] } as never)["x.rs"]!
    expect([...c.R].sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12, 13])
    expect(c.R.has(3)).toBe(false)
  })
})

describe("Watch", () => {
  const p: Pulse = { state: "OPEN", decision: "", head: "aaaaaaaaaa", updatedAt: "t1", checks: "ci:SUCCESS" }
  test("nothing moved, nothing to say", () => expect(changes(p, { ...p })).toEqual([]))
  test("a submitted review moves the decision and the update time, and only the decision is named", () => {
    expect(changes(p, { ...p, decision: "CHANGES_REQUESTED", updatedAt: "t2" })).toEqual(["review decision none → CHANGES_REQUESTED"])
  })
  test("a merge, a new head and CI are each named", () => {
    expect(changes(p, { ...p, state: "MERGED", head: "bbbbbbbbbb", checks: "ci:FAILURE" })).toEqual(["state OPEN → MERGED", "head aaaaaaaa → bbbbbbbb", "CI ci pass → fail"])
  })
  test("a comment alone shows as an update", () => expect(changes(p, { ...p, updatedAt: "t2" })).toEqual(["updated (comment, review or edit)"]))
})

describe("conversationOf", () => {
  const raw = { data: { repository: { pullRequest: {
    comments: { nodes: [{ author: { login: "sam" }, body: "hi <script>x</script>", createdAt: "t1", url: "u1" }] },
    reviews: { nodes: [{ author: { login: "me" }, state: "PENDING", body: "", submittedAt: null }, { author: { login: "me" }, state: "CHANGES_REQUESTED", body: "docs", submittedAt: "t2", url: "u2" }] },
    reviewThreads: { nodes: [
      { isResolved: true, isOutdated: false, path: "a.rs", line: 9, originalLine: 9, diffSide: "RIGHT", comments: { nodes: [{ author: null, body: "x", createdAt: "t3", pullRequestReview: { state: "COMMENTED" } }] } },
      { isResolved: false, isOutdated: true, path: "a.rs", line: null, originalLine: 4, diffSide: "LEFT", comments: { nodes: [{ author: { login: "me" }, body: "y", createdAt: "t4", pullRequestReview: { state: "PENDING" } }] } },
    ] },
  } } } }
  const c = conversationOf(raw)
  test("bodies are rendered with raw HTML escaped", () => expect(c.comments[0]!.html).toContain("&lt;script&gt;"))
  test("an empty pending review is left out, a submitted one kept", () => expect(c.reviews.map((r) => r.state)).toEqual(["CHANGES_REQUESTED"]))
  test("threads keep side, flags and fall back to the original line when outdated", () => {
    expect(c.threads.map((t) => [t.side, t.line, t.resolved, t.outdated, t.pending, t.comments[0]!.author])).toEqual([["R", 9, true, false, false, "ghost"], ["L", 4, false, true, true, "me"]])
  })
  // a thread keeps GitHub's id, and a pending reply anywhere in it makes it pending
  test("a thread carries its forge id, and is pending when any of its comments is", () => {
    const r = { data: { repository: { pullRequest: { reviewThreads: { nodes: [
      { id: "PRRT_1", isResolved: true, isOutdated: false, path: "a.rs", line: 9, diffSide: "RIGHT", comments: { nodes: [
        { author: { login: "sam" }, body: "x", createdAt: "t1", pullRequestReview: { state: "COMMENTED" } },
        { author: { login: "me" }, body: "my reply", createdAt: "t2", pullRequestReview: { state: "PENDING" } },
      ] } },
    ] } } } } }
    const t = conversationOf(r).threads[0]!
    expect([t.id, t.pending]).toEqual(["PRRT_1", true])
  })
})

describe("Publish scope", () => {
  test("the disclosure goes on repos inside the scope only", async () => {
    const { disclosed, bodyOf } = await import("./Publish.ts")
    expect(disclosed("Sensorica/nondominium")).toBe(true)
    expect(disclosed("someone/else")).toBe(false)
    expect(bodyOf({ keep: [], body: "x" }, false)).toBe("x\n")
    expect(bodyOf({ keep: [], body: "x" })).toStartWith("> **AI-assisted analysis.**")
  })
  test("a repository sets its own disclosure text and scope, or turns it off, in .local/state/disclosure.json", async () => {
    const { disclosed, disclosureFor, bodyOf, DISCLOSURE, DISCLOSED_OWNERS } = await import("./Publish.ts").then(async (m) => ({ ...m, ...(await import("./PR.ts")) }))
    const { mkdtempSync, mkdirSync, writeFileSync: write } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const root = mkdtempSync(join(tmpdir(), "disclosure-"))
    const deep = join(root, ".local", "forge")
    mkdirSync(join(root, ".local", "state"), { recursive: true })
    mkdirSync(deep, { recursive: true })
    // no file anywhere above: the defaults
    const none = disclosureFor(mkdtempSync(join(tmpdir(), "no-disclosure-")))
    expect(none).toEqual({ text: DISCLOSURE, scope: DISCLOSED_OWNERS, file: null })
    // a file in the repo, found from the board's folder below it
    write(join(root, ".local", "state", "disclosure.json"), JSON.stringify({ text: "> Drafted with help from an AI.", scope: ["acme", "other/one-repo"] }))
    const own = disclosureFor(deep)
    expect(own.text).toBe("> Drafted with help from an AI.")
    expect(disclosed("ACME/anything", own.scope)).toBe(true)
    expect(disclosed("other/one-repo", own.scope)).toBe(true)
    expect(disclosed("other/another", own.scope)).toBe(false)
    expect(bodyOf({ keep: [], body: "> Drafted with help from an AI.\n\nThanks." }, true, own.text)).toBe("> Drafted with help from an AI.\n\nThanks.\n")
    // off: no repository is in scope, whatever the scope says
    write(join(root, ".local", "state", "disclosure.json"), JSON.stringify({ off: true, scope: ["acme"] }))
    expect(disclosed("acme/x", disclosureFor(deep).scope)).toBe(false)
    // a malformed file is an error, never a silent default
    write(join(root, ".local", "state", "disclosure.json"), JSON.stringify({ scope: "acme" }))
    expect(() => disclosureFor(deep)).toThrow(/scope/)
  })
  test("the disclosure walk stops at the repository root, so a file above it is never read", async () => {
    const { disclosureFor } = await import("./PR.ts")
    const { mkdtempSync, mkdirSync, writeFileSync: write } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const home = mkdtempSync(join(tmpdir(), "disclosure-home-"))
    mkdirSync(join(home, ".local", "state"), { recursive: true })
    write(join(home, ".local", "state", "disclosure.json"), JSON.stringify({ text: "> from the home folder", scope: ["acme"] }))
    const repo = join(home, "code", "repo")
    mkdirSync(join(repo, ".git"), { recursive: true })
    mkdirSync(join(repo, ".local", "forge"), { recursive: true })
    const found = disclosureFor(join(repo, ".local", "forge"))
    expect(found.file).toBeNull()
    expect(found.text).not.toBe("> from the home folder")
  })
  test("the disclosure is added once, even when the plan's body already opens with it", async () => {
    const { bodyOf, DISCLOSURE } = await import("./Publish.ts")
    const once = bodyOf({ keep: [], body: "Thanks Sam." })
    expect(bodyOf({ keep: [], body: DISCLOSURE + "\n\nThanks Sam." })).toBe(once)
    expect(once.split(DISCLOSURE).length - 1).toBe(1)
    expect(bodyOf({ keep: [], body: DISCLOSURE + "\n\nThanks Sam." }, false)).toBe("Thanks Sam.\n")
  })
  test("a post with an empty summary is refused before anything reaches the forge", async () => {
    const { postStop, DISCLOSURE } = await import("./Publish.ts")
    expect(postStop({ keep: ["f1"] })).toContain("no summary body")
    expect(postStop({ keep: ["f1"], body: "  \n " })).toContain("no summary body")
    expect(postStop({ keep: ["f1"], body: DISCLOSURE })).toContain("no summary body")
    expect(postStop({ keep: ["f1"], body: "Approving." })).toBeNull()
  })
  test("the posted summary lands in the source's board-body, without the disclosure, and parses back", async () => {
    const { withBody, bareBody, DISCLOSURE } = await import("./Publish.ts")
    const { parsePR } = await import("./PR.ts")
    const base = "---\ntemplate: pr\ndata: x.json\n---\n# #1 T\n\nSummary.\n"
    const text = bareBody(DISCLOSURE + '\n\nThanks Sam: `safeHtml` is "right".\nTwo nits.')
    const added = withBody(base, text)
    expect(parsePR(added).body).toEqual({ text: 'Thanks Sam: `safeHtml` is "right".\nTwo nits.' })
    const kept = withBody('```board-body\nfrom: "your note"\ntext: "old"\n```\n```board-verdict\nlean: approve\nwhy: "ok"\n```\n', "new")
    expect(parsePR(base + "\n" + kept).body).toEqual({ text: "new", from: "your note" })
    expect(kept.match(/```board-body/g)!.length).toBe(1)
    expect(kept).toContain("```board-verdict")
  })
})

describe("viewed on GitHub", () => {
  test("only VIEWED counts; DISMISSED (viewed, then changed) does not", async () => {
    const { viewedOfRaw } = await import("./Forge.ts")
    expect(viewedOfRaw({ data: { repository: { pullRequest: { files: { nodes: [{ path: "a", viewerViewedState: "VIEWED" }, { path: "b", viewerViewedState: "DISMISSED" }, { path: "c", viewerViewedState: "UNVIEWED" }] } } } } })).toEqual({ a: true, b: false, c: false })
  })
  test("Watch names a change of viewed files, and ignores it when either side could not read them", () => {
    const p: Pulse = { state: "OPEN", decision: "", head: "h", updatedAt: "t", checks: "", viewed: "a" }
    expect(changes(p, { ...p, viewed: "a,b" })).toEqual(["viewed files changed on GitHub"])
    expect(changes({ ...p, viewed: undefined }, { ...p, viewed: "a,b" })).toEqual([])
  })
})

describe("board-replies", () => {
  test("a drafted reply names the item it answers", () => {
    const p = parsePR("---\ntemplate: pr\ndata: x.json\n---\n# t\n\n```board-replies\n- to: \"t:a.rs#R9\"\n  text: Will do.\n```\n")
    expect(p.replies).toEqual([{ to: "t:a.rs#R9", text: "Will do." }])
  })
})

describe("the SCIP index is built once per head", () => {
  test("same head, no reindex: the cache answers, with or without a code worktree; a new head indexes again", async () => {
    const { xrefFor } = await import("./Gather.ts")
    const { mkdtempSync, rmSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const out = mkdtempSync(join(tmpdir(), "xref-cache-"))
    let runs = 0
    const fake = (_dir: string, o: { files: string[] }) => { runs++; return { tools: ["fake"], notes: [], syms: [{ name: "f", def: null, refs: [] }], occ: { [o.files[0]!]: [[1, 0, 1, 0]] as [number, number, number, number][] } } }
    try {
      const first = xrefFor(out, 7, "aaa", "/code", ["a.rs"], fake)
      expect(runs).toBe(1)
      expect(xrefFor(out, 7, "aaa", "/code", ["a.rs"], fake)).toEqual(first)
      expect(xrefFor(out, 7, "aaa", undefined, ["a.rs"], fake)).toEqual(first)
      expect(runs).toBe(1)
      xrefFor(out, 7, "bbb", "/code", ["a.rs"], fake)
      expect(runs).toBe(2)
      expect(xrefFor(out, 7, "ccc", undefined, ["a.rs"], fake)).toBeUndefined()
    } finally { rmSync(out, { recursive: true, force: true }) }
  })
})

describe("a watcher survives the staging swap that deletes the build it started from", () => {
  test("Board.ts is found anew at each rebuild: a checkout keeps its own, a staged build follows the stable link", async () => {
    const { boardTool } = await import("./Watch.ts")
    const { join } = await import("node:path")
    const tools = join(import.meta.dir, "..")
    expect(boardTool(tools, "/nowhere")).toBe(join(tools, "Board.ts"))
    expect(boardTool("/gone/.staging/20261022-060057-3ffb5e1/niceboard/Tools", tools)).toBe(join(tools, "Board.ts"))
    // even a staged build that still exists is skipped: the link names the build that is current
    expect(boardTool(join(tools, ".staging", "x"), tools)).toBe(join(tools, "Board.ts"))
  })
  test("a rebuild after the launch directory is deleted still compiles the board", async () => {
    const { boardTool } = await import("./Watch.ts")
    const { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const root = mkdtempSync(join(tmpdir(), "swap-")), launch = join(root, ".staging", "old", "Tools")
    mkdirSync(launch, { recursive: true })
    rmSync(join(root, ".staging"), { recursive: true, force: true })
    const src = join(root, "b.md"), out = join(root, "b.html")
    writeFileSync(src, "# A board\n\nOne line.\n")
    try {
      const r = Bun.spawnSync(["bun", boardTool(launch, join(import.meta.dir, "..")), src, "--out", out, "--no-sketch", "--no-diagrams"], { stdout: "pipe", stderr: "pipe" })
      expect(r.stderr.toString()).not.toContain("Module not found")
      expect(r.exitCode).toBe(0)
      expect(existsSync(out)).toBe(true)
    } finally { rmSync(root, { recursive: true, force: true }) }
  }, 60_000)
})

describe("Watch names the checks that moved", () => {
  test("each moved check reads as name, old state, new state, in words a Monitor can filter on", async () => {
    const { ciMoves, changes } = await import("./Watch.ts")
    expect(ciMoves("lint:SUCCESS,sweettest:IN_PROGRESS", "lint:SUCCESS,sweettest:FAILURE")).toEqual(["sweettest pending → fail"])
    expect(ciMoves("e2e:QUEUED", "e2e:SUCCESS,zome build:IN_PROGRESS")).toEqual(["e2e pending → pass", "zome build new → pending"])
    expect(ciMoves("a:SUCCESS,old:SUCCESS", "a:SUCCESS")).toEqual(["old pass → gone"])
    expect(ciMoves("deploy:CANCELLED", "deploy:SKIPPED")).toEqual(["deploy cancelled → skipped"])
    const p = { state: "OPEN", decision: "", head: "a", updatedAt: "t", checks: "lint:SUCCESS,sweettest:IN_PROGRESS" }
    expect(changes(p, { ...p, checks: "lint:SUCCESS,sweettest:FAILURE" })).toEqual(["CI sweettest pending → fail"])
  })
  test("a reordered list with the same states is not a move", async () => {
    const { ciMoves } = await import("./Watch.ts")
    expect(ciMoves("b:SUCCESS,a:FAILURE", "a:FAILURE,b:SUCCESS")).toEqual([])
  })
})

describe("--no-code keeps the highlighted tree of an unmoved head", () => {
  test("the previous hl is kept for the same head while its folder exists, and dropped for a new head", async () => {
    const { keptHl } = await import("./Gather.ts")
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const out = mkdtempSync(join(tmpdir(), "keep-hl-"))
    try {
      expect(keptHl(out, 9, "aaa")).toBeUndefined()
      writeFileSync(join(out, "pr9.pr.json"), JSON.stringify({ headSha: "aaa", hl: "pr9.hl" }))
      expect(keptHl(out, 9, "aaa")).toBeUndefined()
      mkdirSync(join(out, "pr9.hl"))
      expect(keptHl(out, 9, "aaa")).toBe("pr9.hl")
      expect(keptHl(out, 9, "bbb")).toBeUndefined()
    } finally { rmSync(out, { recursive: true, force: true }) }
  })
})

describe("files outside the diff get their own index, written once per head", () => {
  test("each other file is a sidecar the Repo tab loads, trusted only for its head", async () => {
    const { xrefFor, restDir } = await import("./Gather.ts")
    const { existsSync, mkdtempSync, readFileSync, rmSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const out = mkdtempSync(join(tmpdir(), "xref-rest-"))
    let runs = 0
    const fake = (_dir: string, o: { files: string[]; rest?: boolean }) => {
      runs++
      return { tools: ["fake"], notes: [], syms: [], occ: {}, ...(o.rest ? { rest: { "src/other.rs": { syms: [{ name: "f", def: ["src/a.rs", 3] as [string, number], refs: [] }], occ: { "src/other.rs": [[2, 4, 5, 0]] as [number, number, number, number][] } } } } : {}) }
    }
    try {
      const x = xrefFor(out, 7, "aaa", "/code", ["src/a.rs"], fake)!
      expect(x.rest).toBeUndefined()
      expect(restDir(out, 7, "aaa")).toBe("pr7.xref")
      expect(JSON.parse(readFileSync(join(out, "pr7.xref", "src/other.rs.json"), "utf8")).syms[0].def).toEqual(["src/a.rs", 3])
      expect(JSON.parse(readFileSync(join(out, "pr7.xref.json"), "utf8")).xref.rest).toBeUndefined()
      xrefFor(out, 7, "aaa", undefined, ["src/a.rs"], fake)
      expect(runs).toBe(1)
      expect(restDir(out, 7, "bbb")).toBeUndefined()
      xrefFor(out, 7, "bbb", "/code", ["src/a.rs"], fake)
      expect(restDir(out, 7, "bbb")).toBe("pr7.xref")
      expect(existsSync(join(out, "pr7.xref", "src/other.rs.json"))).toBe(true)
    } finally { rmSync(out, { recursive: true, force: true }) }
  })

  test("the repository's symbol table goes to .symbols beside them, for the symbol search", async () => {
    const { xrefFor } = await import("./Gather.ts")
    const { mkdtempSync, readFileSync, rmSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const out = mkdtempSync(join(tmpdir(), "xref-sym-"))
    const fake = (_dir: string, o: { symbols?: boolean }) => ({ tools: ["fake"], notes: [], syms: [], occ: {}, ...(o.symbols ? { symbols: [["relay", 17, "src/a.rs", 3] as [string, number, string, number]] } : {}) })
    try {
      const x = xrefFor(out, 7, "aaa", "/code", ["src/a.rs"], fake)!
      expect(JSON.parse(readFileSync(join(out, "pr7.xref", ".symbols"), "utf8"))).toEqual([["relay", 17, "src/a.rs", 3]])
      expect((x as { symbols?: unknown }).symbols).toBeUndefined()
    } finally { rmSync(out, { recursive: true, force: true }) }
  })

  test("a cache written before hover and the symbol table is rebuilt when a worktree can, and served when none can", async () => {
    const { xrefFor, XREF_CACHE_V } = await import("./Gather.ts")
    const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const out = mkdtempSync(join(tmpdir(), "xref-v-"))
    const old = { tools: ["old"], notes: [], syms: [], occ: {} }
    let runs = 0
    const fake = () => { runs++; return { tools: ["new"], notes: [], syms: [], occ: {} } }
    try {
      writeFileSync(join(out, "pr7.xref.json"), JSON.stringify({ head: "aaa", xref: old }))
      expect(xrefFor(out, 7, "aaa", undefined, [], fake)!.tools).toEqual(["old"])
      expect(runs).toBe(0)
      expect(xrefFor(out, 7, "aaa", "/code", [], fake)!.tools).toEqual(["new"])
      expect(JSON.parse(readFileSync(join(out, "pr7.xref.json"), "utf8")).v).toBe(XREF_CACHE_V)
      expect(xrefFor(out, 7, "aaa", "/code", [], fake)!.tools).toEqual(["new"])
      expect(runs).toBe(1)
    } finally { rmSync(out, { recursive: true, force: true }) }
  })
})

