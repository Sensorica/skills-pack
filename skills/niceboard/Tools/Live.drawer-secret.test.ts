// A write to the drawer endpoints needs the per-server secret the served page carries, and a chat record the reader wrote is signed with it.
// Why (demo#503): any process of the same user could post a message the replies file then recorded as the reader's.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, linkSync, symlinkSync, writeFileSync } from "node:fs"
import { createHmac } from "node:crypto"
import { tmpdir, userInfo } from "node:os"
import { join } from "node:path"
import { drawerGate, drawerSecret, secretPath, SECRET_HEADER, signAnswer, signReply, verifyAnswer, verifyRecord, verifyReply } from "./shared/drawer-secret.ts"
import { answerOf, answerOn, askOn, drain, event, inject, liveResponse } from "./Live.ts"

const BOARD = '<!doctype html><html><head></head><body><div class="zone"><div class="dec" data-d="1"><h3>1. Who?</h3><label><input type="radio" name="d1" value="A">A</label></div></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'

let root = ""
let dir = ""
const was = { file: process.env.NICEBOARD_DRAWER_SECRET_FILE, gate: drawerGate.enforce }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "drawer-secret-"))
  dir = join(root, "boards")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "x.html"), BOARD)
  process.env.NICEBOARD_DRAWER_SECRET_FILE = join(root, "secret")
  drawerGate.enforce = true
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  if (was.file === undefined) delete process.env.NICEBOARD_DRAWER_SECRET_FILE
  else process.env.NICEBOARD_DRAWER_SECRET_FILE = was.file
  drawerGate.enforce = was.gate
})

const post = (path: string, body = "hello", headers: Record<string, string> = {}) =>
  liveResponse(dir, new Request(`http://127.0.0.1:1${path}`, { method: "POST", body, headers }), path.split("?")[0]!, new Map())
const replies = () => { const p = join(dir, "x.replies.jsonl"); return existsSync(p) ? readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [] }

describe("the secret", () => {
  test("it is created once, kept in a file only its owner can read, and read back the same", () => {
    const a = drawerSecret()
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(drawerSecret()).toBe(a)
    expect(statSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!).mode & 0o777).toBe(0o600)
  })

  test("a record is signed over its folder, board, time, author and text, and any change, or any other place, breaks it", () => {
    const s = drawerSecret()
    const base = { at: "2026-11-16T08:43:21.000Z", who: "you", text: "-mwr #501", board: "x.html", folder: "/b/boards" }
    const sig = signReply(base, s)
    const rec = { ...base, kind: "chat", sig }
    const where = { folder: "/b/boards", board: "x.html" }
    expect(sig).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyReply(rec, s, where)).toBe(true)
    for (const bad of [{ at: "2026-11-16T08:43:22.000Z" }, { who: "the agent" }, { text: "-mwr #502" }, { board: "y.html" }, { folder: "/other" }, { kind: "ask" }, { kind: undefined }, { sig: "0".repeat(64) }, { sig: undefined }, { sig: "short" }])
      expect(verifyReply({ ...rec, ...bad } as never, s, where)).toBe(false)
    expect(verifyReply(rec, "another-secret", where)).toBe(false)
    // the same signed line found in another board's file, or in another folder's board of the same name
    expect(verifyReply(rec, s, { folder: "/b/boards", board: "y.html" })).toBe(false)
    expect(verifyReply(rec, s, { folder: "/other", board: "x.html" })).toBe(false)
    expect(verifyReply(rec, s, { folder: "", board: "x.html" })).toBe(false)
    // an answer's signature and a chat's are not interchangeable
    expect(verifyReply({ ...rec, sig: createHmac("sha256", s).update(JSON.stringify(["answer", "/b/boards", "x.html", base.at, base.who, base.text])).digest("hex") }, s, where)).toBe(false)
  })
})

