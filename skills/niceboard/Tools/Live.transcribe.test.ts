// Dictation in the drawer (demo#716): the route that turns a recorded clip into text with the local faster-whisper wrapper,
// and the drawer that records it. T1: the route, a real WebM clip against a fake engine. T2: the served drawer, a fake MediaRecorder.
// T3: the real engine on a French and an English clip, behind NICEBOARD_STT_E2E=1 (about 10 s and 600 MB, the model must be cached).
// The module's own behaviour (keys, timer, limits, language) is in shared/dictate.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildBoard, parseBoard } from "./Board.ts"
import { drain, inject, serve } from "./Live.ts"
import { drawerGate, drawerSecret, SECRET_HEADER } from "./shared/drawer-secret.ts"
import { runPage } from "./shared/pintest.ts"
// a test never reads or creates the real secret in the user's state directory (demo#503)
process.env.NICEBOARD_DRAWER_SECRET_FILE ??= `${process.env.TMPDIR || "/tmp"}/niceboard-test-secret-${process.pid}`
drawerGate.enforce = false

const BOARD = '<!doctype html><html><head></head><body><div class="zone"></div><script>window.BRAINSTORM_KEY="brainstorm:x.html"</script></body></html>'
const CLIPS = join(import.meta.dir, "fixtures", "stt")
const FR = readFileSync(join(CLIPS, "fr.webm"))
const EN = readFileSync(join(CLIPS, "en.webm"))
const DICTATE = readFileSync(join(import.meta.dir, "shared", "dictate.js"), "utf8")

// A fake `uv`: it records what it was called with, then writes <stem>.txt into --output as extract-transcript.py does.
const FAKE_UV = `#!/usr/bin/env bash
printf '%s\\n' "$@" > "$FAKE_STT_LOG"
echo "HF_HUB_OFFLINE=$HF_HUB_OFFLINE" >> "$FAKE_STT_LOG"
if [ -n "$FAKE_STT_CHILD" ]; then sleep 60 & echo $! > "$FAKE_STT_CHILD"; fi
if [ -n "$FAKE_STT_SLEEP" ]; then sleep "$FAKE_STT_SLEEP"; fi
if [ -n "$FAKE_STT_FAIL" ]; then echo "boom: the model could not be loaded" >&2; exit 1; fi
args=("$@"); out=""
for ((i=0;i<\${#args[@]};i++)); do [ "\${args[i]}" = "--output" ] && out="\${args[i+1]}"; done
clip="\${args[3]}"; stem="$(basename "$clip")"; stem="\${stem%.*}"
if [ -n "$FAKE_STT_NOFILE" ]; then exit 0; fi
printf '%s' "\${FAKE_STT_TEXT-bonjour tout le monde}" > "$out/$stem.txt"
`

const KEYS = ["NICEBOARD_STT_UV", "NICEBOARD_STT_SCRIPT", "NICEBOARD_STT_CACHE", "NICEBOARD_STT_TIMEOUT_MS", "FAKE_STT_LOG", "FAKE_STT_FAIL", "FAKE_STT_SLEEP", "FAKE_STT_CHILD", "FAKE_STT_TEXT", "FAKE_STT_NOFILE", "TMPDIR",
  "ELEVENLABS_API_KEY", "NICEBOARD_SCRIBE_URL", "NICEBOARD_SCRIBE_ENV_FILES"] as const
const was: Record<string, string | undefined> = {}
let root = "", dir = "", tmp = ""

/** a board folder, a fake uv, a wrapper script that exists, and a Hugging Face cache holding the small model */
function fixture() {
  root = mkdtempSync(join(tmpdir(), "stt-"))
  dir = join(root, "boards"); tmp = join(root, "tmp")
  mkdirSync(dir, { recursive: true }); mkdirSync(tmp)
  writeFileSync(join(dir, "x.html"), BOARD)
  writeFileSync(join(root, "uv"), FAKE_UV); chmodSync(join(root, "uv"), 0o755)
  writeFileSync(join(root, "extract-transcript.py"), "# fake wrapper\n")
  const snap = join(root, "hub", "models--Systran--faster-whisper-small", "snapshots", "abc")
  mkdirSync(snap, { recursive: true }); writeFileSync(join(snap, "model.bin"), "x")
  process.env.NICEBOARD_STT_UV = join(root, "uv")
  process.env.NICEBOARD_STT_SCRIPT = join(root, "extract-transcript.py")
  process.env.NICEBOARD_STT_CACHE = join(root, "hub")
  process.env.FAKE_STT_LOG = join(root, "argv.log")
  process.env.TMPDIR = tmp
}
beforeEach(() => { for (const k of KEYS) was[k] = process.env[k] })
afterEach(() => {
  for (const k of KEYS) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k] }
  drawerGate.enforce = false
  if (root) rmSync(root, { recursive: true, force: true })
  root = ""
})

