// One drawer chat per board and per round (#435): a new round (a changed `round:`, else a PR board's
// `head:`) starts an empty chat, and the previous one is archived beside the board, never deleted, never shown.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { askOn, chatRound, liveResponse, repliesPath } from "./Live.ts"
import { drawerGate } from "./shared/drawer-secret.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
// These tests exercise the endpoints directly, not the served page that carries the secret (Live.drawer-secret.test.ts covers that).
drawerGate.enforce = false

let dir = ""
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "live-round-"))
  writeFileSync(join(dir, "b.html"), "<!doctype html><html><head></head><body></body></html>")
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const source = (head: string | null, body = "# board\n") =>
  writeFileSync(join(dir, "b.md"), (head === null ? "---\ntemplate: pr\n---\n" : `---\ntemplate: pr\nhead: ${head}\n---\n`) + body)

const chat = async (text: string) => {
  const r = await liveResponse(dir, new Request("http://127.0.0.1/live/send?kind=chat&f=b.html", { method: "POST", body: text }), "/live/send", new Map())
  expect(r?.status).toBe(200)
}

const shown = async (): Promise<string[]> => {
  const r = await liveResponse(dir, new Request("http://127.0.0.1/live/replies?f=b.html"), "/live/replies", new Map())
  return ((await r!.json()) as { text: string }[]).map((m) => m.text)
}

const archives = () => readdirSync(dir).filter((f) => /^b\.replies\..+\.jsonl$/.test(f)).sort()

test("a new head on a PR board starts an empty chat and archives the old one beside it", async () => {
  source("aaa")
  await chat("first round")
  expect(await shown()).toEqual(["first round"])

  source("bbb")
  expect(await shown()).toEqual([])
  const a = archives()
  expect(a.length).toBe(1)
  expect(readFileSync(join(dir, a[0]!), "utf8")).toContain("first round")

  await chat("second round")
  expect(await shown()).toEqual(["second round"])
})

test("a rebuild with an unchanged source keeps the history", async () => {
  source("aaa")
  await chat("kept")
  source("aaa", "# board\n\nmore cards, same round\n")
  expect(await shown()).toEqual(["kept"])
  expect(archives()).toEqual([])
})

test("an explicit round: wins over head:, so a rewritten source opens a new round", async () => {
  writeFileSync(join(dir, "b.md"), "---\nhead: aaa\nround: 1\n---\n")
  await chat("round one")
  writeFileSync(join(dir, "b.md"), "---\nhead: aaa\nround: 2\n---\n")
  expect(await shown()).toEqual([])
  expect(archives().length).toBe(1)
})

test("a board whose source names no round keeps one history", async () => {
  source(null)
  await chat("no round")
  source(null, "# rewritten\n")
  expect(await shown()).toEqual(["no round"])
  expect(archives()).toEqual([])
})

test("the first run on a board with history but no recorded round keeps it", async () => {
  source("aaa")
  writeFileSync(join(dir, "b.replies.jsonl"), JSON.stringify({ at: "2026-11-12T07:00:00.000Z", time: "02:00", who: "the agent", text: "live before the change" }) + "\n")
  expect(await shown()).toEqual(["live before the change"])
  expect(archives()).toEqual([])
})

test("an archive never overwrites an earlier one, and is never served", async () => {
  source("aaa")
  await chat("one")
  source("bbb")
  await chat("two")
  source("ccc")
  expect(await shown()).toEqual([])
  const a = archives()
  expect(a.length).toBe(2)
  const all = a.map((f) => readFileSync(join(dir, f), "utf8")).join("")
  expect(all).toContain("one")
  expect(all).toContain("two")
})

test("ask writes into the current round, not into an archived one", async () => {
  source("aaa")
  await chat("old")
  source("bbb")
  askOn(dir, "b.html", { header: "Q", question: "which?", options: [{ label: "A" }, { label: "B" }] })
  expect(await shown()).toEqual(["which?"])
  expect(existsSync(join(dir, "b.replies.jsonl"))).toBe(true)
})

test("a board with history and no round, then a round: added, opens a new round", async () => {
  source(null)
  await chat("before any round")
  writeFileSync(join(dir, "b.md"), "---\ntemplate: pr\nround: 2\n---\n")
  expect(await shown()).toEqual([])
  expect(archives().length).toBe(1)
})

test("an empty front matter names no round, even with a head: in the body", async () => {
  writeFileSync(join(dir, "b.md"), "---\n---\n# board\n\nhead: abc\n\n---\n\nmore\n")
  expect(chatRound(dir, "b")).toBeNull()
  writeFileSync(join(dir, "b.md"), "---\n---\n# board\n\nhead: def\n\n---\n\nmore\n")
  await chat("kept")
  expect(await shown()).toEqual(["kept"])
})

test("a quoted round is read without its quotes", () => {
  writeFileSync(join(dir, "b.md"), "---\nround: \"3\"\n---\n")
  expect(chatRound(dir, "b")).toBe("3")
})

test("while another process holds the move, a read neither archives nor fails, and a stale hold is taken over", async () => {
  source("aaa")
  await chat("one")
  source("bbb")
  writeFileSync(join(dir, "b.replies.lock"), "")
  expect(await shown()).toEqual(["one"])
  expect(archives()).toEqual([])
  const old = new Date(Date.now() - 60_000)
  utimesSync(join(dir, "b.replies.lock"), old, old)
  expect(await shown()).toEqual([])
  expect(archives().length).toBe(1)
  expect(existsSync(join(dir, "b.replies.lock"))).toBe(false)
})

test("two paths that both saw the change archive once, and the second leaves the new round alone", async () => {
  source("aaa")
  await chat("old")
  source("bbb")
  repliesPath(dir, "b.html")
  await chat("new")
  repliesPath(dir, "b.html")
  expect(await shown()).toEqual(["new"])
  expect(archives().length).toBe(1)
})
