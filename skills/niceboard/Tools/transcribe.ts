/**
 * Dictation in the drawer (demo#716): a clip recorded in the page becomes text. Two engines, chosen from a fixed list:
 *
 * - `local`, the default for every board and every request that names no engine: a local faster-whisper wrapper,
 *   `uv run --quiet extract-transcript.py <clip> --model small --format txt --language fr --output <dir>`. Nothing leaves the
 *   machine: the engine runs offline (the model must already be in the Hugging Face cache).
 * - `scribe`, opt-in only: ElevenLabs Scribe, through the client in the sibling `Transcribe` folder (`Transcribe/Tools/Transcribe.ts`,
 *   `scribeRequest`), loaded on first use: a copy of Niceboard without that folder keeps the local engine, and Scribe says what is
 *   missing instead of breaking the live server's import. The clip leaves the
 *   machine. It runs only when the request names `engine=scribe`, which the page sends only after the user picked it in the
 *   dictation setting.
 *   The key is ELEVENLABS_API_KEY, from the environment or the `.env` of the Claude home (`your agent config directory` by default) and `~/.env` (NICEBOARD_SCRIBE_ENV_FILES, colon-separated,
 *   overrides the files; empty reads the environment only); it travels in a header, never in a URL, an answer or a log.
 *
 * Neither engine ever falls back to the other: a missing prerequisite is told by `probe`, never worked around.
 *
 * GET  /live/transcribe?f=<board>[&model=small][&engine=local|scribe]
 *      the probe: { ok, reason?, engine, engines: { local: { ok, reason? }, scribe: { ok, reason? } }, model, models, max, langs };
 *      ok and reason are the asked engine's (local when none is named)
 * POST /live/transcribe?f=<board>&lang=fr|en[&model=small][&engine=local|scribe]  the body is the clip; the answer is { ok, text }
 *      on failure { ok: false, error, kept? }: the clip is then kept in the board's attachments folder (kept names it), so the words are not lost.
 *      A local engine that is not installed keeps nothing (there is nothing to retry on this machine); Scribe without a key, refused or
 *      unreachable keeps the clip.
 *
 * Arguments go to the local engine as an array (spawn), never through a shell; engine, language and model come from fixed lists.
 * The clip lives in a temporary folder that is removed whatever happens.
 */
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { attachDir, attachName } from "./attach.ts"
import { getClaudeHome } from "./claudeHome.ts"

/** The part of the Transcribe tools' ElevenLabs client that dictation uses. */
type ScribeClient = {
  findApiKey(files?: readonly string[]): { key: string | null; searched: string[] }
  scribeRequest(o: { key: string; audio: Blob; name: string; language: string; diarize: boolean; url?: string; timeoutMs?: number }): Promise<{ text?: string; words?: { text: string; type?: string }[] }>
}
const SCRIBE_NO_CLIENT = "ElevenLabs Scribe needs the Transcribe tools beside Niceboard (Transcribe/Tools/Transcribe.ts), which are not installed"
let scribeClientCache: ScribeClient | null | undefined
/** The client, required on first use from the sibling folder; null when this copy of Niceboard ships without it. */
function scribeClient(): ScribeClient | null {
  if (scribeClientCache !== undefined) return scribeClientCache
  const file = join(import.meta.dir, "..", "..", "Transcribe", "Tools", "Transcribe.ts")
  try { scribeClientCache = existsSync(file) ? (require(file) as ScribeClient) : null } catch { scribeClientCache = null }
  return scribeClientCache
}