const post = (base: string, q: string, body: BodyInit | Uint8Array = FR, headers: Record<string, string> = { "content-type": "audio/webm" }) =>
  fetch(`${base}/live/transcribe?${q}`, { method: "POST", headers, body: body as BodyInit })

describe("T1: POST /live/transcribe turns a clip into text with the local engine", () => {
  test("a real WebM clip comes back as text; the engine is called with an argument array and offline; the clip is gone afterwards", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr&model=small")
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ ok: true, text: "bonjour tout le monde" })
      const log = readFileSync(process.env.FAKE_STT_LOG!, "utf8").trim().split("\n")
      // the local transcription wrapper: uv run --quiet <script> <clip> --model small --format txt --language fr --output <dir>
      expect(log.slice(0, 3)).toEqual(["run", "--quiet", process.env.NICEBOARD_STT_SCRIPT!])
      expect(log[3]).toMatch(/\/niceboard-stt-[^/]+\/clip\.webm$/)
      expect(log.slice(4, 10)).toEqual(["--model", "small", "--format", "txt", "--language", "fr"])
      expect(log[10]).toBe("--output")
      // nothing is fetched from the network by the engine: the model must already be in the cache
      expect(log.at(-1)).toBe("HF_HUB_OFFLINE=1")
      // the clip, and the folder it was in, are deleted once the text is back; nothing lands beside the board
      expect(readdirSync(tmp)).toEqual([])
      expect(existsSync(join(dir, "attachments"))).toBe(false)
      expect(drain(dir)).toEqual([])
    } finally { s.stop(true) }
  })

  test("an English clip is asked for in English, and a model of the setting is passed through", async () => {
    fixture()
    mkdirSync(join(root, "hub", "models--Systran--faster-whisper-medium", "snapshots", "abc"), { recursive: true })
    writeFileSync(join(root, "hub", "models--Systran--faster-whisper-medium", "snapshots", "abc", "model.bin"), "x")
    process.env.FAKE_STT_TEXT = "  hello there  "
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await post(base, "f=x.html&lang=en&model=medium", EN)).json()
      expect(j).toEqual({ ok: true, text: "hello there" })
      expect(readFileSync(process.env.FAKE_STT_LOG!, "utf8")).toContain("--model\nmedium\n--format\ntxt\n--language\nen\n")
    } finally { s.stop(true) }
  })

  test("a language or a model outside the lists is refused before anything runs: no argument ever reaches a shell", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      for (const q of ["f=x.html&lang=de", "f=x.html&lang=fr&model=small%3B%20touch%20/tmp/pwned", "f=x.html&lang=fr&model=../../etc/passwd", "f=x.html"]) {
        expect((await post(base, q)).status).toBe(400)
      }
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
    } finally { s.stop(true) }
  })

  test("it needs the drawer secret the served page carries, like every write", async () => {
    fixture()
    drawerGate.enforce = true
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      expect((await post(base, "f=x.html&lang=fr")).status).toBe(403)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
      const ok = await post(base, "f=x.html&lang=fr", FR, { "content-type": "audio/webm", [SECRET_HEADER]: drawerSecret() })
      expect(ok.status).toBe(200)
      // the probe is a read: it needs no secret
      expect((await fetch(`${base}/live/transcribe?f=x.html`)).status).toBe(200)
    } finally { s.stop(true) }
  })

  test("a body over the 2 MB cap is refused with 413, and a clip of the longest dictation (120 s at 32 kbps, 480 KB) fits", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      expect((await post(base, "f=x.html&lang=fr", new Uint8Array(2 * 1024 * 1024 + 1))).status).toBe(413)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
      expect((await post(base, "f=x.html&lang=fr", new Uint8Array(120 * 4000))).status).toBe(200)
    } finally { s.stop(true) }
  })

  test("an empty body and a board that does not exist are refused", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      expect((await post(base, "f=x.html&lang=fr", new Uint8Array(0))).status).toBe(400)
      expect((await post(base, "f=nope.html&lang=fr")).status).toBe(404)
    } finally { s.stop(true) }
  })

  test("silence is not an error: the text is empty and the page says nothing was heard", async () => {
    fixture()
    process.env.FAKE_STT_TEXT = ""
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try { expect(await (await post(base, "f=x.html&lang=fr")).json()).toEqual({ ok: true, text: "" }) } finally { s.stop(true) }
  })

  // field report of 2026-11-23: a clip with no audio (a header only) ran the engine to the end with no text written, which
  // answered "the speech engine wrote no text" as a failure and kept a 110-byte file in attachments/
  test("an engine that ends well and writes no text heard nothing: an empty text, not a failure, and no clip kept", async () => {
    fixture()
    process.env.FAKE_STT_NOFILE = "1"
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr")
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ ok: true, text: "" })
      expect(existsSync(join(dir, "attachments"))).toBe(false)
    } finally { s.stop(true) }
  })

  test("when the engine fails the clip is kept in the board's attachments folder, and the answer says where", async () => {
    fixture()
    process.env.FAKE_STT_FAIL = "1"
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr")
      expect(r.status).toBe(500)
      const j = await r.json()
      expect(j.ok).toBe(false)
      expect(j.error).toContain("boom")
      expect(j.kept).toMatch(/^attachments\/x-dictation-\d{4}-\d\d-\d\d-\d{4}\.webm$/)
      expect(readFileSync(join(dir, j.kept))).toEqual(FR)
      // the folder ignores itself, and the temporary one is gone
      expect(readFileSync(join(dir, "attachments", ".gitignore"), "utf8")).toBe("*\n")
      expect(readdirSync(tmp)).toEqual([])
    } finally { s.stop(true) }
  })

  test("an engine that runs too long is stopped at the timeout, and the clip is kept", async () => {
    fixture()
    process.env.FAKE_STT_SLEEP = "5"
    process.env.NICEBOARD_STT_TIMEOUT_MS = "400"
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const t0 = Date.now(), r = await post(base, "f=x.html&lang=fr"), j = await r.json()
      expect(Date.now() - t0).toBeLessThan(4000)
      expect(r.status).toBe(504)
      expect(j.ok).toBe(false)
      expect(j.kept).toMatch(/^attachments\/x-dictation-/)
      expect(readdirSync(tmp)).toEqual([])
    } finally { s.stop(true) }
  })
})