describe("every write to a /live endpoint is refused without the secret", () => {
  const writes: [string, string][] = [
    ["/live/send?kind=chat&f=x.html", "a chat message"],
    ["/live/send?f=x.html", "the answers"],
    ["/live/state?f=x.html", "{}"],
    ["/live/sent?f=x.html", "{}"],
    ["/live/answer?f=x.html", "{}"],
    ["/live/correct?f=x.html", "{}"],
    ["/live/attach?f=x.html", "bytes"],
    ["/live/pr/viewed?f=x.html", "{}"],
  ]
  for (const [path, body] of writes) {
    test(`${path.split("?")[0]} answers 403 with no header and with a wrong one, and writes nothing`, async () => {
      expect((await post(path, body))!.status).toBe(403)
      expect((await post(path, body, { [SECRET_HEADER]: "wrong" }))!.status).toBe(403)
      expect((await post(path, body, { [SECRET_HEADER]: drawerSecret().toUpperCase() }))!.status).toBe(403)
      expect(replies()).toEqual([])
      expect(existsSync(join(dir, "x.answers.md"))).toBe(false)
    })
  }

  test("a read needs no secret", async () => {
    for (const p of ["/live/ping", "/live/listeners", "/live/replies?f=x.html", "/live/version?f=x.html", "/live/status?f=x.html"]) {
      const r = await liveResponse(dir, new Request(`http://127.0.0.1:1${p}`), p.split("?")[0]!, new Map())
      expect(r?.status).not.toBe(403)
    }
  })
})

describe("with the secret a write goes through, and a chat record the reader wrote is signed", () => {
  test("a chat message is recorded as the reader's, carries a signature that verifies, and no other record is changed", async () => {
    const r = await post("/live/send?kind=chat&f=x.html", "-mwr #501 et fixe le guard", { [SECRET_HEADER]: drawerSecret() })
    expect(r!.status).toBe(200)
    const rows = replies()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ who: "you", kind: "chat", board: "x.html", text: "-mwr #501 et fixe le guard" })
    const where = { folder: realpathSync(dir), board: "x.html" }
    expect(rows[0].folder).toBe(where.folder)
    expect(verifyReply(rows[0], drawerSecret(), where)).toBe(true)
    // the same line found in another board's file, or in the same-named board of another folder, does not verify
    expect(verifyReply(rows[0], drawerSecret(), { ...where, board: "y.html" })).toBe(false)
    expect(verifyReply(rows[0], drawerSecret(), { ...where, folder: "/somewhere/else" })).toBe(false)
  })

  test("a send still writes the answers file", async () => {
    const r = await post("/live/send?f=x.html", "my picks", { [SECRET_HEADER]: drawerSecret() })
    expect(r!.status).toBe(200)
    expect(readFileSync(join(dir, "x.answers.md"), "utf8")).toBe("my picks")
  })
})

describe("the page's list of replies shows a line as the reader's only when it verifies", () => {
  const replyTexts = async () => {
    const r = await liveResponse(dir, new Request("http://127.0.0.1:1/live/replies?f=x.html"), "/live/replies", new Map())
    return (await r!.json()).map((m: any) => `${m.who}:${m.text}`)
  }
  test("a signed chat line of the reader's is listed, one of the agent's is listed, and every other line that says it is the reader's is left out", async () => {
    await post("/live/send?kind=chat&f=x.html", "real one", { [SECRET_HEADER]: drawerSecret() })
    const file = join(dir, "x.replies.jsonl")
    const good = JSON.parse(readFileSync(file, "utf8").trim().split("\n")[0]!)
    const add = (o: Record<string, unknown>) => appendFileSync(file, JSON.stringify(o) + "\n")
    add({ at: "2026-11-16T09:00:00.000Z", time: "09:00", who: "the agent", text: "a line of mine" })
    add({ at: "2026-11-16T09:00:01.000Z", time: "09:00", who: "you", text: "unsigned" })
    // an answer to a question card is checked by its own signature over the question it answered, so an unsigned one is left out too
    add({ at: "2026-11-16T09:00:02.000Z", time: "09:00", who: "you", kind: "answer", id: "q1", picks: ["a"], text: "an answer" })
    add({ ...good, text: "edited after signing" })
    add({ ...good, text: "wrong folder", folder: "/elsewhere" })
    add({ ...good, text: "wrong board", board: "y.html" })
    const { kind: _k, board: _b, folder: _f, ...old } = good
    add({ ...old, text: "old format" })
    expect(await replyTexts()).toEqual(["you:real one", "the agent:a line of mine"])
  })
  test("with no secret on the machine no line of the reader's is listed, and none is made", async () => {
    await post("/live/send?kind=chat&f=x.html", "real one", { [SECRET_HEADER]: drawerSecret() })
    rmSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!, { force: true })
    expect(await replyTexts()).toEqual([])
    expect(existsSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!)).toBe(false)
  })
})