/** The engines a dictation may name. `local` is the default; `scribe` sends the clip to ElevenLabs and is only ever opt-in. */
export const ENGINES = ["local", "scribe"] as const
export type Engine = (typeof ENGINES)[number]
export const DEFAULT_ENGINE: Engine = "local"
export const LANGS = ["fr", "en"] as const
export type Lang = (typeof LANGS)[number]
/** The models the setting may name: each one is a faster-whisper model of the Hugging Face cache. */
export const MODELS = ["tiny", "base", "small", "medium", "large-v3"] as const
export const DEFAULT_MODEL = "small"
/** The longest dictation, in seconds: the page stops there. At 32 kbps that is 480 KB, well under the route's 2 MB body cap. */
export const MAX_SECONDS = 120
/** The most a clip may weigh: the cap every other /live endpoint keeps. */
export const CLIP_MAX = 2 * 1024 * 1024
/** A 120 s clip takes about 50 s with small on a laptop CPU, and a cold start adds a few seconds: three minutes is a hang. */
const DEFAULT_TIMEOUT_MS = 180_000

const nostore = { "cache-control": "no-store" }
const isLang = (s: unknown): s is Lang => (LANGS as readonly string[]).includes(s as string)
const isEngine = (s: unknown): s is Engine => (ENGINES as readonly string[]).includes(s as string)
const isModel = (s: unknown): s is (typeof MODELS)[number] => (MODELS as readonly string[]).includes(s as string)

/** Where the engine's parts are. Read at each call, so a test (or a machine with another layout) sets them in the environment. */
export function engine() {
  const e = process.env
  return {
    uv: e.NICEBOARD_STT_UV || Bun.which("uv") || "",
    script: e.NICEBOARD_STT_SCRIPT || join(getClaudeHome(), "tools", "extract-transcript.py"),
    cache: e.NICEBOARD_STT_CACHE || e.HF_HUB_CACHE || join(e.HF_HOME || join(homedir(), ".cache", "huggingface"), "hub"),
    timeoutMs: Number(e.NICEBOARD_STT_TIMEOUT_MS) > 0 ? Number(e.NICEBOARD_STT_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS,
  }
}

/** Whether faster-whisper's model is in the Hugging Face cache: a first run would download it, which this route never does. */
function cached(cache: string, model: string): boolean {
  const snaps = join(cache, `models--Systran--faster-whisper-${model}`, "snapshots")
  try { return readdirSync(snaps).some((s) => existsSync(join(snaps, s, "model.bin"))) } catch { return false }
}

/**
 * Where Scribe is and where its key is looked for. NICEBOARD_SCRIBE_URL points a test at a loopback mock; it is honoured only for a
 * loopback host, so no setting can send the key anywhere but ElevenLabs or this machine.
 */
export function scribeConfig() {
  const e = process.env
  let url: string | undefined
  try { if (e.NICEBOARD_SCRIBE_URL && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(e.NICEBOARD_SCRIBE_URL).hostname)) url = e.NICEBOARD_SCRIBE_URL } catch {}
  const files = e.NICEBOARD_SCRIBE_ENV_FILES === undefined ? undefined : e.NICEBOARD_SCRIBE_ENV_FILES.split(":").filter(Boolean)
  return { url, files }
}

type Availability = { ok: boolean; reason?: string }
const SCRIBE_NO_KEY = "ElevenLabs Scribe needs ELEVENLABS_API_KEY, which is not set"

function localAvailable(model: string): Availability {
  const e = engine()
  if (!e.uv || !existsSync(e.uv)) return { ok: false, reason: "uv is not installed, and the local speech engine runs through it" }
  if (!existsSync(e.script)) return { ok: false, reason: `the speech wrapper is missing: ${e.script} (extract-transcript.py)` }
  if (!cached(e.cache, model)) return { ok: false, reason: `the speech model "${model}" is not in the Hugging Face cache (${e.cache}); dictation never downloads it` }
  return { ok: true }
}

/** Scribe is available when a key is found; the probe never calls ElevenLabs, so it costs nothing and sends nothing. */
function scribeAvailable(): Availability {
  const client = scribeClient()
  if (!client) return { ok: false, reason: SCRIBE_NO_CLIENT }
  const { key, searched } = client.findApiKey(scribeConfig().files)
  return key ? { ok: true } : { ok: false, reason: `${SCRIBE_NO_KEY} (looked in: ${searched.join(", ")})` }
}