// ElevenLabs Scribe as an opt-in engine. Local stays the
// default; Scribe is used only when the request names it. A loopback mock stands in for ElevenLabs: no test reaches the network.
type ScribeHit = { key: string | null; lang: string | null; diarize: string | null; bytes: number }
function scribeMock(answer: () => Response = () => Response.json({ text: "  bonjour depuis Scribe  ", language_code: "fra" })) {
  const hits: ScribeHit[] = []
  const m = Bun.serve({
    port: 0,
    async fetch(req) {
      const f = await req.formData(), file = f.get("file") as File | null
      hits.push({ key: req.headers.get("xi-api-key"), lang: f.get("language_code") as string | null, diarize: f.get("diarize") as string | null, bytes: file ? file.size : 0 })
      return answer()
    },
  })
  process.env.NICEBOARD_SCRIBE_URL = `http://127.0.0.1:${m.port}/v1/speech-to-text`
  return { hits, stop: () => m.stop(true) }
}
/** the key in the environment only: no env file is read, so the machine's own key never reaches a test */
function scribeKey(key: string | null) {
  process.env.NICEBOARD_SCRIBE_ENV_FILES = ""
  if (key === null) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = key
}

describe("T1: ElevenLabs Scribe is an opt-in engine; local stays the default", () => {
  test("with a key set and Scribe reachable, a dictation that names no engine still runs locally, and Scribe hears nothing", async () => {
    fixture(); scribeKey("sk-test")
    const mock = scribeMock(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      expect(await (await post(base, "f=x.html&lang=fr")).json()).toEqual({ ok: true, text: "bonjour tout le monde" })
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(true)
      expect(mock.hits).toHaveLength(0)
      const p = await (await fetch(`${base}/live/transcribe?f=x.html`)).json()
      expect(p.engine).toBe("local")
      expect(p.ok).toBe(true)
    } finally { s.stop(true); mock.stop() }
  })

  test("engine=scribe sends the clip to Scribe with the key in a header and the language, and answers the same { ok, text }", async () => {
    fixture(); scribeKey("sk-test")
    const mock = scribeMock(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr&engine=scribe")
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ ok: true, text: "bonjour depuis Scribe" })
      expect(mock.hits).toEqual([{ key: "sk-test", lang: "fr", diarize: "false", bytes: FR.length }])
      // the local engine never ran, and nothing was kept
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
      expect(existsSync(join(dir, "attachments"))).toBe(false)
      expect(readdirSync(tmp)).toEqual([])
    } finally { s.stop(true); mock.stop() }
  })

  test("the probe reports both engines and why one is not available: no key names ELEVENLABS_API_KEY", async () => {
    fixture(); scribeKey(null)
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const p = await (await fetch(`${base}/live/transcribe?f=x.html`)).json()
      expect(p.engine).toBe("local")
      expect(p.ok).toBe(true)
      expect(p.engines.local).toEqual({ ok: true })
      expect(p.engines.scribe.ok).toBe(false)
      expect(p.engines.scribe.reason).toContain("ELEVENLABS_API_KEY")
      const ps = await (await fetch(`${base}/live/transcribe?f=x.html&engine=scribe`)).json()
      expect(ps.engine).toBe("scribe")
      expect(ps.ok).toBe(false)
      expect(ps.reason).toContain("ELEVENLABS_API_KEY")
      scribeKey("sk-test")
      const ok = await (await fetch(`${base}/live/transcribe?f=x.html&engine=scribe`)).json()
      expect(ok.ok).toBe(true)
      expect(ok.engines.scribe).toEqual({ ok: true })
      // the key itself is never in an answer
      expect(JSON.stringify(ok)).not.toContain("sk-test")
    } finally { s.stop(true) }
  })

  test("engine=scribe without a key answers an error naming the key, keeps the clip, and never falls back to the local engine", async () => {
    fixture(); scribeKey(null)
    const mock = scribeMock(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr&engine=scribe")
      expect(r.status).toBe(503)
      const j = await r.json()
      expect(j.ok).toBe(false)
      expect(j.error).toContain("ELEVENLABS_API_KEY")
      expect(j.kept).toMatch(/^attachments\/x-dictation-/)
      expect(readFileSync(join(dir, j.kept))).toEqual(FR)
      expect(mock.hits).toHaveLength(0)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
    } finally { s.stop(true); mock.stop() }
  })

  test("a Scribe refusal or an unreachable Scribe keeps the clip, says why, and never falls back to the local engine", async () => {
    fixture(); scribeKey("sk-secret")
    const mock = scribeMock(() => new Response("quota_exceeded", { status: 401 })), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr&engine=scribe"), j = await r.json()
      expect(r.status).toBe(502)
      expect(j.ok).toBe(false)
      expect(j.error).toContain("401")
      expect(j.error).not.toContain("sk-secret")
      expect(readFileSync(join(dir, j.kept))).toEqual(FR)
      mock.stop()
      // nothing listens there any more: a network failure
      const r2 = await post(base, "f=x.html&lang=fr&engine=scribe"), j2 = await r2.json()
      expect(r2.status).toBe(502)
      expect(j2.ok).toBe(false)
      expect(j2.kept).toMatch(/^attachments\/x-dictation-/)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
      expect(readdirSync(tmp)).toEqual([])
    } finally { s.stop(true); mock.stop() }
  })

  test("an engine outside the fixed list is refused before anything runs", async () => {
    fixture(); scribeKey("sk-test")
    const mock = scribeMock(), s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      for (const q of ["f=x.html&lang=fr&engine=openai", "f=x.html&lang=fr&engine=scribe%3B%20id", "f=x.html&lang=fr&engine="]) {
        expect((await post(base, q)).status).toBe(400)
      }
      expect((await (await fetch(`${base}/live/transcribe?f=x.html&engine=cloud`)).json()).ok).toBe(false)
      expect(mock.hits).toHaveLength(0)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
    } finally { s.stop(true); mock.stop() }
  })
})