describe("the served page carries the secret and sends it with every write", () => {
  test("the page holds the secret and wraps fetch so a POST carries the header", () => {
    const out = inject(BOARD, join(dir, "x.html"), "1")
    expect(out).toContain(drawerSecret())
    expect(out).toContain(SECRET_HEADER)
    expect(out).toMatch(/window\.fetch=function/)
  })

  test("the secret in the page is the one the endpoint accepts", async () => {
    const out = inject(BOARD, join(dir, "x.html"), "1")
    expect(out).toContain(`h.set("${SECRET_HEADER}",LSEC)`)
    expect(out).toContain(`LSEC=${JSON.stringify(drawerSecret())}`)
  })
})

describe("the page wrapper adds the secret to same-origin POSTs only", () => {
  // Runs the served head script against a fake window, as the browser would, and reads what fetch received.
  const run = (url: string, init: RequestInit, search = "") => {
    const seen: { url: string; init?: any }[] = []
    const win: any = { fetch: (u: string, o?: any) => (seen.push({ url: u, init: o }), Promise.resolve(null)) }
    const loc = { href: "http://127.0.0.1:1/x.html", origin: "http://127.0.0.1:1", search }
    const out = inject(BOARD, join(dir, "x.html"), "1")
    const head = out.match(/<head><script>([\s\S]*?)<\/script>/)![1]!
    try { new Function("window", "location", "localStorage", head)(win, loc, { getItem: () => null, setItem() {} }) } catch { /* the rest of the page script needs a DOM */ }
    win.fetch(url, init)
    return new Headers(seen[0]!.init?.headers).get(SECRET_HEADER)
  }
  test("a POST to the page's own origin carries the secret, whatever shape its headers come in", () => {
    expect(run("/live/send?f=x.html", { method: "POST", headers: { "content-type": "text/plain" } })).toBe(drawerSecret())
    expect(run("http://127.0.0.1:1/live/send", { method: "post", headers: new Headers({ a: "b" }) })).toBe(drawerSecret())
    expect(run("/live/send", { method: "POST", headers: [["a", "b"]] })).toBe(drawerSecret())
  })
  test("a POST to another origin never carries it, and a GET carries nothing", () => {
    expect(run("https://example.org/x", { method: "POST" })).toBeNull()
    expect(run("/live/replies", { method: "GET" })).toBeNull()
  })
  test("an ephemeral page still gets the wrapper", () => {
    expect(run("/live/send", { method: "POST" }, "?ephemeral")).toBe(drawerSecret())
  })
})

describe("odd input is refused, never thrown", () => {
  test("a non-ASCII header or signature of the right length is a plain no", async () => {
    const e = "é".repeat(64)
    expect((await post("/live/send?kind=chat&f=x.html", "x", { [SECRET_HEADER]: e }))!.status).toBe(403)
    expect(verifyReply({ at: "a", who: "you", text: "t", kind: "chat", board: "x.html", folder: "/b", sig: e }, drawerSecret(), { folder: "/b", board: "x.html" })).toBe(false)
  })
  test("separate processes racing to create the secret end with one value, in a private file and directory", async () => {
    const p = join(root, "race", "nested", "secret")
    const mod = join(import.meta.dir, "shared", "drawer-secret.ts")
    const code = `import { drawerSecret } from ${JSON.stringify(mod)}; process.stdout.write(drawerSecret())`
    const run = () => Bun.spawn(["bun", "-e", code], { env: { ...process.env, NICEBOARD_DRAWER_SECRET_FILE: p }, stdout: "pipe" })
    const procs = Array.from({ length: 8 }, run)
    const got = await Promise.all(procs.map((q) => new Response(q.stdout).text()))
    expect(new Set(got).size).toBe(1)
    expect(got[0]).toMatch(/^[0-9a-f]{64}$/)
    expect(readFileSync(p, "utf8").trim()).toBe(got[0])
    expect(statSync(p).mode & 0o777).toBe(0o600)
    expect(statSync(join(root, "race", "nested")).mode & 0o777).toBe(0o700)
  })
  test("a secret file that holds junk is replaced by a well formed one, still private", () => {
    const p = join(root, "junk")
    process.env.NICEBOARD_DRAWER_SECRET_FILE = p
    writeFileSync(p, "not a secret", { mode: 0o644 })
    const s = drawerSecret()
    expect(s).toMatch(/^[0-9a-f]{64}$/)
    expect(readFileSync(p, "utf8").trim()).toBe(s)
    expect(statSync(p).mode & 0o777).toBe(0o600)
  })
})