export type Probe = { ok: boolean; reason?: string; engine: Engine; engines: Record<Engine, Availability>; model: string; models: string[]; max: number; langs: readonly string[] }
/** What stands between this machine and a dictation, for each engine; ok and reason are the asked engine's. */
export function probe(model: string = DEFAULT_MODEL, eng: Engine = DEFAULT_ENGINE): Probe {
  const e = engine()
  const models = MODELS.filter((m) => cached(e.cache, m))
  const engines = { local: localAvailable(model), scribe: scribeAvailable() }
  return { ...engines[eng], engine: eng, engines, model, models: [...models], max: MAX_SECONDS, langs: LANGS }
}

export type Result =
  | { ok: true; text: string }
  | { ok: false; status: number; error: string; kept?: string }

const EXT: [RegExp, string][] = [[/ogg|opus/, "ogg"], [/mp4|m4a|aac/, "m4a"], [/webm/, "webm"]]
const extOf = (type: string) => EXT.find(([re]) => re.test(type))?.[1] ?? "webm"

/**
 * Run the engine on one clip. The clip is written to a temporary folder, removed afterwards; when the engine fails or times out,
 * `keep(bytes)` stores the clip (the route puts it in the board's attachments) and its name comes back as `kept`.
 */
export async function transcribe(clip: Uint8Array, o: { lang: Lang; model: string; engine?: Engine; type?: string; keep?: (clip: Uint8Array) => string }): Promise<Result> {
  if ((o.engine ?? DEFAULT_ENGINE) === "scribe") return transcribeScribe(clip, o)
  const p = localAvailable(o.model)
  if (!p.ok) return { ok: false, status: 503, error: p.reason! }
  const e = engine()
  const work = mkdtempSync(join(tmpdir(), "niceboard-stt-"))
  const file = join(work, `clip.${extOf(o.type ?? "")}`)
  try {
    writeFileSync(file, clip) // writeboard-ok: the dictated audio clip for whisper, not a page
    const args = ["run", "--quiet", e.script, file, "--model", o.model, "--format", "txt", "--language", o.lang, "--output", work]
    const failed = await new Promise<string | null>((done) => {
      let timedOut = false, grace: ReturnType<typeof setTimeout> | undefined, tail = ""
      // an argument array, never a shell. HF_HUB_OFFLINE: the model is read from the cache, never fetched; the audio goes nowhere.
      // detached: the engine leads its own process group (Bun's execFile ignores the option, spawn honours it), so the timeout reaches faster-whisper too, not only uv
      const cp = spawn(e.uv, args, { detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HF_HUB_OFFLINE: "1" } })
      const keep = (d: Buffer) => { tail = (tail + d).slice(-4000) }
      cp.stdout.on("data", keep); cp.stderr.on("data", keep)
      const stopGroup = (signal: NodeJS.Signals) => { try { if (cp.pid) process.kill(-cp.pid, signal) } catch {} }
      // SIGTERM first: uv forwards it to its child, which a SIGKILL of uv alone would orphan holding the model's memory; SIGKILL to the group after a grace
      const timer = setTimeout(() => { timedOut = true; stopGroup("SIGTERM"); grace = setTimeout(() => stopGroup("SIGKILL"), 2000) }, e.timeoutMs)
      const end = (r: string | null) => { clearTimeout(timer); clearTimeout(grace); done(r) }
      cp.on("error", (err) => end(`the speech engine failed: ${err.message}`))
      cp.on("close", (code) => end(timedOut ? "timeout" : code === 0 ? null : `the speech engine failed: ${tail.trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`))
    })
    if (failed) return keepClip(failed === "timeout" ? 504 : 500, failed === "timeout" ? `the speech engine took over ${Math.round(e.timeoutMs / 1000)} s and was stopped` : failed, clip, o.keep)
    const out = join(work, "clip.txt")
    // the engine ran to the end and wrote nothing: a clip with no speech in it (a header with no audio, a tap of the key), which is
    // silence, not a failure; there is nothing worth keeping
    if (!existsSync(out)) return { ok: true, text: "" }
    return { ok: true, text: readFileSync(out, "utf8").trim() }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * The opt-in cloud engine: the clip goes to ElevenLabs Scribe and its text comes back. A missing key, a refusal or an unreachable
 * Scribe keeps the clip and says why; it never falls back to the local engine.
 */
async function transcribeScribe(clip: Uint8Array, o: { lang: Lang; type?: string; keep?: (clip: Uint8Array) => string }): Promise<Result> {
  const c = scribeConfig()
  const client = scribeClient()
  if (!client) return keepClip(503, SCRIBE_NO_CLIENT, clip, o.keep)
  const { key } = client.findApiKey(c.files)
  if (!key) return keepClip(503, SCRIBE_NO_KEY, clip, o.keep)
  const type = o.type || "audio/webm"
  try {
    const data = await client.scribeRequest({ key, audio: new Blob([clip], { type }), name: `clip.${extOf(type)}`, language: o.lang, diarize: false, url: c.url, timeoutMs: engine().timeoutMs })
    const text = data.text ?? (data.words ?? []).filter((w) => w.type !== "audio_event").map((w) => w.text).join("")
    return { ok: true, text: text.trim() }
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || /timed out/i.test(why))
    return keepClip(timedOut ? 504 : 502, `ElevenLabs Scribe failed: ${why.replaceAll(key, "[REDACTED]").slice(0, 400)}`, clip, o.keep)
  }
}