describe("T1: a timeout stops the whole engine", () => {
  test("the process the engine started (faster-whisper under uv) is gone after the timeout, not orphaned holding the model", async () => {
    fixture()
    process.env.FAKE_STT_SLEEP = "30"
    process.env.FAKE_STT_CHILD = join(root, "child.pid")
    process.env.NICEBOARD_STT_TIMEOUT_MS = "500"
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const r = await post(base, "f=x.html&lang=fr")
      expect(r.status).toBe(504)
      const pid = Number(readFileSync(process.env.FAKE_STT_CHILD, "utf8").trim())
      expect(pid).toBeGreaterThan(1)
      const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
      // SIGTERM reaches the group at once; the SIGKILL grace is 2 s: gone well within 4 s
      for (let i = 0; i < 40 && alive(); i++) await new Promise((r) => setTimeout(r, 100))
      expect(alive()).toBe(false)
    } finally { s.stop(true) }
  })
})

describe("T1: when the local engine cannot run, the probe says why and nothing else transcribes", () => {
  test("with the engine in place the probe says ok, and names the model, the models cached and the longest dictation", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await fetch(`${base}/live/transcribe?f=x.html`)).json()
      expect(j).toMatchObject({ ok: true, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] })
    } finally { s.stop(true) }
  })

  test("without uv, the probe gives the reason and a dictation is refused with 503: it never goes to another engine", async () => {
    fixture()
    process.env.NICEBOARD_STT_UV = join(root, "no-such-uv")
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const j = await (await fetch(`${base}/live/transcribe?f=x.html`)).json()
      expect(j.ok).toBe(false)
      expect(j.reason).toMatch(/uv/)
      const r = await post(base, "f=x.html&lang=fr")
      expect(r.status).toBe(503)
      expect((await r.json()).error).toMatch(/uv/)
      expect(existsSync(process.env.FAKE_STT_LOG!)).toBe(false)
      // the clip is not kept either: there is nothing to retry on this machine
      expect(existsSync(join(dir, "attachments"))).toBe(false)
    } finally { s.stop(true) }
  })

  test("without the wrapper script, or without the model in the cache, the probe says which", async () => {
    fixture()
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      process.env.NICEBOARD_STT_SCRIPT = join(root, "gone.py")
      expect((await (await fetch(`${base}/live/transcribe?f=x.html`)).json()).reason).toMatch(/extract-transcript|wrapper|gone\.py/)
      process.env.NICEBOARD_STT_SCRIPT = join(root, "extract-transcript.py")
      const miss = await (await fetch(`${base}/live/transcribe?f=x.html&model=medium`)).json()
      expect(miss.ok).toBe(false)
      expect(miss.reason).toMatch(/medium/)
      expect(miss.reason).toMatch(/cache/i)
      expect((await post(base, "f=x.html&lang=fr&model=medium")).status).toBe(503)
    } finally { s.stop(true) }
  })
})