describe("an answer the reader gave is signed over everything it says, and only a signed one counts", () => {
  const rec = { at: "2026-11-16T09:00:00.000Z", time: "09:00", board: "x.html", folder: "/b/boards", ask: "d".repeat(64), who: "you", kind: "answer", id: "q1", picks: ["a", "b"], other: "and more", text: "a | b · and more" }
  const ask = () => askOn(dir, "x.html", { header: "H", question: "Q?", multi: true, options: [{ label: "a" }, { label: "b" }] })
  const lines = () => readFileSync(join(dir, "x.replies.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
  const rewrite = (fn: (r: any) => any) => writeFileSync(join(dir, "x.replies.jsonl"), lines().map((r) => JSON.stringify(r.kind === "answer" ? fn(r) : r)).join("\n") + "\n")

  test("a signature verifies, and any change to any field breaks it", () => {
    const s = drawerSecret()
    const sig = signAnswer(rec, s)
    expect(sig).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyAnswer({ ...rec, sig }, s)).toBe(true)
    for (const bad of [{ at: "2026-11-16T09:00:01.000Z" }, { time: "09:01" }, { board: "y.html" }, { board: undefined }, { folder: "/other" }, { folder: undefined }, { ask: "e".repeat(64) }, { ask: undefined }, { time: undefined }, { who: "the agent" }, { kind: "ask" }, { id: "q2" }, { picks: ["a"] }, { picks: ["b", "a"] }, { other: "else" }, { other: undefined }, { text: "a" }, { sig: "0".repeat(64) }, { sig: undefined }, { sig: "é".repeat(64) }])
      expect(verifyAnswer({ ...rec, sig, ...bad } as never, s)).toBe(false)
    expect(verifyAnswer({ ...rec, sig }, "another-secret")).toBe(false)
  })

  test("a chat signature is not an answer signature and the other way round", () => {
    const s = drawerSecret()
    const chat = signReply({ at: rec.at, who: "you", text: rec.text, board: rec.board, folder: rec.folder }, s)
    expect(verifyAnswer({ ...rec, sig: chat }, s)).toBe(false)
    expect(verifyReply({ at: rec.at, who: "you", text: rec.text, kind: "chat", board: rec.board, folder: rec.folder, sig: signAnswer(rec, s) }, s, { folder: rec.folder, board: rec.board })).toBe(false)
  })

  test("verifyRecord asks the right check of each kind of record", () => {
    const s = drawerSecret()
    const where = { folder: rec.folder, board: rec.board }
    const chatRec = { at: rec.at, who: "you", text: "hi", board: rec.board, folder: rec.folder }
    expect(verifyRecord({ ...rec, sig: signAnswer(rec, s) }, s, where)).toBe(true)
    expect(verifyRecord({ ...chatRec, kind: "chat", sig: signReply(chatRec, s) }, s, where)).toBe(true)
    expect(verifyRecord({ ...rec, sig: signReply({ at: rec.at, who: "you", text: rec.text, board: rec.board, folder: rec.folder }, s) }, s, where)).toBe(false)
    expect(verifyRecord({ ...chatRec, kind: "chat" }, s, where)).toBe(false)
    expect(verifyRecord({ ...chatRec, kind: "chat", sig: signAnswer(rec, s) }, s, where)).toBe(false)
  })

  test("the answer endpoint writes a signed record that verifies, and answerOf returns it", async () => {
    const a = ask()
    const r = await post("/live/answer?f=x.html", JSON.stringify({ id: a.id, picks: ["a", "b"], other: "and more" }), { [SECRET_HEADER]: drawerSecret() })
    expect(r!.status).toBe(200)
    const [, row] = lines()
    expect(row).toMatchObject({ who: "you", kind: "answer", id: a.id, picks: ["a", "b"], other: "and more" })
    expect(verifyAnswer(row, drawerSecret())).toBe(true)
    expect(answerOf(dir, "x.html", a.id)).toMatchObject({ id: a.id, picks: ["a", "b"], other: "and more" })
  })

  test("answerOn alone signs too, so the tail and the page agree", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    expect(verifyAnswer(lines()[1], drawerSecret())).toBe(true)
  })

  test("an answer line that is not signed, or signed wrong, or edited after, is not an answer", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    expect(answerOf(dir, "x.html", a.id)).not.toBeNull()
    rewrite((r) => { const { sig: _s, ...rest } = r; return rest })
    expect(answerOf(dir, "x.html", a.id)).toBeNull() // a line from before signing
    rewrite((r) => ({ ...r, sig: "0".repeat(64) }))
    expect(answerOf(dir, "x.html", a.id)).toBeNull() // a wrong signature
    rewrite((r) => ({ ...r, sig: signReply({ at: r.at, who: "you", text: r.text, board: r.board, folder: r.folder }) }))
    expect(answerOf(dir, "x.html", a.id)).toBeNull() // a chat signature on an answer
    rewrite((r) => ({ ...r, sig: signAnswer(r) }))
    expect(answerOf(dir, "x.html", a.id)).not.toBeNull() // properly signed again
    rewrite((r) => ({ ...r, picks: ["b"] }))
    expect(answerOf(dir, "x.html", a.id)).toBeNull() // picks changed after signing
  })

  test("an unsigned line never blocks the reader's real answer: only a verified answer closes a question", async () => {
    const a = ask()
    appendFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ at: new Date().toISOString(), who: "you", kind: "answer", id: a.id, picks: ["a"], text: "a" }) + "\n")
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
    const r = await post("/live/answer?f=x.html", JSON.stringify({ id: a.id, picks: ["b"] }), { [SECRET_HEADER]: drawerSecret() })
    expect(r!.status).toBe(200)
    expect(answerOf(dir, "x.html", a.id)).toMatchObject({ picks: ["b"] })
  })

  test("a verified answer closes the question: a second one is refused", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["b"] })).toMatchObject({ ok: false, status: 409 })
  })

  test("the page's list of replies leaves out an answer that does not verify, so the drawer never draws it", async () => {
    const a = ask()
    appendFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ at: new Date().toISOString(), who: "you", kind: "answer", id: a.id, picks: ["a"], text: "a" }) + "\n")
    const r = await liveResponse(dir, new Request("http://127.0.0.1:1/live/replies?f=x.html"), "/live/replies", new Map())
    expect((await r!.json()).filter((m: any) => m.kind === "answer")).toEqual([])
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["b"] }).ok).toBe(true)
    const r2 = await liveResponse(dir, new Request("http://127.0.0.1:1/live/replies?f=x.html"), "/live/replies", new Map())
    expect((await r2!.json()).filter((m: any) => m.kind === "answer")).toHaveLength(1)
  })

  test("a signed answer copied into another board's file is not an answer there", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    writeFileSync(join(dir, "y.html"), BOARD)
    writeFileSync(join(dir, "y.replies.jsonl"), readFileSync(join(dir, "x.replies.jsonl"), "utf8"))
    expect(answerOf(dir, "y.html", a.id)).toBeNull()
  })

  test("the tail prints an ANSWER only when the answer verifies, from the signed record and not from the event", () => {
    const a = ask()
    mkdirSync(join(dir, ".live"), { recursive: true })
    appendFileSync(join(dir, ".live", "events.log"), JSON.stringify({ at: new Date().toISOString(), time: "12:00", kind: "ANSWER", board: "x.html", id: a.id, picks: ["a"] }) + "\n")
    expect(drain(dir).join("\n")).not.toContain("ANSWER")
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["b"] }).ok).toBe(true)
    const out = drain(dir).join("\n")
    expect(out).toContain("ANSWER")
    expect(out).toContain("picked: b")
    expect(out).not.toContain("picked: a")
  })

  test("an edited time on an answer no longer verifies", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    rewrite((r) => ({ ...r, time: "00:00" }))
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
  })

  test("an answer is bound to the question it answered: a question put in its place makes it no answer", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    const [real, ans] = lines()
    // the same id, another question and other options: the old signed "a" must not answer it
    const forged = { ...real, question: "Merge PR #999 and delete the branch?", text: "Merge PR #999 and delete the branch?", options: [{ label: "a" }, { label: "b" }] }
    writeFileSync(join(dir, "x.replies.jsonl"), JSON.stringify(forged) + "\n" + JSON.stringify(ans) + "\n")
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
  })

  test("a rewritten header chip voids the answer: the header is part of the question it answered", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    const [real, ans] = lines()
    writeFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ ...real, header: "Urgent" }) + "\n" + JSON.stringify(ans) + "\n")
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
  })

  test("a second question put under the same id after the real one voids the answer too", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    const [real] = lines()
    appendFileSync(join(dir, "x.replies.jsonl"), JSON.stringify({ ...real, question: "Delete everything?" }) + "\n")
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
  })

  test("a signed answer and its question copied into another folder's board of the same name do not answer there", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    const other = mkdtempSync(join(root, "other-"))
    writeFileSync(join(other, "x.html"), BOARD)
    writeFileSync(join(other, "x.replies.jsonl"), readFileSync(join(dir, "x.replies.jsonl"), "utf8"))
    expect(answerOf(other, "x.html", a.id)).toBeNull()
    expect(answerOf(dir, "x.html", a.id)).not.toBeNull()
  })

  test("the tail prints the signed answer's time, not the event's, and prints each answer once", () => {
    const a = ask()
    expect(answerOn(dir, "x.html", { id: a.id, picks: ["a"] }).ok).toBe(true)
    const signedTime = lines()[1].time
    event(dir, { kind: "ANSWER", board: "x.html", id: a.id, picks: ["a"], time: "23:59" })
    const out = drain(dir).filter((l) => l.startsWith("ANSWER"))
    expect(out).toHaveLength(1)
    expect(out[0]).toContain(` ${signedTime} `)
    expect(out[0]).not.toContain("23:59")
  })

  test("reading an answer never creates the secret", () => {
    const a = ask()
    rmSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!, { force: true })
    expect(answerOf(dir, "x.html", a.id)).toBeNull()
    expect(existsSync(process.env.NICEBOARD_DRAWER_SECRET_FILE!)).toBe(false)
  })
})