function keepClip(status: number, error: string, clip: Uint8Array, keep?: (clip: Uint8Array) => string): Result {
  let kept: string | undefined
  try { kept = keep?.(clip) } catch {}
  return { ok: false, status, error, ...(kept ? { kept } : {}) }
}

/** GET /live/transcribe: the probe. */
export function probeResponse(url: URL): Response {
  const m = url.searchParams.get("model") || DEFAULT_MODEL, eng = url.searchParams.get("engine") ?? DEFAULT_ENGINE
  const refuse = (reason: string) => Response.json({ ok: false, reason, engine: DEFAULT_ENGINE, model: DEFAULT_MODEL, models: [], max: MAX_SECONDS, langs: LANGS }, { headers: nostore })
  if (!isModel(m)) return refuse(`unknown model "${m.slice(0, 40)}"`)
  if (!isEngine(eng)) return refuse(`unknown engine "${eng.slice(0, 40)}"`)
  return Response.json(probe(m, eng), { headers: nostore })
}

/** POST /live/transcribe: the body is the clip. */
export async function transcribeResponse(req: Request, boardFile: string): Promise<Response> {
  const url = new URL(req.url), lang = url.searchParams.get("lang"), model = url.searchParams.get("model") || DEFAULT_MODEL
  const eng = url.searchParams.get("engine") ?? DEFAULT_ENGINE
  const bad = (error: string, status = 400) => Response.json({ ok: false, error }, { status, headers: nostore })
  // read the body before any answer: a refusal sent mid-upload leaves the sender waiting on a body nobody reads
  const clip = new Uint8Array(await req.arrayBuffer())
  if (!isLang(lang)) return bad("lang must be fr or en")
  if (!isModel(model)) return bad("unknown model")
  if (!isEngine(eng)) return bad("engine must be local or scribe")
  if (!clip.length) return bad("empty clip")
  if (clip.length > CLIP_MAX) return bad("clip over 2 MB", 413)
  const dir = dirname(boardFile), stem = basename(boardFile).replace(/\.html$/, "")
  const type = req.headers.get("content-type") || ""
  const r = await transcribe(clip, {
    lang, model, type, engine: eng,
    keep: (bytes) => {
      const name = attachName(dir, stem, `dictation.${extOf(type)}`, type)
      attachDir(dir)
      writeFileSync(join(dir, "attachments", name), bytes)
      return `attachments/${name}`
    },
  })
  if (r.ok) return Response.json({ ok: true, text: r.text }, { headers: nostore })
  return Response.json({ ok: false, error: r.error, ...(r.kept ? { kept: r.kept } : {}) }, { status: r.status, headers: nostore })
}