describe("the dictation module goes nowhere but the board's own server", () => {
  test("every request it makes is to /live/transcribe, and it opens no socket, beacon or browser speech service", () => {
    const calls = [...DICTATE.matchAll(/\bfetch\(([^)]*)/g)].map((m) => m[1]!)
    expect(calls.length).toBeGreaterThan(0)
    for (const c of calls) expect(c.trim()).toMatch(/^"\/live\/transcribe\?/)
    expect(DICTATE).not.toMatch(/https?:\/\//)
    expect(DICTATE).not.toMatch(/WebSocket|XMLHttpRequest|sendBeacon|EventSource|SpeechRecognition|webkitSpeech|speechSynthesis/)
  })
})

// ── T2: the served drawer, with a fake microphone and a fake MediaRecorder
const COMPILED = buildBoard(parseBoard("# Brain\n\n## Ideas\n\n```board-stickies\n- title: An idea\n```\n"), { out: "/tmp/x.html", source: "b.md", noDiagrams: true, noSketch: true })
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms))

class FakeRecorder {
  static made: FakeRecorder[] = []
  state = "inactive"; mimeType = "audio/webm;codecs=opus"
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor(public stream: unknown, public opts: Record<string, unknown> = {}) { FakeRecorder.made.push(this) }
  static isTypeSupported(t: string) { return /webm/.test(t) }
  start() { this.state = "recording" }
  stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob([FR], { type: "audio/webm" }) }); this.onstop?.() }
}