describe("the gate is on unless a test turns it off", () => {
  test("enforcement defaults to on in a fresh process, whatever other test files did to this one", () => {
    const r = Bun.spawnSync(["bun", "-e", `import { drawerGate } from ${JSON.stringify(join(import.meta.dir, "shared", "drawer-secret.ts"))}; console.log(String(drawerGate.enforce))`])
    expect(r.stdout.toString().trim()).toBe("true")
  })
})

// demo#519: serve never hands out the secret's folder, whatever spelling, wrapper or earlier link brought a folder to it.
describe("serve refuses the secret's folder, and a request never reaches into it (demo#519)", () => {
  const { serve, servesSecretFolder, inSecretDir } = require("./Live.ts") as typeof import("./Live.ts")
  let fh = ""
  const was2 = { home: process.env.HOME, xdg: process.env.XDG_STATE_HOME }
  beforeEach(() => {
    fh = join(root, "fh")
    mkdirSync(join(fh, ".local", "state", "niceboard"), { recursive: true })
    writeFileSync(join(fh, ".local", "state", "niceboard", "drawer-secret"), "dummy-secret")
    delete process.env.NICEBOARD_DRAWER_SECRET_FILE
    process.env.HOME = fh
    process.env.XDG_STATE_HOME = join(fh, ".local", "state") // what a fake HOME resolves to: bun's userInfo().homedir does not follow a changed HOME
  })
  afterEach(() => {
    if (was2.home === undefined) delete process.env.HOME; else process.env.HOME = was2.home
    if (was2.xdg === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = was2.xdg
  })

  test("the secret's folder and every folder above it are refused, each a real path", () => {
    expect(secretPath()).toBe(join(fh, ".local", "state", "niceboard", "drawer-secret"))
    for (const d of [fh, join(fh, ".local"), join(fh, ".local", "state"), join(fh, ".local", "state", "niceboard"), "/", join(fh, ".local", "..")]) expect(servesSecretFolder(d)).toBe(true)
    expect(() => serve(fh, 0)).toThrow(/drawer secret/)
    expect(() => serve(join(fh, ".local", "state", "niceboard"), 0)).toThrow(/drawer secret/)
  })

  test("a symlink to home, and /proc/self/root, name the same folder", () => {
    symlinkSync(fh, join(root, "h"))
    expect(servesSecretFolder(join(root, "h"))).toBe(true)
    expect(servesSecretFolder(`/proc/self/root${fh}`)).toBe(true)
    expect(() => serve(join(root, "h"), 0)).toThrow(/drawer secret/)
  })

  test("a folder before the secret is created is still refused, and a sibling folder is not", () => {
    rmSync(join(fh, ".local"), { recursive: true })
    expect(servesSecretFolder(fh)).toBe(true)
    mkdirSync(join(fh, "Projets", "x", ".local", "pm"), { recursive: true })
    expect(servesSecretFolder(join(fh, "Projets", "x", ".local", "pm"))).toBe(false)
    expect(servesSecretFolder(join(fh, "Projets"))).toBe(false)
  })

  test("a request whose real path is inside the secret's folder answers 403, even through a link made earlier", async () => {
    symlinkSync(join(fh, ".local", "state", "niceboard"), join(dir, "n"))
    symlinkSync(join(fh, ".local", "state", "niceboard", "drawer-secret"), join(dir, "s.txt"))
    expect(inSecretDir(realpathSync(join(dir, "s.txt")))).toBe(true)
    const s = serve(dir, 0)
    try {
      for (const p of ["/s.txt", "/n/drawer-secret"]) {
        const r = await fetch(`http://127.0.0.1:${s.port}${p}`)
        expect(r.status).toBe(403)
        expect(await r.text()).not.toContain("dummy-secret")
      }
      expect((await fetch(`http://127.0.0.1:${s.port}/x.html`)).status).toBe(200)
    } finally { s.stop(true) }
  })

  test("a hardlink to the secret, or to any file in its folder, is never served, whatever its name", async () => {
    const s = serve(dir, 0)
    try {
      linkSync(join(fh, ".local", "state", "niceboard", "drawer-secret"), join(dir, "s.txt"))
      mkdirSync(join(dir, "sub"))
      linkSync(join(fh, ".local", "state", "niceboard", "drawer-secret"), join(dir, "sub", "s3.svg"))
      for (const p of ["/s.txt", "/sub/s3.svg"]) {
        const r = await fetch(`http://127.0.0.1:${s.port}${p}`)
        expect(r.status).toBe(403)
        expect(await r.text()).not.toContain("dummy-secret")
      }
      expect((await fetch(`http://127.0.0.1:${s.port}/x.html`)).status).toBe(200)
    } finally { s.stop(true) }
  })

  test("an override variable moves the secret, never the protection of the default one under the real home", () => {
    // serve's own line can set the variables: the secret in force goes elsewhere, the real home's default stays protected
    process.env.XDG_STATE_HOME = join(root, "e")
    expect(secretPath()).toBe(join(root, "e", "niceboard", "drawer-secret"))
    const real = join(userInfo().homedir, ".local", "state", "niceboard", "drawer-secret")
    expect(inSecretDir(real)).toBe(true)
    expect(servesSecretFolder(userInfo().homedir)).toBe(true)
    expect(servesSecretFolder(join(userInfo().homedir, ".local"))).toBe(true)
    expect(() => serve(userInfo().homedir, 0)).toThrow(/drawer secret/)
    process.env.NICEBOARD_DRAWER_SECRET_FILE = join(root, "other")
    expect(servesSecretFolder(userInfo().homedir)).toBe(true)
    expect(servesSecretFolder(dir)).toBe(false)
  })

  test("HOME on the serve line does not move the default secret: it is read from the account, not from $HOME", () => {
    const env = { ...process.env, HOME: "/tmp/e" } as Record<string, string | undefined>
    delete env.XDG_STATE_HOME; delete env.NICEBOARD_DRAWER_SECRET_FILE
    const code = `import { servesSecretFolder } from ${JSON.stringify(join(import.meta.dir, "Live.ts"))}; console.log(servesSecretFolder(${JSON.stringify(userInfo().homedir)}))`
    const r = require("node:child_process").spawnSync(process.execPath, ["-e", code], { env, encoding: "utf8" })
    expect(r.stdout.trim()).toBe("true")
  })

  test("the file is checked on the descriptor it is served from: a path swapped for a hardlink still answers 403", async () => {
    const s = serve(dir, 0)
    try {
      const f = join(dir, "swap.txt")
      writeFileSync(f, "ordinary")
      let leaked = 0
      for (let i = 0; i < 200; i++) {
        rmSync(f, { force: true })
        writeFileSync(f, "ordinary")
        const swap = (async () => { rmSync(f, { force: true }); linkSync(join(fh, ".local", "state", "niceboard", "drawer-secret"), f) })()
        const r = await fetch(`http://127.0.0.1:${s.port}/swap.txt`)
        await swap
        if ((await r.text()).includes("dummy-secret")) leaked++
      }
      expect(leaked).toBe(0)
    } finally { s.stop(true) }
  })
})