describe("T2: the drawer's microphone", () => {
  const real = { fetch: globalThis.fetch }
  let calls: { url: string; init?: RequestInit }[] = []
  let reply: () => unknown = () => ({ ok: true, text: "tableau de bord" })
  let probe: () => unknown = () => ({ ok: true, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] })
  let w: any
  beforeAll(() => { FakeRecorder.made = [] })
  afterAll(() => { globalThis.fetch = real.fetch })
  beforeEach(() => {
    calls = []; FakeRecorder.made = []
    globalThis.fetch = (async (u: any, init?: RequestInit) => {
      const url = String(u); calls.push({ url, init })
      if (url.startsWith("/live/transcribe")) return Response.json(init?.method === "POST" ? reply() : probe())
      return Response.json({}) // every other poll of the drawer
    }) as any
  })

  async function drawer(opts: { deny?: boolean } = {}) {
    w = await runPage(inject(COMPILED, "/d/x.html", "1"), "http://127.0.0.1:4390/x.html", (win: any) => {
      win.MediaRecorder = FakeRecorder
      Object.defineProperty(win.navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: () => opts.deny ? Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" })) : Promise.resolve({ getTracks: () => [{ stop() {} }] }) },
      })
    })
    await tick()
    return w
  }
  const mic = () => w.document.querySelector("#liveChat .nb-dict-mic")
  const chat = () => w.document.querySelector("#liveChat textarea")

  test("the chat box has a microphone button, a FR | EN switch beside it, and the drawer never sends by itself", async () => {
    await drawer()
    expect(mic()).not.toBeNull()
    expect(mic().disabled).toBe(false)
    expect(w.document.querySelector("#liveChat .nb-dict-lang .nb-dict-v.on").textContent.trim()).toBe("EN")
    // no row of its own: the controls sit in Send's column, under the Send button, and the form holds the box and that one column
    const col = w.document.querySelector("#liveChat > .nb-dict-col")
    expect(col).not.toBeNull()
    expect([...col.children].map((c: any) => c.tagName + (c.classList.contains("nb-dict") ? ".nb-dict" : ""))).toEqual(["BUTTON", "DIV.nb-dict"])
    expect(col.firstElementChild.type).toBe("submit")
    expect(w.document.querySelectorAll("#liveChat > .nb-dict")).toHaveLength(0)
    // the probe went to the board's own server
    expect(calls.some((c) => /^\/live\/transcribe\?f=/.test(c.url) && !c.init?.method)).toBe(true)
  })

  test("press to start, press to stop: the text lands at the caret, an input event is fired, and nothing is sent", async () => {
    await drawer()
    const ta = chat()
    ta.value = "avant  après"
    ta.setSelectionRange(6, 6)
    let inputs = 0
    ta.addEventListener("input", () => { inputs++ })
    mic().click(); await tick()
    expect(FakeRecorder.made).toHaveLength(1)
    expect(FakeRecorder.made[0]!.state).toBe("recording")
    // the 120 s ceiling at 32 kbps keeps a clip under the 2 MB cap of the route
    expect(FakeRecorder.made[0]!.opts.audioBitsPerSecond).toBe(32000)
    expect(mic().getAttribute("aria-pressed")).toBe("true")
    mic().click(); await tick(80)
    const sent = calls.filter((c) => /^\/live\/transcribe\?/.test(c.url) && c.init?.method === "POST")
    expect(sent).toHaveLength(1)
    expect(sent[0]!.url).toContain("f=x.html")
    expect(sent[0]!.url).toContain("lang=en")
    expect(ta.value).toBe("avant tableau de bord après")
    expect(inputs).toBeGreaterThan(0)
    // the draft code saw the input: a reload gives it back
    const keys = [...Array(w.localStorage.length).keys()].map((i) => w.localStorage.key(i) as string)
    const draft = keys.find((k) => k.endsWith(":chatdraft"))
    expect(draft).toBeDefined()
    expect(w.localStorage.getItem(draft!)).toBe("avant tableau de bord après")
    // nothing was sent to the agent
    expect(calls.some((c) => c.url.startsWith("/live/send"))).toBe(false)
    expect(w.document.querySelectorAll("#liveMsgs .you")).toHaveLength(0)
    expect(mic().getAttribute("aria-pressed")).toBe("false")
  })

  test("the page's language is the dictation's, and the switch changes it and is remembered for this board", async () => {
    await drawer()
    w.document.querySelector("#liveChat .nb-dict-lang").click()
    mic().click(); await tick(); mic().click(); await tick(80)
    expect(calls.filter((c) => c.init?.method === "POST")[0]!.url).toContain("lang=fr")
    expect([...Array(w.localStorage.length).keys()].map((i) => w.localStorage.key(i)).some((k: string) => /dictlang$/.test(k))).toBe(true)
  })

  test("a refused microphone says so in the drawer, in words, without any native dialog", async () => {
    let dialogs = 0
    await drawer({ deny: true })
    w.alert = w.confirm = w.prompt = () => { dialogs++ }
    mic().click(); await tick()
    const msg = w.document.querySelector("#liveChat .nb-dict-msg")
    expect(msg.hidden).toBe(false)
    expect(msg.textContent).toMatch(/microphone/i)
    expect(msg.textContent).toMatch(/refused|blocked|allow/i)
    expect(dialogs).toBe(0)
    expect(FakeRecorder.made).toHaveLength(0)
    expect(mic().getAttribute("aria-pressed")).toBe("false")
  })

  test("when the engine is missing the microphone is disabled and its tooltip is the reason", async () => {
    probe = () => ({ ok: false, reason: "uv is not installed", model: "small", models: [], max: 120, langs: ["fr", "en"] })
    try {
      await drawer()
      expect(mic().disabled).toBe(true)
      expect(mic().title).toContain("uv is not installed")
      mic().click(); await tick()
      expect(FakeRecorder.made).toHaveLength(0)
    } finally { probe = () => ({ ok: true, model: "small", models: ["small"], max: 120, langs: ["fr", "en"] }) }
  })

  test("the same module is on the page for the Threads reply boxes: shared/threads.js mounts it on each box it draws", async () => {
    await drawer()
    expect(w.NB.dictate).toBeDefined()
    const host = w.document.createElement("div"); w.document.body.appendChild(host)
    host.innerHTML = '<div class="thr-draft"><textarea class="thr-in" data-md rows="1"></textarea><div class="thr-acts"></div></div>'
    const ta = host.querySelector("textarea")
    w.NB.dictate.mount(ta)
    expect(host.querySelector(".nb-dict-mic")).not.toBeNull()
    // idempotent: a redraw that mounts twice leaves one microphone
    w.NB.dictate.mount(ta)
    expect(host.querySelectorAll(".nb-dict-mic")).toHaveLength(1)
  })
})

describe("the page carries the module once, ahead of the drawer", () => {
  test("a served board has the dictation script and its board configuration, and the drawer mounts it on the chat box", () => {
    const out = inject(BOARD, "/d/x.html", "1")
    expect(out).toContain("NB.dictate")
    expect(out.match(/\/\* nb-dictate \*\//g)).toHaveLength(1)
    expect(out).toMatch(/NB\.dictate\.config\(\{file:"x\.html"/)
    expect(out).toMatch(/NB\.dictate\.mount\(ta\)/)
  })
  test("a board served under another base finds its transcribe route there", () => {
    const out = inject(BOARD, "/d/x.html", "1", "/boards/")
    expect(out).toContain('fetch("/boards/transcribe?f=')
    expect(out).not.toContain('fetch("/live/transcribe')
  })
})

// ── T3: the real faster-whisper, by hand: NICEBOARD_STT_E2E=1 bun test Tools/Live.transcribe.test.ts
describe.skipIf(!process.env.NICEBOARD_STT_E2E)("T3: the real engine, end to end", () => {
  test("a French clip and an English clip come back in the language spoken, never translated", async () => {
    root = mkdtempSync(join(tmpdir(), "stt-e2e-")); dir = join(root, "boards"); mkdirSync(dir)
    writeFileSync(join(dir, "x.html"), BOARD)
    for (const k of ["NICEBOARD_STT_UV", "NICEBOARD_STT_SCRIPT", "NICEBOARD_STT_CACHE", "NICEBOARD_STT_TIMEOUT_MS"]) delete process.env[k]
    const s = serve(dir, 0), base = `http://127.0.0.1:${s.port}`
    try {
      const probe = await (await fetch(`${base}/live/transcribe?f=x.html`)).json()
      expect(probe.ok).toBe(true)
      const fr = await (await post(base, "f=x.html&lang=fr&model=small", FR)).json()
      expect(fr.ok).toBe(true)
      expect(fr.text.toLowerCase()).toMatch(/bonjour/)
      expect(fr.text.toLowerCase()).toMatch(/tableau de bord/)
      const en = await (await post(base, "f=x.html&lang=en&model=small", EN)).json()
      expect(en.ok).toBe(true)
      expect(en.text.toLowerCase()).toMatch(/hello/)
      expect(en.text.toLowerCase()).toMatch(/dashboard/)
      // nothing is left behind
      expect(existsSync(join(dir, "attachments"))).toBe(false)
    } finally { s.stop(true) }
  }, 120_000)
})
