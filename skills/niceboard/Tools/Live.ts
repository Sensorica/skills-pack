#!/usr/bin/env bun
// Live mode for niceboards: serve a folder of compiled boards on loopback so the user can answer on
// the board and press Send, and the session watching it hears them without a paste.
//
//   bun Live.ts serve [dir] [--port=4390]   serve every board in dir (default .local/brainstorms, else .)
//   bun Live.ts tail [dir] [--board <b>.html] [--as "<label>"] [--id <id>]
//                                           one line per event, for a Monitor; resumes where it stopped.
//                                           --board (repeatable, or a comma list) binds the tail to those boards: it hears
//                                           only their events and shows as listening on them only; without it, the folder.
//                                           Each tail keeps its own mark (its boards plus its label, or --id), so two
//                                           sessions never consume each other's events.
//                                           A tail hears only the events addressed to its --as label or --id, or to all (the page's
//                                           recipient choice, Workflows/Live.md § Several agents on one board); its header says to=.
//                                           --window=<1m|200k|n> is the session's context window, so the page shows its fill as a
//                                           percentage; without it, the tokens used.
//   bun Live.ts say <board> "<text>" [--as "<label>"] [--to "<label>"]
//                                           my reply, drawn on that board's page (clears my status); --as signs it with my tail label,
//                                           --to names who it answers
//   bun Live.ts status <board> "<doing>"    what I am working on, shown until my next say; no text clears it
//   bun Live.ts taken <board> <id> "<done>" what I did with a pin (p...), a card (d<N>) or a PR board finding (f<N>) they sent; no text clears it
//   bun Live.ts state <board> [--at <iso>]  their notes, picks and pins as the server kept them, in the export format
//   bun Live.ts ask <board> --header "<chip>" --question "<q>" --option "<label> :: <description>" (2 to 4) [--multi] [--wait [--timeout <s>]] [--as "<label>"]
//                                           a question in their drawer, drawn as a card; their pick comes back on tail as ANSWER,
//                                           and --wait blocks until it does and prints it, the way AskUserQuestion would;
//                                           the answer goes to --as, else to this session's own tail on the board, else to all
//   bun Live.ts url [dir] [board]           the live address of the folder or of one board
//   bun Live.ts cards <url>...              read the hover cards of these forge links through gh into the cache, print them as JSON
//                                           (say and a chat message start it detached, so a drawer link gets its card)
//
// The compiled .html stays the offline artefact: everything live is injected as the page is served.
// Events, one per line on tail:
//   LIVE <time> watching <dir>
//   SEND <time> <board> <n> lines [to=<r>]  the user pressed Send; the answers follow on MORE lines; to=all, to=<label> or to="<label with spaces>"
//                                           closes any header line whose event names its recipient (SEND, CHAT, ANSWER)
//   CHAT <time> <board> <n> lines [skill=<Name>]  the user wrote in the Claude drawer; the message follows on MORE lines; skill=<Name> when a word of it is /<Name> of an installed skill
//   ANSWER <time> <board> <id> <n> lines     the user answered a question asked with `ask`; MORE picked: a | b, then MORE other: their own words
//   REACT <time> <board> <emoji> <label> on <msg time> "<excerpt>"   the user reacted to one of my drawer messages; no chat message is sent.
//                                           The set, its labels and what each one asks of the session: shared/reactions.json
//   UNREACT <time> <board> <emoji> <label> on <msg time> "<excerpt>" they took that reaction back
//   MORE <line>                             one line of the answers, printed in the same write
//   MORE ↪ <rest>                           the line above goes on: a line past MORE_WIDTH (300) UTF-16 units is broken
//                                           before a whitespace run, which opens the ↪ piece, and never inside a grapheme,
//                                           so joining each ↪ piece to the line above as is gives the line back; the watcher
//                                           cuts a line at 500 units and trims trailing whitespace, so nothing is lost.
//                                           <n> lines counts the message's lines. Accepted limit: a line they typed that
//                                           starts with "↪ " prints as `MORE ↪ ...` and reads as a continuation; the
//                                           drawer-words hook refuses it (fails closed), and the replies file has their text.
// A running tail beats every 2 s into .live/listeners/<pid>.json (label, short session id, cwd basename,
// the boards it is bound to, since, beat, how full its context window is, and the account's weekly and 5-hour limits);
// fill and limits are what the session's terminal status line last showed (statusline-command.sh keeps them per session in
// <runtime>/state/statusline/<session id>.json), the transcript's last usage being the fallback for the fill; the page
// shows who listens, that fill and those limits with their read time, says unknown for a limit with no reading, and a beat
// older than 8 s counts as gone.
// The page shows a send as received once a tail has drained it (.live/received/<board>.at), and keeps the whole
// conversation, their drawer messages, my replies and their reactions to them, in <board>.replies.jsonl, one history per board and per round:
// when the round named by the board's source changes (`round:`, else a PR board's `head:`), the old history moves to
// <board>.replies.<until>.jsonl beside it, kept and never shown, and <board>.replies.round records the round in force.
// Writes only inside dir: .live/, and beside each board (at the top of dir, or in its folder one level down, forge/pr<N>/):
// <board>.answers.md, <board>.answers-log.md, <board>.replies.jsonl, <board>.replies.round, <board>.replies.<until>.jsonl,
// <board>.status.json, <board>.taken.json, <board>.state.json, <board>.state-history.jsonl.
import { excerptOf, reactionOf, reactions } from "./shared/reactions.ts"
import { askDigest, drawerGate, drawerSecret, firstOfSig, msgDigest, reactTarget, reactTargets, readDrawerSecret, secretPath, SECRET_HEADER, secretOk, signAnswer, signReact, signReply, signSend, verifyAnswer, verifyReply } from "./shared/drawer-secret"
export { excerptOf }
import { appendFileSync, closeSync, fstatSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { userInfo } from "node:os"
import { getClaudeHome } from "./claudeHome.ts"
import { STICKY_KINDS } from "./Board.ts"
import { curriculumAnswerLines, curriculumDataOf } from "./BoardCurriculum.ts"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { ATTACH_DIR, ATTACH_HEADERS, ATTACH_MAX, MARKER, attachResponse, filesIn, isAttachment, sayImage, zoneLine, zonesIn } from "./attach.ts"
import { probeResponse, transcribeResponse } from "./transcribe.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./render/DiagramViewer.ts"
import { MD_CLIENT_JS } from "./render/MdClient.ts"
import { ask as askLaunch, done as doneLaunch, expire as expireLaunch, launchPath, peek as peekLaunch, publicRequest, publicState, take as takeLaunch, update as updateLaunch, type LaunchRequest, type LaunchState } from "./shared/launch-queue.ts"
import { CHROME, chromeFor, langOf } from "./shared/chrome.ts"
import { spawn } from "node:child_process"
import { forgeUrlsIn, gatherPreviews, previewRef, previewsOff, type GatherOptions, type Preview, type Ref } from "./shared/linkpreview.ts"
import { forbiddenPage, indexPage, notFoundPage, registerServer, servedElsewhere } from "./shared/livePages.ts"

const DEFAULT_PORT = 4390
const now = () => new Date().toLocaleTimeString("en-GB", { hour12: false })

export function boardDir(arg?: string): string {
  if (arg) return resolve(arg)
  const local = resolve(".local/brainstorms")
  return existsSync(local) ? local : resolve(".")
}
const liveDir = (dir: string) => join(dir, ".live")
const eventsFile = (dir: string) => join(liveDir(dir), "events.log")
const serverFile = (dir: string) => join(liveDir(dir), "server.json")
/** The header of /live/ping naming the real path of the folder the server serves, URI-encoded. */
export const LIVE_DIR_HEADER = "x-live-dir"
const listenersDir = (dir: string) => join(liveDir(dir), "listeners")

/** How often a tail beats, and how old a beat may get before its tail counts as gone (crashed, killed, expired). */
export const BEAT_MS = 2000
export const STALE_MS = 8000

/** How full the watching session's context window is: input tokens of its last turn, and the window when known. */
export type Context = { used: number; window?: number; pct?: number }
/** One limit the status line shows: the share used, and when it resets (ISO) when the harness said. */
export type Limit = { pct: number; resets?: string }
/** The account limits the session's status line last read, and when (demo#740); a limit the harness did not send is absent. */
export type Usage = { at: string; weekly?: Limit; fiveHour?: Limit }
/** What a tail says about itself, and all it says: nothing else about the session leaves the folder. */
export type Listener = { label: string; session: string; cwd: string; boards: string[]; since: string; beat: string; context?: Context; usage?: Usage }

/** The context fill of a session, from the usage of the last assistant turn in its transcript (only the file's tail is read). */
export function contextOf(transcript: string, window?: number): Context | undefined {
  let text: string
  try {
    const size = statSync(transcript).size, n = Math.min(size, 1 << 20), buf = Buffer.alloc(n)
    const fd = openSync(transcript, "r")
    try { readSync(fd, buf, 0, n, size - n) } finally { closeSync(fd) }
    text = buf.toString("utf8")
  } catch { return undefined }
  const lines = text.split("\n")
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"usage"')) continue
    try {
      const u = JSON.parse(lines[i]!)?.message?.usage
      if (!u) continue
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      return window ? { used, window, pct: Math.round((used / window) * 100) } : { used }
    } catch {}
  }
  return undefined
}

/** Where the status line keeps each session's figures: <runtime>/state/statusline, the runtime as hooks/lib/paths.ts getRuntimeDir resolves it. */
export function statuslineDir(): string {
  const root = process.env.AGENT_RUNTIME_ROOT
  return root ? join(resolve(root.replace(/^(?:\$HOME|\$\{HOME\}|~)(?=\/|$)/, userInfo().homedir)), "runtime", "state", "statusline") : join(getClaudeHome(), "..", "runtime", "state", "statusline")
}

const limitOf = (l: any): Limit | undefined => {
  const pct = l?.pct
  if (typeof pct !== "number" || !Number.isFinite(pct)) return undefined
  const r = l.resets_at ?? l.resets, d = typeof r === "number" ? new Date(r * 1000) : typeof r === "string" ? new Date(r) : undefined
  return { pct: Math.round(pct), ...(d && !isNaN(+d) ? { resets: d.toISOString() } : {}) }
}

/**
 * What the session's terminal status line last showed (statusline-command.sh writes it per session, from the harness's own payload):
 * the context fill and the account limits. Nothing is estimated here; a figure the harness did not send stays out.
 */
export function statuslineOf(sessionId: string, dir = statuslineDir()): { context?: Context; usage: Usage } | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return undefined
  let j: any
  try { j = JSON.parse(readFileSync(join(dir, `${sessionId}.json`), "utf8")) } catch { return undefined }
  const at = typeof j?.at === "string" && !isNaN(Date.parse(j.at)) ? new Date(j.at).toISOString() : undefined
  if (!at) return undefined
  const c = j.context ?? {}, num = (v: unknown) => typeof v === "number" && Number.isFinite(v)
  // the token count is shown only when the harness sent it; it is never worked back from the percent
  const context = num(c.pct) && num(c.window) && c.window > 0 && num(c.used) ? { used: c.used, window: c.window, pct: Math.round(c.pct) } : undefined
  const weekly = limitOf(j.seven_day), fiveHour = limitOf(j.five_hour)
  return { ...(context ? { context } : {}), usage: { at, ...(weekly ? { weekly } : {}), ...(fiveHour ? { fiveHour } : {}) } }
}

/** A session's transcript, found by its full id under Claude Code's projects folder. */
export function transcriptOf(sessionId: string, root = join(getClaudeHome(), "projects")): string | undefined {
  if (!sessionId) return undefined
  try { for (const d of readdirSync(root)) { const f = join(root, d, `${sessionId}.jsonl`); if (existsSync(f)) return f } } catch {}
  return undefined
}

/** --window=1m, 200k or a plain number. */
export const windowSize = (v?: string): number | undefined => {
  const m = v?.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)([km]?)$/)
  return m ? Math.round(Number(m[1]) * (m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1)) : undefined
}

/** A board name as events carry it: a bare file name ending in .html. */
export function boardName(b: string): string {
  const n = basename(b.trim())
  return n.endsWith(".html") ? n : `${n}.html`
}

/** The label a tail shows: --as when given, else the folder it was started from and the short session id. */
export function listenerLabel(as: string | undefined, cwd: string, session: string): string {
  const given = as?.replace(/\s+/g, " ").trim().slice(0, 80)
  return given || [basename(cwd), session].filter(Boolean).join(" · ") || "a session"
}

// ── Who an event is for (multi-agent Live, the user 2026-11-30 23:02) ──────────────────────────
//
// Several agents can follow one board (Claude in Claude Code, Hermes in their own harness), and the reader picks from the board who a
// send goes to: one listener, by its --as label, or all of them. The page posts `to` with every send; the event keeps it; a
// tail prints only the events addressed to its label (or its --id) or to all, and says which on the header line (`to=`).
// An event without `to` (an older page, Orient, a script) is for every tail.

/** A recipient as events carry it: a listener's label, or "all" for everyone ("*", "all", "tous", empty). Quotes and control characters dropped, spaces collapsed, 80 at most. */
export function recipient(v: unknown): string {
  const s = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f"]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) : ""
  return !s || s === "*" || /^(all|tous)$/i.test(s) ? "all" : s
}

/**
 * The recipients of one send as the event keeps them: "all", one label, or several labels (a Send whose pinned comments go to
 * different agents). Any "all" among them, or none at all, is "all"; labels are deduplicated, case aside, first spelling kept.
 */
export function recipients(v: unknown): string | string[] {
  const list = (Array.isArray(v) ? v : [v]).map(recipient)
  if (!list.length || list.includes("all")) return "all"
  const seen = new Set<string>(), out: string[] = []
  for (const r of list) if (!seen.has(r.toLowerCase())) { seen.add(r.toLowerCase()); out.push(r) }
  return out.length === 1 ? out[0]! : out
}

/** Whether an event is for every tail: it names no recipient, or names all. */
export const forEveryone = (to: unknown): boolean => to === undefined || to === null || to === "" || (!Array.isArray(to) && recipient(to) === "all")

/** Whether an event reaches a tail: one without `to`, or to all, reaches every tail; one to a label (or a list of labels) reaches the tails whose label or --id it names, case aside. */
export function addressedTo(to: unknown, w: { label?: string; id?: string }): boolean {
  if (Array.isArray(to)) return to.some((x) => addressedTo(x, w))
  if (to === undefined || to === null || to === "") return true
  const r = recipient(to)
  if (r === "all") return true
  const k = r.toLowerCase()
  return [w.label, w.id].some((x) => typeof x === "string" && x !== "" && recipient(x).toLowerCase() === k)
}

/** The header line's ` to=` field: nothing for an event that names no recipient, `to=all`, a bare label, a quoted one when it holds spaces or a comma, several joined by commas. */
export function toField(to: unknown): string {
  if (to === undefined || to === null || to === "") return ""
  const r = recipients(to)
  return ` to=${(Array.isArray(r) ? r : [r]).map((x) => (/^[^\s",]+$/.test(x) ? x : `"${x}"`)).join(",")}`
}

/** A label as a file name, for the per-recipient receipt. */
const labelSlug = (label: string) => recipient(label).toLowerCase().replace(/[^a-z0-9._-]+/g, "_").slice(0, 60)

/** One beat of this tail: the file is replaced whole, so a reader never sees half of it. */
export function beat(dir: string, me: Listener, id: string | number = process.pid) {
  mkdirSync(listenersDir(dir), { recursive: true })
  const f = join(listenersDir(dir), `${id}.json`), tmp = `${f}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...me, beat: new Date().toISOString() }))
  renameSync(tmp, f)
}

/** The tails listening on dir right now: each heartbeat fresher than STALE_MS, oldest first. Given a board, only the tails bound to it and the folder-wide ones. */
export function listeners(dir: string, now = Date.now(), board?: string): Listener[] {
  let files: string[]
  try { files = readdirSync(listenersDir(dir)).filter((f) => f.endsWith(".json")) } catch { return [] }
  const out: Listener[] = []
  for (const f of files) {
    try {
      const l = JSON.parse(readFileSync(join(listenersDir(dir), f), "utf8"))
      const t = Date.parse(l?.beat)
      if (typeof l?.label !== "string" || !(now - t < STALE_MS)) continue
      const boards: string[] = Array.isArray(l.boards) ? l.boards.map(String) : []
      if (board && boards.length && !boards.includes(board)) continue
      const c = l.context, context = c && Number.isFinite(c.used) ? { used: Number(c.used), ...(Number.isFinite(c.window) ? { window: Number(c.window), pct: Number(c.pct) } : {}) } : undefined
      const u = l.usage, usage = u && typeof u.at === "string" ? { at: u.at, ...(limitOf(u.weekly) ? { weekly: limitOf(u.weekly) } : {}), ...(limitOf(u.fiveHour) ? { fiveHour: limitOf(u.fiveHour) } : {}) } : undefined
      out.push({ label: l.label, session: String(l.session ?? ""), cwd: String(l.cwd ?? ""), boards, since: String(l.since ?? ""), beat: l.beat, ...(context ? { context } : {}), ...(usage ? { usage } : {}) })
    } catch {}
  }
  return out.sort((a, b) => a.since.localeCompare(b.since))
}

/** Heartbeats no tail will ever refresh again, removed when a new tail starts. */
function prune(dir: string) {
  let files: string[]
  try { files = readdirSync(listenersDir(dir)) } catch { return }
  for (const f of files) {
    const p = join(listenersDir(dir), f)
    try { if (Date.now() - statSync(p).mtimeMs > STALE_MS) rmSync(p, { force: true }) } catch {}
  }
}

/** The indicator's words, shared by the injected page and the tests: the pill's short form, the full sentence, one line per listener. */
export const WHO_JS = `function who(list){function hm(s,sec){var d=new Date(s);if(isNaN(d))return"?";var p=function(n){return("0"+n).slice(-2)};return p(d.getHours())+":"+p(d.getMinutes())+(sec?":"+p(d.getSeconds()):"")}
function k(n){return n>=1e6?(Math.round(n/1e5)/10)+"M":Math.round(n/1e3)+"k"}
function day(s){var d=new Date(s);return isNaN(d)?"?":["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getDay()]+" "+hm(s)}
function lim(l){var u=l.usage;if(!u)return"weekly limit unknown (no status line reading for this session)";var w=u.weekly,f=u.fiveHour;return(w?"week "+w.pct+"%"+(w.resets?" (resets "+day(w.resets)+")":""):"weekly limit unknown (not sent by the harness)")+(f?", 5h "+f.pct+"%":"")+", read "+hm(u.at)+(w&&w.pct>=90?", close to the weekly limit":"")}
function ctx(l){var c=l.context;if(!c)return"";return c.pct!=null?"context "+c.pct+"% ("+k(c.used)+" of "+k(c.window)+")"+(c.pct>=80?", time to /compact in the terminal":""):"context "+k(c.used)+" used"}
if(!list||!list.length)return{on:false,short:"nobody listening",text:"nobody listening: a send waits until a session tails this folder",lines:["A send is kept and delivered by the next tail on this folder, from its mark."]};
return{on:true,short:"listening: "+list[0].label+(list[0].context&&list[0].context.pct!=null?" · "+list[0].context.pct+"%":"")+(list.length>1?" +"+(list.length-1):""),text:"listening: "+list.map(function(l){return l.label+" (since "+hm(l.since)+")"}).join(", "),
lines:list.map(function(l){return l.label+": session "+(l.session||"?")+", started in "+(l.cwd||"?")+", since "+hm(l.since)+", last beat "+hm(l.beat,1)+(l.context?", "+ctx(l):"")+", "+lim(l)})}}`
const stem = (f: string) => basename(f).replace(/\.(plain\.)?html$|\.md$/, "")
/** say, status and taken name one board by its page. A folder, or a --board flag, used to write `<folder>.replies.jsonl` beside it, a file no page reads, so the reply never showed. */
export function boardArgError(board: string, words: string[]): string | null {
  if (!/\.(html|md)$/.test(board) || words.some((w) => w.startsWith("--board"))) return `"${board}" is not a board page: pass the page itself, e.g. .local/forge/pr382/pr382.html`
  return null
}

/**
 * A board's file from its name: a bare name ending in .html, in dir or one folder down (a PR board in
 * `forge/pr<N>/`, a queue board in `forge/queues/`). The name is the board's identity everywhere (events,
 * listeners, receipts), so a name found in two folders is refused rather than guessed.
 */
export function boardFile(dir: string, f: string | null): string | null {
  if (!f || f !== basename(f) || !f.endsWith(".html") || f.endsWith(".plain.html")) return null
  // a page that is a file, resolved inside dir: a symlinked folder or page that leads out is never a board
  const page = (p: string) => { try { return statSync(p).isFile() && realInside(dir, p) } catch { return false } }
  let subs: string[] = []
  try { subs = readdirSync(dir).filter((d) => boardFolder(dir, d)) } catch {}
  const found = [join(dir, f), ...subs.map((d) => join(dir, d, f))].filter(page)
  return found.length === 1 ? found[0]! : null
}

/** A folder that holds boards: a plain name (`pr320`, `queues`). A dotted one is a board's own matter (`pr320.code`, `pr320.hl`, `x.files`), whose pages are never boards, and so is `attachments`: an HTML file dropped in the drawer is a file, never a board. */
const boardFolder = (dir: string, d: string) => { try { return !d.includes(".") && d !== ATTACH_DIR && statSync(join(dir, d)).isDirectory() } catch { return false } }

/** The folder a board's own files live in (answers, replies, status, taken, state): the board's folder, else dir. */
export function boardHome(dir: string, board: string): string {
  const f = boardFile(dir, `${stem(board)}.html`)
  return f ? dirname(f) : dir
}

/** A file that exists, resolved through its symlinks, still inside dir: a PR's worktree is untrusted, and a link in it could name any file on the machine. */
export function realInside(dir: string, p: string): boolean {
  try { const d = realpathSync(dir), r = realpathSync(p); return r === d || r.startsWith(d + sep) } catch { return false }
}

/** A path resolved through its symlinks as far as it exists: the missing tail is joined back on, so the secret's folder is known before it is created. */
function realLoose(p: string): string {
  let cur = resolve(p), tail = ""
  for (let i = 0; i < 64; i++) {
    try { return realpathSync(cur) + tail } catch {}
    const up = dirname(cur)
    if (up === cur) break
    tail = sep + basename(cur) + tail
    cur = up
  }
  return resolve(p)
}
/** The account's home from the passwd file: $HOME on a serve line moves homedir() and, under bun, userInfo() too. */
function accountHome(): string {
  try {
    const uid = String(process.getuid?.() ?? "")
    for (const l of readFileSync("/etc/passwd", "utf8").split("\n")) { const f = l.split(":"); if (f[2] === uid && f[5]) return f[5] }
  } catch {}
  return userInfo().homedir
}
/** Every secret file to protect: the one in force, and the default under the real home whatever the variables say (a serve line can set them). */
function secretFiles(): string[] {
  const dflt = join(accountHome(), ".local", "state", "niceboard", "drawer-secret")
  return [...new Set([secretPath(), dflt])]
}
/**
 * Whether a file is the drawer secret itself (a hardlink included: same device and inode, stat at request time), a file in its own `niceboard`
 * folder, or lies inside that folder by real path. A secret kept through the override variable in a shared folder (a test's `/tmp`) protects the file alone.
 */
export function inSecretDir(real: string, opened?: ReturnType<typeof statSync>): boolean {
  let st: ReturnType<typeof statSync> | null = opened ?? null
  if (!st) try { st = statSync(real) } catch {}
  for (const f of secretFiles()) {
    const dir = realLoose(dirname(f))
    if (real === join(dir, basename(f))) return true
    const own = basename(dir) === "niceboard"
    if (own && (real === dir || real.startsWith(dir + sep))) return true
    if (!st) continue
    // a hardlink keeps its own name in realpath: compare the inode with the secret's, and with every file in the secret's own folder
    const cands = own ? (() => { try { return readdirSync(dir).map((n) => join(dir, n)) } catch { return [] } })() : [join(dir, basename(f))]
    for (const c of cands) { try { const o = statSync(c); if (o.isFile() && o.ino === st.ino && o.dev === st.dev) return true } catch {} }
  }
  return false
}
/** Whether serving this folder would hand out the drawer secret: its real path is a secret's folder or one of the folders above it (demo#519). */
export function servesSecretFolder(dir: string): boolean {
  const d = realLoose(dir)
  return secretFiles().some((f) => { const s = realLoose(dirname(f)); return d === s || s.startsWith(d === sep ? d : d + sep) })
}

/** The folder a board's file sits in, as a chat signature names it: its real path. */
function homeOf(file: string): string {
  try { return realpathSync(dirname(file)) } catch { return resolve(dirname(file)) }
}

/** A request path resolved inside dir, or null when it would leave it. */
export function inside(dir: string, path: string): string | null {
  let rel: string
  try { rel = decodeURIComponent(path).replace(/^\/+/, "") } catch { return null }
  const p = resolve(dir, rel)
  return p === dir || p.startsWith(dir + sep) ? p : null
}

const decode = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim()

/** The decision cards of a compiled board: id, question (without its number), option values. */
export function cards(html: string): { id: string; q: string; o: string[]; decided?: true }[] {
  // a card's class can carry more than `dec` (`dec tick`); one with a `title` keeps its question in data-q, which is its key in the export
  // a decided card (`<details class="dec dec-done">`, Format.md § Decided cards) is still a card: its pins and any pick the browser kept follow it through a rebuild
  // the split keeps each card's tag, so a folded one (`details`) is marked decided: Send and the server copy of copy my answers leave it out, as the page does
  const parts = html.split(/<(div|details) class="dec(?: [^"]*)?" data-d="/)
  return parts.slice(1).flatMap((tag, i) => (i % 2 ? [] : [[tag, parts[i + 2]!] as const])).map(([tag, chunk]) => {
    const id = chunk.slice(0, chunk.indexOf('"'))
    const dq = chunk.match(/^[^>]*? data-q="([^"]*)"/)?.[1]
    const q = dq !== undefined ? decode(dq) : decode(chunk.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? "").replace(/^\d+\.\s*/, "")
    const o = [...chunk.matchAll(/<input type="radio" name="d[^"]*" value="([^"]*)"|<li [^>]*data-pick="([^"]*)"/g)].map((m) => decode((m[1] ?? m[2])!))
    return tag === "details" ? { id, q, o, decided: true as const } : { id, q, o }
  })
}

const js = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")

/**
 * The page as served: the board plus the live layer. Pages that are not boards pass through.
 * `base` is where the page finds the /live endpoints: "/live/" under `serve`, a per-folder prefix
 * when another server (the dashboard's boards host) serves the board.
 */
export function inject(html: string, file: string, version: string, base = "/live/", seed: Snapshot | null = null): string {
  const key = html.match(/window\.BRAINSTORM_KEY=("(?:[^"\\]|\\.)*")/)?.[1]
  if (!key) return html
  const f = basename(file)
  // the board's language, read from the page itself (body data-lang, else <html lang>): the drawer and Send speak it
  const lang = langOf(/<body[^>]*\sdata-lang="([^"]*)"/.exec(html)?.[1] ?? /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1])
  const t = chromeFor(lang)
  // every `live.*` word, for the page's script, in the page's language
  const words = Object.fromEntries(Object.entries({ ...CHROME.en, ...CHROME[lang] }).filter(([k]) => k.startsWith("live.")))
  // A board built with `drawer: off` (or --no-drawer) says so in window.BRAINSTORM_DRAWER: no tab, no drawer, no chat.
  const drawer = !/window\.BRAINSTORM_DRAWER=false/.test(html)
  // A page built before demo#561 carries its board-reply's hint as the chat field's placeholder; a page built since
  // keeps the hint in its reply box and asks for none, so the chat keeps its own.
  const hint = chatHint(html)
  // Before the runtime reads its state: mark what was sent as taken once a newer build has folded it, then move each stored pick, and each pin on a card, to the card that now carries
  // its question. A pin whose question is gone loses its key, so the runtime shows it as moved.
  const head = `<script>(function(){try{var LSEC=${js(drawerSecret())},LFETCH=window.fetch;window.fetch=function(u,o){try{if(o&&/^post$/i.test(o.method||"")&&new URL(typeof u==="string"?u:u.url||String(u),location.href).origin===location.origin){var h=new Headers(o.headers||{});h.set(${js(SECRET_HEADER)},LSEC);o=Object.assign({},o,{headers:h})}}catch(e){}return LFETCH.call(this,u,o)}}catch(e){}if(/[?&]ephemeral\\b/.test(location.search))return;try{var K=${key}+":v1",V=${js(version)},C=${js(cards(html))},LS=localStorage;
// The server file is the record, this browser a cache. The server's last copy, embedded at serve time, wins
// whenever it is newer than the browser's (or the browser holds nothing), before anything below reads storage.
var SV=${js(seed && seed.state && typeof seed.state === "object" ? { ...seed.state, savedAt: seed.state.savedAt ?? seed.at } : null)};
if(SV){var full=function(s){return!!(s&&((s.dec&&Object.keys(s.dec).some(function(k){var d=s.dec[k];return d&&(d.pick||d.note||d.edits)}))||(s.pins&&s.pins.length)||(s.orphans&&s.orphans.length)||(s.cur&&Object.keys(s.cur).some(function(k){var c=s.cur[k];return c&&(c.v||String(c.n||"").trim())}))||(s.comment&&String(s.comment).trim())||(s.reply&&Object.keys(s.reply).some(function(k){return String(s.reply[k]).trim()}))||(s.added&&Object.keys(s.added).some(function(k){return s.added[k]&&s.added[k].length}))||["pri","status","pick"].some(function(k){return s[k]&&typeof s[k]==="object"&&Object.keys(s[k]).length})||Object.keys(s.threads||{}).some(function(k){var t=s.threads[k];return t&&t.entries&&t.entries.length})||(s.other&&String(s.other).trim())||(s.draft&&s.draft.text)))},bc=null;try{bc=JSON.parse(LS.getItem(K)||"null")}catch(e){}
if(full(SV)&&(!full(bc)||(bc.savedAt||"")<SV.savedAt))LS.setItem(K,JSON.stringify(SV))}
var raw=LS.getItem(K),sent=JSON.parse(LS.getItem(K+":sent")||"null");
var was=JSON.parse(LS.getItem(K+":cards")||"null"),st=raw?JSON.parse(raw):null;
// A send that a newer build has folded: what it carried is marked taken. Nothing they wrote is ever removed here.
if(sent&&V!==sent.v){if(st&&sent.items){st.taken=st.taken||{};sent.items.forEach(function(i){st.taken[i.key]=i.text})}LS.removeItem(K+":sent")}
if(st&&was){
// old card -> new card by question, in page order, so two cards asking the same question each keep their own writing
var byQ={},to={},opt={};for(var o in was)(byQ[was[o]]=byQ[was[o]]||[]).push(o);C.forEach(function(c){opt[c.id]=c.o;var l=byQ[c.q],m=l&&l.shift();if(m)to[m]=c.id});
// An answer a send already carried and that is unchanged since (the runtime's "c:" receipt, folded above or taken on
// receipt) is settled: when its card or its option is gone it is dropped, never handed back as a moved comment.
var fl=function(x){return String(x||"").replace(/\\u200B/g,"").replace(/\\s+/g," ").trim()},tk=st.taken||{},got=function(q,v){return q!=null&&tk["c:"+fl(q)]===JSON.stringify(v.edits?[v.pick||"",fl(v.note),v.edits]:[v.pick||"",fl(v.note)])};
if(st.dec){var dec={},orph=st.orphans||[];for(var id in st.dec){var v=st.dec[id],n=to[id];if(n){if(v&&v.pick&&opt[n].indexOf(v.pick)<0){if(!got(was[id],v))orph.push({q:was[id],pick:v.pick,why:"option"});delete v.pick}dec[n]=v}
// a card whose question was reworded or removed keeps what they wrote, listed by the runtime as a comment whose place changed
else if(v&&(v.pick||v.note||v.edits)&&!got(was[id],v))orph.push({q:was[id]||"card "+id,pick:v.pick,note:v.note,edits:v.edits,why:"question"})}
st.orphans=orph;st.dec=dec}
(st.pins||[]).forEach(function(p){var a=p.a,k=a&&a.key&&a.key.slice(0,2)==="d:"&&a.key.slice(2);if(!k||!was[k])return;var n=to[k];if(n)a.key="d:"+n;else{delete a.key;a.i=-1}})}
// a state this load moved to new cards is newer than any copy an older tab still holds: stamp it, so that tab stops saving
if(st){var nj=JSON.stringify(st);if(nj!==raw){st.savedAt=new Date().toISOString();nj=JSON.stringify(st)}LS.setItem(K,nj)}
var map={};C.forEach(function(c){map[c.id]=c.q});LS.setItem(K+":cards",JSON.stringify(map))}catch(e){}})()</script>`
  // the drawer sits above every page layer (pm#87): a full-page map is 300, its spec panel 310, the zoom viewer 300;
  // the tab 401, toasts 402, ready bar 406, drawer 410, the skills list 420. Esc closes the drawer before them all,
  // except the zoom viewer opened from an attachment in the drawer: it sits at 415, above the drawer, and Esc closes it first.
  const css = `<style>#liveSend{border-color:var(--accent,#c9a227)}#liveTab kbd{margin-left:.15rem;padding:0 .3rem;border:1px solid var(--line,#555);border-radius:3px;font:600 .68rem/1.4 system-ui,sans-serif;color:var(--dim,#999)}#liveSend kbd{margin-left:.45rem;padding:0 .3rem;border:1px solid var(--line,#555);border-radius:3px;font:600 .68rem/1.4 system-ui,sans-serif;color:var(--dim,#999)}#liveSend .dot{display:inline-block;width:.5rem;height:.5rem;margin-left:.45rem;vertical-align:middle;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveSend.on .dot{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveSend[data-state=busy],#liveSend[data-state=sent]{border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}#liveSend[data-state=ok]{border-color:var(--ok,#3fb950);color:var(--ok,#3fb950)}#liveSend[data-state=err]{border-color:#e5534b;color:#e5534b}#liveSend.flash{animation:liveFlash .6s}@keyframes liveFlash{0%{transform:scale(1)}40%{transform:scale(1.08)}100%{transform:scale(1)}}
body{padding-bottom:3.5rem}#liveWho{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:.35rem;font-family:system-ui,sans-serif;font-size:.8rem}#liveWho .pill{display:flex;align-items:center;gap:.4rem;max-width:100%;padding:.25rem .65rem;border-radius:999px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer;font:inherit}#liveWho .pill .s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#liveWho i{flex:none;width:.55rem;height:.55rem;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveWho.on i{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveWho.busy i{background:var(--accent,#c9a227);border-color:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}#liveWho .det{position:absolute;top:calc(100% - .2rem);left:.9rem;right:.9rem;z-index:3;width:auto;max-width:none;box-sizing:border-box;padding:.5rem .7rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.35);line-height:1.4}#liveWho .det .go{cursor:pointer;padding:.3rem .8rem;border-radius:6px;border:1px solid var(--accent,#c9a227);background:var(--bg,#111);color:var(--ink,#eee);font:600 .8rem/1.2 system-ui,sans-serif}#liveWho .det .go:hover,#liveWho .det .go:focus-visible{outline:2px solid var(--accent,#c9a227)}#liveWho .det .go[disabled]{opacity:.7;cursor:progress;outline:none}#liveWho .det p{margin:.15rem 0;overflow-wrap:anywhere}#liveWho .det[hidden]{display:none}
#liveTab{position:fixed;right:16px;bottom:16px;z-index:401;display:flex;align-items:center;gap:.4rem;padding:.35rem .8rem;border-radius:999px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--accent,#c9a227);box-shadow:0 4px 14px rgba(0,0,0,.35);font:600 .85rem system-ui,sans-serif;cursor:pointer}#liveTab i{flex:none;width:.55rem;height:.55rem;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveTab.on i{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveTab.busy i{background:var(--accent,#c9a227);border-color:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}#liveTab .n{min-width:1.1rem;padding:0 .3rem;border-radius:999px;background:var(--accent,#c9a227);color:#111;font-size:.72rem;text-align:center}#liveTab .n[hidden]{display:none}
#liveSay{position:fixed;top:0;right:0;z-index:410;width:min(26rem,100vw);height:100vh;display:flex;flex-direction:column;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border-left:3px solid var(--accent,#c9a227);box-shadow:-8px 0 24px rgba(0,0,0,.45);transform:translateX(100%);transition:transform var(--m-slow,.22s) var(--m-ease,ease),visibility 0s linear var(--m-slow,.22s);font-family:system-ui,sans-serif;visibility:hidden}#liveSay.open{transform:none;visibility:visible;transition:transform var(--m-slow,.22s) var(--m-ease,ease),visibility 0s}@media (prefers-reduced-motion:reduce){#liveSay,#liveSay.open{transition:none}}#liveSay header{position:relative;display:flex;align-items:baseline;gap:.5rem;padding:.7rem .9rem;border-bottom:1px solid var(--line,#444)}#liveSay header b{color:var(--accent,#c9a227);font-size:1rem}#liveSay header .hint{flex:1;color:var(--dim,#999);font-size:.75rem}#liveSay .x{cursor:pointer;color:var(--dim,#999);background:none;border:0;font-size:1.2rem;margin-left:auto}#liveMsgs{flex:1;overflow:auto;padding:.6rem .9rem;display:flex;flex-direction:column;gap:.5rem}#liveMsgs .m{max-width:88%;padding:.45rem .65rem;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.92rem;line-height:1.4}#liveMsgs .m code{font:.85em ui-monospace,monospace;padding:0 .2rem;border-radius:3px;background:rgba(127,127,127,.18)}#liveMsgs .m a{color:color-mix(in srgb,var(--accent,#c9a227) 45%,var(--ink,#eee));text-decoration:underline;text-underline-offset:2px}#liveMsgs .m .md{white-space:normal}#liveMsgs .m .md p{margin:.2rem 0}#liveMsgs .m .md p+p{margin-top:.8rem}
#liveMsgs .m blockquote{margin:.25rem 0;padding:.1rem 0 .1rem .6rem;border-left:3px solid var(--line,#666);opacity:.92}
#liveMsgs .m ul,#liveMsgs .m ol{margin:.2rem 0;padding-left:1.3rem}
#liveMsgs .m pre{white-space:pre-wrap;margin:.25rem 0;padding:.4rem .5rem;border-radius:6px;background:rgba(127,127,127,.18);overflow-x:auto}
#liveMsgs .m li.task,#liveToasts .t li.task{list-style:none;margin-left:-1.1rem}#liveMsgs .m .tbl,#liveToasts .t .tbl{overflow-x:auto;max-width:100%;margin:.3rem 0}#liveMsgs .m table,#liveToasts .t table{border-collapse:collapse;width:max-content;min-width:100%;font-size:.82rem;line-height:1.35}#liveMsgs .m th,#liveMsgs .m td,#liveToasts .t th,#liveToasts .t td{border:1px solid var(--line,#444);padding:.2rem .45rem;text-align:left;vertical-align:top;overflow-wrap:normal;word-break:normal;max-width:24rem}#liveMsgs .m th,#liveToasts .t th{background:color-mix(in srgb,var(--ink,#eee) 10%,transparent);font-weight:600}#liveMsgs .m [align=right],#liveToasts .t [align=right]{text-align:right;white-space:nowrap}#liveMsgs .m [align=center],#liveToasts .t [align=center]{text-align:center}
#liveMsgs .m small{display:block;color:color-mix(in srgb,var(--dim,#999) 55%,var(--ink,#eee));font-size:.7rem;margin-bottom:.15rem}#liveMsgs .m-reply{float:right;margin:-.1rem 0 0 .5rem;padding:0 .4rem;border:1px solid var(--line,#444);border-radius:4px;background:none;color:inherit;font:inherit;cursor:pointer;user-select:none;opacity:0;transition:opacity var(--m-fast,.12s) var(--m-ease,ease)}#liveMsgs .m:hover .m-reply,#liveMsgs .m:focus-within .m-reply{opacity:1}#liveMsgs .m-reply:hover,#liveMsgs .m-reply:focus-visible{border-color:var(--accent,#c9a227);outline:none}@media (hover:none){#liveMsgs .m-reply{opacity:1}}#liveMsgs .m-rxq{float:right;display:inline-flex;gap:.15rem;margin:-.1rem 0 0 .35rem;opacity:0;transition:opacity var(--m-fast,.12s) var(--m-ease,ease)}#liveMsgs .m:hover .m-rxq,#liveMsgs .m:focus-within .m-rxq{opacity:1}@media (hover:none){#liveMsgs .m-rxq{opacity:1}}#liveMsgs .m-rx-btn{padding:0 .22rem;border:1px solid var(--line,#444);border-radius:4px;background:none;color:inherit;font:inherit;line-height:1.35;cursor:pointer;user-select:none}#liveMsgs .m-rx-btn[aria-pressed=true]{border-color:var(--accent,#c9a227);background:color-mix(in srgb,var(--accent,#c9a227) 22%,transparent)}#liveMsgs .m-rxs{display:flex;flex-wrap:wrap;gap:.25rem;margin-top:.35rem;white-space:normal}#liveMsgs .m-rx{padding:.05rem .45rem;border:1px solid var(--line,#444);border-radius:999px;background:var(--bg,#111);color:var(--ink,#eee);font:inherit;font-size:.85rem;line-height:1.4;cursor:pointer;user-select:none}#liveMsgs .m-rx.on{border-color:var(--accent,#c9a227);background:color-mix(in srgb,var(--accent,#c9a227) 22%,var(--bg,#111))}#liveMsgs .m-rx-btn:focus-visible,#liveMsgs .m-rx:focus-visible,#liveMsgs .m-reply:focus-visible{outline:2px solid var(--accent,#c9a227);outline-offset:1px}#liveMsgs .me{align-self:flex-start;background:rgba(127,127,127,.12);border-left:3px solid var(--accent,#c9a227)}#liveMsgs .you{align-self:flex-end;background:rgba(63,185,80,.12);border-right:3px solid var(--ok,#3fb950)}#liveMsgs .empty{color:var(--dim,#999);font-size:.85rem}#liveMsgs .ask{max-width:100%;align-self:stretch;white-space:normal;display:flex;flex-direction:column;gap:.4rem;padding:.6rem .7rem}#liveMsgs .ask .ask-h{align-self:flex-start;font:600 .7rem/1 system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--ink,#eee);border:1px solid var(--accent,#c9a227);border-radius:1rem;padding:.25rem .55rem}#liveMsgs .ask .ask-q{font-weight:600}#liveMsgs .ask .ask-o{display:flex;gap:.55rem;align-items:flex-start;padding:.45rem .55rem;border:1px solid var(--line,#444);border-radius:7px;cursor:pointer;background:var(--bg,#111);color:var(--ink,#eee)}#liveMsgs .ask .ask-o.on{border-color:var(--accent,#c9a227);box-shadow:inset 3px 0 0 var(--accent,#c9a227)}#liveMsgs .ask .ask-o:focus-within{outline:2px solid var(--accent,#c9a227);outline-offset:1px}#liveMsgs .ask .ask-o input{margin-top:.2rem;accent-color:var(--accent,#c9a227)}#liveMsgs .ask .ask-l{display:flex;flex-direction:column;gap:.1rem}#liveMsgs .ask .ask-l span{font-size:.82rem;color:color-mix(in srgb,var(--dim,#999) 55%,var(--ink,#eee))}#liveMsgs .ask .ask-other{resize:vertical;min-height:2.4rem;padding:.4rem .5rem;background:var(--bg,#111);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;font:inherit;font-size:.88rem}#liveMsgs .ask .ask-send{align-self:flex-end;cursor:pointer;padding:.35rem .9rem;border-radius:6px;border:1px solid var(--accent,#c9a227);background:var(--panel,#1b1b1b);color:var(--ink,#eee);font:600 .85rem/1.2 system-ui,sans-serif}#liveMsgs .ask .ask-send:hover,#liveMsgs .ask .ask-send:focus-visible{background:var(--bg,#111);outline:2px solid var(--accent,#c9a227)}#liveMsgs .ask.done .ask-o{cursor:default;opacity:.75}#liveMsgs .ask.done .ask-o.on{opacity:1}#liveMsgs .ask .ask-said{margin:0;padding:.35rem .5rem;border-left:3px solid var(--ok,#3fb950);white-space:pre-wrap}#liveMsgs .ask .ask-sent{margin:0;font-size:.75rem;color:color-mix(in srgb,var(--dim,#999) 55%,var(--ink,#eee))}#liveChat{display:flex;align-items:flex-end;gap:.5rem;padding:.6rem .9rem;border-top:1px solid var(--line,#444)}#liveChat textarea{flex:1;min-width:0;resize:vertical;field-sizing:content;box-sizing:border-box;min-height:calc(4lh + .8rem + 2px);max-height:min(40vh,10lh);overflow-y:auto;padding:.4rem .5rem;background:var(--bg,#111);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:4px;font:inherit;font-size:.9rem}#liveChat .mdlive{flex:1;min-width:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;resize:vertical;box-sizing:border-box;min-height:calc(4lh + .8rem + 2px);max-height:min(40vh,10lh);padding:.4rem .5rem;background:var(--bg,#111);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:4px;font:inherit;font-size:.9rem}#liveChat .mdlive.mdlive-locked{opacity:.6;cursor:progress}#liveChat .btn{align-self:flex-end;flex:none;min-height:2.75rem;padding:.45rem 1.1rem;border:1px solid var(--accent,#c9a227);border-radius:6px;background:var(--accent,#c9a227);color:var(--bg,#111);font:600 .9rem/1.2 system-ui,sans-serif;cursor:pointer}#liveChat .btn:hover{background:color-mix(in srgb,var(--accent,#c9a227) 85%,var(--ink,#eee))}#liveChat .btn:focus-visible{outline:2px solid var(--accent,#c9a227);outline-offset:2px}
.liveTo{display:inline-flex;align-items:center;gap:.35rem;font:600 .8rem/1.2 system-ui,sans-serif;color:var(--ink,#eee)}.liveTo[hidden]{display:none}.liveTo select{max-width:14rem;padding:.25rem .4rem;background:var(--bg,#111);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;font:inherit}.liveTo select:focus-visible{outline:2px solid var(--accent,#c9a227);outline-offset:1px}#liveToRow{display:flex;flex-direction:column;gap:.3rem;padding:.5rem .9rem 0;border-top:1px solid var(--line,#444)}#liveToRow .note{margin:0;font-size:.78rem;line-height:1.35;color:color-mix(in srgb,var(--accent,#c9a227) 45%,var(--ink,#eee))}#liveToRow .note[hidden],#liveToRow[hidden]{display:none}#liveToRow+#liveChat{border-top:0}
#liveChat{position:relative}#liveSkills{position:absolute;left:.9rem;right:.9rem;bottom:100%;margin:0 0 .25rem;padding:.2rem 0;list-style:none;max-height:14rem;overflow:auto;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;box-shadow:0 -6px 18px rgba(0,0,0,.35);font-size:.85rem}#liveSkills[hidden]{display:none}#liveSkills li{display:flex;gap:.6rem;align-items:baseline;padding:.25rem .6rem;cursor:pointer}#liveSkills li b{flex:none;color:var(--accent,#c9a227)}#liveSkills li span{color:var(--dim,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#liveSkills li.on{background:rgba(127,127,127,.2)}#liveMsgs{scrollbar-gutter:stable}#liveMsgs,#liveMsgs .ask .ask-other,#liveChat textarea,#liveSkills{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--ink,#eee) 32%,transparent) var(--line,#444)}#liveMsgs:hover,#liveMsgs .ask .ask-other:hover,#liveChat textarea:hover,#liveSkills:hover{scrollbar-color:var(--accent,#c9a227) var(--line,#444)}#liveMsgs::-webkit-scrollbar,#liveMsgs .ask .ask-other::-webkit-scrollbar,#liveChat textarea::-webkit-scrollbar,#liveSkills::-webkit-scrollbar{width:8px;height:8px}#liveMsgs::-webkit-scrollbar-track,#liveMsgs .ask .ask-other::-webkit-scrollbar-track,#liveChat textarea::-webkit-scrollbar-track,#liveSkills::-webkit-scrollbar-track{background:var(--line,#444);border-radius:4px}#liveMsgs::-webkit-scrollbar-thumb,#liveMsgs .ask .ask-other::-webkit-scrollbar-thumb,#liveChat textarea::-webkit-scrollbar-thumb,#liveSkills::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--ink,#eee) 32%,transparent);border-radius:4px}#liveMsgs::-webkit-scrollbar-thumb:hover,#liveMsgs .ask .ask-other::-webkit-scrollbar-thumb:hover,#liveChat textarea::-webkit-scrollbar-thumb:hover,#liveSkills::-webkit-scrollbar-thumb:hover{background:var(--accent,#c9a227)}
#liveBusy{margin:0;padding:.35rem .9rem;color:color-mix(in srgb,var(--accent,#c9a227) 45%,var(--ink,#eee));font-size:.82rem;font-style:italic}#liveBusy[hidden]{display:none}#liveBusy::before{content:"";display:inline-block;width:.5rem;height:.5rem;margin-right:.45rem;border-radius:50%;background:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}@keyframes livePulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1.1)}}
#liveReady{position:fixed;left:50%;transform:translateX(-50%);bottom:1rem;z-index:406;display:flex;align-items:center;gap:.6rem;padding:.35rem .5rem .35rem .9rem;border-radius:2rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);box-shadow:0 4px 16px rgba(0,0,0,.35);font:500 .85rem/1.2 system-ui,sans-serif}#liveReady[hidden]{display:none}
body:has(.eph-badge) #liveReady{bottom:3.4rem}#liveToasts{position:fixed;right:16px;bottom:3.6rem;z-index:402;display:flex;flex-direction:column;align-items:flex-end;gap:.4rem;max-width:min(24rem,calc(100vw - 32px))}#liveToasts .t{padding:.5rem .75rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-left:3px solid var(--accent,#c9a227);border-radius:4px;box-shadow:0 6px 18px rgba(0,0,0,.45);font:.88rem/1.4 system-ui,sans-serif;cursor:pointer;white-space:pre-wrap;overflow-wrap:anywhere}#liveToasts .t b{color:var(--accent,#c9a227);margin-right:.35rem}#liveToasts .t .md{white-space:normal}#liveToasts .t .md p{margin:.15rem 0}#liveToasts .t .md ul,#liveToasts .t .md ol{margin:.2rem 0;padding-left:1.3rem}#liveToasts .t .md code{font:.85em ui-monospace,monospace;padding:0 .2rem;border-radius:3px;background:rgba(127,127,127,.18)}@keyframes liveflash{0%,100%{outline-color:transparent}25%,75%{outline-color:var(--accent,#c9a227)}}.liveflash{outline:3px solid transparent;outline-offset:3px;animation:liveflash 1.6s ease-in-out 1}</style>`
  // After the runtime: Send with its receipt, the reload that waits for them, and the Claude drawer.
  const drawerHtml = !drawer ? "" : `<div id="liveSay" role="complementary" aria-label="${escAttr(t("live.drawer"))}"><header><b>Claude</b><button class="s" id="liveFindBtn" type="button" title="${escAttr(t("live.findTitle"))}" aria-label="${escAttr(t("live.find"))}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 10l4.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button><button id="liveReadAll" type="button" aria-label="Mark all messages read" hidden>Mark all read</button><button class="x" type="button" title="${escAttr(t("live.close"))}">×</button><div id="liveFind" role="search" hidden><input id="liveFindQ" type="search" autocomplete="off" spellcheck="false" placeholder="${escAttr(t("live.findPh"))}" aria-label="${escAttr(t("live.findPh"))}"><span id="liveFindN" aria-live="polite"></span><button type="button" id="liveFindPrev" title="${escAttr(t("live.prevTitle"))}" aria-label="${escAttr(t("live.prev"))}">↑</button><button type="button" id="liveFindNext" title="${escAttr(t("live.nextTitle"))}" aria-label="${escAttr(t("live.next"))}">↓</button><button type="button" id="liveFindX" title="${escAttr(t("live.findX"))}" aria-label="${escAttr(t("live.findXAria"))}">×</button></div></header><div id="liveMsgs" aria-live="polite"></div><button id="liveJump" type="button" hidden></button><p id="liveBusy" hidden></p><form id="liveChat"><textarea data-md rows="4" placeholder="${escAttr((hint || t("live.chatDefault")) + t("live.chatKeys"))}"></textarea><button class="btn" type="submit">${t("live.chatSend")}</button></form></div><button id="liveTab" type="button" aria-expanded="false" title="${escAttr(t("live.tabTitle"))}"><i aria-hidden="true"></i>Claude<kbd>Ctrl+K</kbd><span class="n" hidden></span></button>`
  // files in the drawer: the chips, the thumbnails, and the zoom viewer they open in, carried here when the page has none
  const files = !drawer ? "" : `<style>${ATTACH_CSS}${SEARCH_CSS}${SEEN_CSS}${/id="dv"/.test(html) ? "" : VIEWER_CSS}</style>${/id="dv"/.test(html) ? "" : viewerHtml()}${/id="dv"/.test(html) ? "" : `<script>\n${VIEWER_SCRIPT}\n</script>`}<script>\n${ATTACHMENTS_JS}\n</script>${/id="mdclient"/.test(html) ? "" : `<script id="mdclient">\n${MD_CLIENT_JS}\n</script>`}<script id="chatsearch">\n${SEARCH_JS}\n</script><script id="seen">\n${SEEN_JS}\n</script><script>\n${CHATREF_JS}\n</script><script>(function(F){\n${DRAFTS_JS}\n${ZONE_JS}\n${ATTACH_JS}\n})(${js(f)})</script><script>window.NB&&window.NB.chatref&&window.NB.chatref.install(document)</script>`
  // dictation (demo#716): the microphone module and the board it talks to; the drawer mounts it on the chat, shared/threads.js on each reply box
  const dictate = `<script>\n${DICTATE_JS}\n</script><script>window.NB.dictate.config({file:${js(f)},key:${key}+":v1",ephemeral:/[?&]ephemeral\\b/.test(location.search)})</script>`
  const body = `${drawerHtml}${files}${dictate}<div id="liveToasts" aria-live="polite"></div><script>(function(){var D=${drawer},F=${js(f)},LW=${js(words)},K=${key}+":v1",V=${js(version)},E=/[?&]ephemeral\\b/.test(location.search),LS=(function(){try{return window.localStorage}catch(e){return null}})(),SS;try{SS=window.sessionStorage}catch(e){}
// Every served board says so under ?ephemeral, whatever its template (demo#811): BoardRuntime.js does it for the boards that load it, this does it for the rest. A board that already carries the badge is left alone, so no page shows two.
if(E&&!document.querySelector(".eph-badge")){try{var EW="ephemeral view: nothing you write here is kept, a reload loses it",es=document.createElement("style");es.textContent="html.ephemeral::after{content:'';position:fixed;inset:0;border:4px solid #c93c37;pointer-events:none;z-index:399}.eph-badge{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:400;padding:.3rem .8rem;border-radius:999px;background:#c93c37;color:#fff;font:700 .8rem/1.2 system-ui,sans-serif;letter-spacing:.04em;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:none}";document.head.appendChild(es);document.documentElement.classList.add("ephemeral");var eb=document.createElement("div");eb.className="eph-badge";eb.setAttribute("role","status");eb.textContent="EPHEMERAL \u00b7 nothing kept";eb.title=EW;document.body.appendChild(eb);if(!/^(\\(\\d+\\) )?\\[ephemeral\\]/.test(document.title))document.title="[ephemeral] "+document.title}catch(e){}}
${DRAFTS_JS}
// every box the drawer draws keeps its draft through the one helper, under K: the chat and each ask card
var DR=window.NB.drafts(K,{ephemeral:E});
var bar=document.querySelector(".bar"),copy=document.getElementById("copyAll"),saved=document.getElementById("saved");
// the shortcut is named the way the reader's keyboard says it: Cmd on macOS, Ctrl elsewhere (both work everywhere)
function T(k,v){var s=LW[k]===undefined?k:LW[k];return s.replace(/\\{(\\w+)\\}/g,function(m,n){return v&&n in v?String(v[n]):m})}
var nav=window.navigator||{},mac=/Mac|iPhone|iPad|iPod/.test((nav.userAgentData&&nav.userAgentData.platform)||nav.platform||nav.userAgent||""),keys=mac?"Cmd+Shift+Enter":"Ctrl+Shift+Enter";
var b=document.createElement("button");b.className="btn";b.id="liveSend";b.innerHTML='<span class="l">'+T("live.send")+'</span><kbd>'+keys+'</kbd><i class="dot" aria-hidden="true"></i>';var tip=T("live.sendTip",{keys:keys});b.title=tip;var lbl=b.firstChild;
if(copy)copy.parentNode.insertBefore(b,copy.nextSibling);else if(bar)bar.appendChild(b);
// Who a send goes to: one listener by its tail label, or all.
// One choice for every send surface of the page (Send and what it carries, the drawer's chat, the hand-over of moved comments), the last one kept in localStorage
// under this board's own key (K), so a pick made on one board never carries over to a board on the same origin where that agent does not listen.
var FRT=/^fr/i.test(${js(/<html[^>]*\blang="([^"]*)"/i.exec(html)?.[1] ?? "")}||(document.body&&document.body.getAttribute("data-lang"))||document.documentElement.lang||""),TOK=K+":to",TO="all",heard=[],toSels=[],toNotes=[];try{TO=(LS&&LS.getItem(TOK))||"all"}catch(e){}
function toName(v){return Array.isArray(v)?v.map(toName).join(", "):v==="all"?(FRT?"Tous":"All"):v}
// every label a tail has shown on this page, kept per viewer: a comment on a step held by an agent that is not listening right now still defaults to it
var KNK="niceboard:live:seen",known=[];try{known=JSON.parse((LS&&LS.getItem(KNK))||"[]");if(!Array.isArray(known))known=[]}catch(e){known=[]}
function firstWord(l){return String(l).toLowerCase().split(/[\\s(]+/)[0]}
function ownerTo(o){if(!o)return null;var k=String(o).trim().toLowerCase();if(!k)return null;if(k==="me")k="demo";var pool=heard.concat(known.filter(function(x){return heard.indexOf(x)<0})),i;for(i=0;i<pool.length;i++)if(pool[i].toLowerCase()===k)return pool[i];for(i=0;i<pool.length;i++)if(firstWord(pool[i])===firstWord(k))return pool[i];return null}
function fillTo(sel,want){var opts=[["all",toName("all")+(heard.length>1?" ("+heard.length+")":"")]].concat(heard.map(function(n){return[n,n]}));if(want!=="all"&&heard.indexOf(want)<0)opts.push([want,want+(FRT?" (n'écoute pas)":" (not listening)")]);var h=opts.map(function(o){return'<option value="'+esc(o[0]).replace(/"/g,"&quot;")+'"'+(o[0]===want?" selected":"")+'>'+esc(o[1])+'</option>'}).join("");if(sel.__h!==h){sel.__h=h;sel.innerHTML=h}sel.value=want;var lab=sel.closest&&sel.closest(".liveTo");if(lab)lab.hidden=solo(want)}
function solo(want){return heard.length<2&&(want||"all")==="all"}
window.NB=window.NB||{};window.NB.liveTo={current:function(){return TO},word:function(){return FRT?"À":"To"},forOwner:ownerTo,fill:fillTo};
function toQ(){return"&to="+encodeURIComponent(TO)}
function toSel(){var l=document.createElement("label");l.className="liveTo";l.title=FRT?"à qui partent vos envois : un agent qui écoute ce board, ou tous":"who your sends go to: one agent listening on this board, or all";l.innerHTML='<span>'+(FRT?"À":"To")+'</span><select aria-label="'+(FRT?"destinataire":"recipient")+'"></select>';var s=l.lastChild;s.onchange=function(){setTo(s.value)};toSels.push(s);return l}
function setTo(v){TO=v||"all";if(!E){try{LS.setItem(TOK,TO)}catch(e){}}drawTo()}
function away(){return TO!=="all"&&heard.indexOf(TO)<0}
function sendLabel(){return TO==="all"?(heard.length>1?(FRT?"Envoyer à tous":"Send to all"):T("live.send")):(FRT?"Envoyer à ":"Send to ")+TO}
// the chat box says who a message goes to, as « To » reads; a board that set its own hint (an old board-reply) keeps it
var chatTa=document.querySelector("#liveChat textarea"),chatOwn=!!chatTa&&chatTa.getAttribute("placeholder")===T("live.chatDefault")+T("live.chatKeys");
function chatFor(){if(!chatOwn)return;chatTa.setAttribute("placeholder",(TO!=="all"?T("live.chatFor",{to:toName(TO)}):heard.length>1?T("live.chatForAll"):T("live.chatDefault"))+T("live.chatKeys"))}
function drawTo(){var nk=heard.filter(function(n){return known.indexOf(n)<0});if(nk.length){known=known.concat(nk).slice(-20);if(!E){try{LS.setItem(KNK,JSON.stringify(known))}catch(e){}}}
toSels.forEach(function(x){fillTo(x,TO)});
if(barTo)barTo.hidden=solo(TO);var a=away(),tr=document.getElementById("liveToRow");if(tr)tr.hidden=solo(TO)&&!a;toNotes.forEach(function(n){n.hidden=!a;n.textContent=a?(FRT?TO+" n'écoute pas ce board : ce que vous lui envoyez est gardé, son prochain tail le reçoit.":TO+" is not listening on this board: what you send is kept, its next tail receives it."):""});
chatFor();var was=state0;state0=sendLabel();if(lbl.textContent===was)lbl.textContent=state0}
var barTo=b.parentNode?toSel():null;if(barTo){barTo.hidden=true;b.parentNode.insertBefore(barTo,b)}
if(D){var fm0=document.getElementById("liveChat");if(fm0){var toRow=document.createElement("div");toRow.id="liveToRow";toRow.appendChild(toSel());var tn0=document.createElement("p");tn0.className="note";tn0.hidden=true;tn0.setAttribute("role","status");toRow.appendChild(tn0);toNotes.push(tn0);fm0.parentNode.insertBefore(toRow,fm0)}}
// the pile of ticked cards (a card with tick: true), counted next to Send so what one Send will carry is seen at a glance
var tn=document.createElement("span");tn.className="tickn";tn.hidden=true;b.insertBefore(tn,b.querySelector("kbd"));
function ticks(){var n=document.querySelectorAll(".dec.tick.done").length;tn.hidden=!n;tn.textContent="\\u2713 "+n;tn.title=T("live.ticks",{n:n})}
if(window.MutationObserver)new window.MutationObserver(ticks).observe(document.body,{subtree:true,attributes:true,attributeFilter:["class"]});ticks();
// Who listens: a dot on Send and on the Claude tab, and in the drawer a line that opens on the detail (2026-10-12:
// one place for Claude, not a third corner). Copy my answers is the fallback for when nobody does.
var w=document.createElement("div");w.id="liveWho";w.innerHTML='<button class="pill" type="button" aria-expanded="false"><i aria-hidden="true"></i><span class="s" role="status">checking who listens</span></button><div class="det" hidden></div>';var hd=D?document.querySelector("#liveSay header"):null;if(hd)hd.insertBefore(w,hd.querySelector(".x"));
// A host page that can start a session (SoushUI marks its framed pages \`live-host-start\`) gets, with nobody listening,
// a button that asks it to, through one window event; Live itself starts nothing. Without such a page, a server that keeps a
// launch queue (/live/launch, demo#830) gets the same button: it leaves a request there for a host to take, and the pill says
// where that request stands. A server with no queue keeps the explanation alone.
var pill=w.firstChild,ws=pill.lastChild,det=w.lastChild,last=null,askedAt=0,LQ=null,lqBusy=false,lqErr="";
function HS(){return document.documentElement.classList.contains("live-host-start")}
function lqOk(j){return!!j&&!Array.isArray(j)&&["none","pending","taken","launched","refused","expired"].indexOf(j.state)>=0}
function lqPoll(){if(HS()||lqBusy)return;fetch("/live/launch?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(lqBusy)return;LQ=lqOk(j)?j:null;if(last)show(last)}).catch(function(){})}
function lqAsk(){var m=document.querySelector('meta[name="niceboard:source"]');lqBusy=true;lqErr="";LQ={state:"pending",request:{}};if(last)show(last);fetch("/live/launch?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(m&&m.content?{source:m.content}:{})}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(j){LQ=lqOk(j)?j:{state:"none"}}).catch(function(){LQ={state:"none"};lqErr="the request was not kept: the live server did not answer"}).then(function(){lqBusy=false;if(last)show(last)})}
pill.onclick=function(){if(last)show(last);det.hidden=!det.hidden;pill.setAttribute("aria-expanded",String(!det.hidden))};
det.onclick=function(e){var t=e.target&&e.target.closest&&e.target.closest("[data-live-start]");if(!t||t.disabled)return;if(!HS()){lqAsk();return}askedAt=Date.now();window.dispatchEvent(new window.CustomEvent("live:start-session"));if(last)show(last)};
${WHO_JS}
function esc(s){return String(s).replace(/[&<>]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;"}[c]})}
var on=null;function show(s){on=s.on;w.classList.toggle("on",!!s.on);b.classList.toggle("on",!!s.on);var tb=document.getElementById("liveTab");if(tb){tb.classList.toggle("on",!!s.on);tb.title=s.text}if(copy)copy.hidden=s.on===true&&!failed;var q=s.on===false&&!HS()?LQ:null,qs=q&&q.state,sh=qs==="pending"?"start asked, waiting for a host":qs==="taken"?"start taken, launching":s.short;if(ws.textContent!==sh)ws.textContent=sh;pill.title=[s.text].concat(s.lines).join("\\n");b.title=tip+"\\n"+s.text;last=s;if(s.on)askedAt=0;var asked=askedAt&&Date.now()-askedAt<60000;var can=s.on===false&&(HS()||!!q),dis=asked,lab=asked?"starting a session…":"Start a background session here",qd="";
if(q&&!HS()){dis=false;lab="Start a background session here";
if(qs==="pending"){dis=true;lab="start asked, waiting for a host…";qd="Start asked: waiting for a host to take it. It expires after 10 minutes."}
else if(qs==="taken"){dis=true;lab="starting a session…";qd="Taken by "+esc(q.by)+", starting the session…"}
else if(qs==="launched"){dis=Date.now()-Date.parse(q.at)<120000;lab=dis?"session starting…":"Start another session";qd="Started in terminal "+esc(q.terminal)+"."}
else if(qs==="refused"){lab="Try again";qd="The host refused: "+esc(q.why)}
else if(qs==="expired"){lab="Ask again";qd=esc(q.why)+"."}
if(lqErr)qd=esc(lqErr)}
var h="<p><b>"+esc(s.text)+"</b></p>"+s.lines.map(function(l){return"<p>"+esc(l)+"</p>"}).join("")+(qd?"<p>"+qd+"</p>":"")+(can?'<p><button type="button" class="go" data-live-start'+(dis?" disabled>":">")+lab+"</button></p>":"");if(det.__h!==h){det.__h=h;det.innerHTML=h}}
function listen(){fetch("/live/listeners?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){var ls=Array.isArray(j.listeners)?j.listeners:[];heard=[];ls.forEach(function(l){if(l&&typeof l.label==="string"&&heard.indexOf(l.label)<0)heard.push(l.label)});show(who(ls));drawTo();lqPoll()}).catch(function(){show({on:null,short:"live server not answering",text:"live server not answering",lines:["Is bun Live.ts serve still running for this folder?"]});on=null})}
listen();setInterval(listen,3000);document.addEventListener("visibilitychange",function(){if(!document.hidden)listen()});
function note(t){if(saved)saved.textContent=E?t+" (ephemeral view: nothing you write here is kept, a reload loses it)":t}
function hm(){var d=new Date();return("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)}
var toasts=document.getElementById("liveToasts");
// a reply of the session (rich) is drawn by mdm(), the renderer of the drawer's own messages, and cut before it is drawn; the page's own notes stay plain text
function toast(t,ms,rich,by){var d=document.createElement("div"),s=t.length>220?t.slice(0,220)+"…":t;d.className="t";d.title="click to dismiss";d.innerHTML="<b>"+esc(by||"Claude")+"</b>"+(rich?mdm(s,false):esc(s));d.onclick=function(){d.remove()};toasts.insertBefore(d,toasts.firstChild);setTimeout(function(){d.remove()},ms||(D?9000:30000))}
window.liveToast=toast;
// Send: one press is one send (held keys repeat), the button says sent, then received once a session has drained it.
var state0=T("live.send"),failed=false,inflight=false,pending=null,pendingItems=[],pendingTo="all",resetT=0;
function rcv(t){return"/live/received?f="+encodeURIComponent(F)+"&to="+encodeURIComponent(t||"all")}
// An export cut by recipient: the title line heads every part; a pinned comment tagged for an agent, with its continuation lines, goes to that
// agent's part under the pins heading; every other line goes to the page's pick. A part with nothing of the reader's in it is not sent.
function splitSend(t,to){var L=String(t).split("\\n"),head=L[0],g={},order=[],pinHead=null,cur=to;
function part(k){if(!g[k]){g[k]={to:k,lines:[],pinned:false};order.push(k)}return g[k]}
L.slice(1).forEach(function(l){if(/^#{2,3} /.test(l)){pinHead=/^### Comments I pinned/.test(l)?l:null;cur=to;if(!pinHead)part(to).lines.push(l);return}
if(pinHead){var m=/^- \\d+\\. \\[[^\\]]*? \\u00b7 to ([^\\]]+)\\]/.exec(l);if(/^- \\d+\\. \\[/.test(l))cur=m?m[1]:to;var q=part(cur);if(!q.pinned){q.pinned=true;if(!q.lines.length||q.lines[q.lines.length-1].trim())q.lines.push("");q.lines.push(pinHead)}q.lines.push(l);return}
part(to).lines.push(l)});
var out=order.map(function(k){return{to:k,text:[head].concat(g[k].lines).join("\\n")}}).filter(function(p){return p.text.split("\\n").slice(1).some(function(l){return l.trim()&&!/^#{2,3} /.test(l)&&!/^- (Left open|Already received)/.test(l)})});
return out.length?out:[{to:to,text:String(t)}]}
function state(t,c){lbl.textContent=t;if(c)b.setAttribute("data-state",c);else b.removeAttribute("data-state")}
function send(){if(inflight)return;if(window.NB&&window.NB.attachments&&window.NB.attachments.busy()){note(T("live.uploading"));return}var txt=window.brainstormAnswers?window.brainstormAnswers():"";var rest=txt.split("\\n").slice(1).filter(function(l){return l.trim()&&!/^- (Left open|Already received)/.test(l)});
if(!rest.length){note(T("live.nothing"));return}
inflight=true;b.disabled=true;b.classList.remove("flash");void b.offsetWidth;b.classList.add("flash");state(T("live.sending"),"busy");
// what the send holds is read before it leaves: the board may change while the request is in flight
var items0=window.brainstormItems?window.brainstormItems():[];
// the reply boxes as they left: kept as sent on the server, then marked sent on the board once it holds them (brainstormReplyTaken)
var replies0=window.brainstormReplies?window.brainstormReplies():null;
// who this Send is for: a pinned comment tagged for one agent ([p1 · to Hermes (Salt)], shared/pins.js) leaves in a send of its own to that agent;
// everything else (cards, replies, stickies, the closing box, untagged pins) goes where the page's pick goes. One press, one send per recipient.
var parts=splitSend(txt,TO),to0=parts.length===1?parts[0].to:"all",aw0=parts.map(function(g){return g.to}).filter(function(x){return x!=="all"&&heard.indexOf(x)<0}).join(", ");
Promise.all(parts.map(function(g){return fetch("/live/send?f="+encodeURIComponent(F)+"&to="+encodeURIComponent(g.to),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:g.text}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})})).then(function(js){var j=js.reduce(function(a,b){return String(b.at)>String(a.at)?b:a});
if(!E){try{LS.setItem(K+":sent",JSON.stringify({v:V,items:items0}))}catch(e){}}
failed=false;if(replies0){try{fetch("/live/sent?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({at:j.at,replies:replies0})}).then(function(r){if(!r.ok)throw new Error(r.status);if(window.brainstormReplyTaken)window.brainstormReplyTaken(replies0,j.at);sentPoll()}).catch(function(){if(Object.keys(replies0).length)note("sent, but the copy was not kept: the next Send carries the reply again")})}catch(e){}}pending=j.at;pendingItems=items0;pendingTo=to0;state(aw0?(FRT?"envoyé "+hm()+", en attente de ":"sent "+hm()+", waiting for ")+aw0:on===false?T("live.sentWaiting",{time:hm()}):T("live.sent",{time:hm()}),"sent");note(aw0?(FRT?"envoyé "+hm()+" : "+aw0+" n'écoute pas, son prochain tail le reçoit":"sent "+hm()+": "+aw0+" is not listening, its next tail receives it"):on===false?T("live.sentNoListener",{time:hm()}):T("live.sent",{time:hm()}))}).catch(function(e){state(T("live.notSent"),"err");failed=true;if(copy)copy.hidden=false;var m="not sent, "+(/^\\d+$/.test(e.message)?"the server refused it ("+e.message+")":e instanceof SyntaxError?"the server answered something unreadable":"the live server is not answering")+": your answers are still on this page, press copy my answers before reloading";note(m);toast(m,30000)}).then(function(){inflight=false;b.disabled=false})}
b.onclick=send;
// the board's reply box sends with Ctrl+Enter (BoardRuntime.js): its Send is this one, so the reply leads what leaves
window.liveSend=send;window.BRAINSTORM_LIVE_FILE=F;document.addEventListener("keydown",function(e){if((e.key==="Enter"||e.code==="NumpadEnter")&&e.shiftKey&&(e.ctrlKey||e.metaKey)){e.preventDefault();if(!e.repeat)send()}});
var typed=0;document.addEventListener("input",function(){typed=Date.now()},true);document.addEventListener("keydown",function(){typed=Date.now()},true);
// Busy: they typed in the last five seconds, a chat draft waits, a floating box is open, or a text field has focus.
// Focus counts again: a comment box lost its text to a reload while the reader was typing in it.
function popOpen(){return !!document.querySelector(".pinpop.on,.anypop.on")}
function busy(){var a=document.activeElement;if(Date.now()-typed<5000)return true;var dt=document.querySelector("#liveChat textarea");if(dt&&dt.value.trim())return true;if(popOpen())return true;if(typeof askDirty==="function"&&askDirty())return true;if(!a||a===document.body)return false;return a.tagName==="TEXTAREA"||(a.tagName==="INPUT"&&/^(text|search|)$/.test(a.type||""))||a.isContentEditable||!!(a.closest&&a.closest(".excalidraw"))}
// A build that cannot be patched in while they are busy waits behind a quiet bar; they apply it when they are ready.
var readyBar=null;function ready(on){if(!on){if(readyBar)readyBar.hidden=true;return}if(readyBar){readyBar.hidden=false;return}readyBar=document.createElement("div");readyBar.id="liveReady";readyBar.setAttribute("role","status");readyBar.setAttribute("data-keep-open","");var s=document.createElement("span");s.textContent=T("live.ready");var b=document.createElement("button");b.type="button";b.className="btn";b.textContent=T("live.apply");b.title=T("live.applyTip");b.onclick=function(){try{sessionStorage.setItem(K+":reloaded","1")}catch(e){}location.reload()};readyBar.appendChild(s);readyBar.appendChild(b);document.body.appendChild(readyBar)}
var due=false;
// Received: each pin and card note that was in the send is marked taken (until they edit it again) and is not
// sent twice. Nothing they wrote is removed: sent items stay on the board, marked, and a rebuilt page marks them too.
function received(){gotAt=new Date().toISOString();var items=pendingItems;pending=null;pendingItems=[];state(pendingTo==="all"?T("live.received",{time:hm()}):T("live.received",{time:hm()}).replace("Claude",pendingTo),"ok");resetT=setTimeout(function(){state(state0)},6000);
toast("received your answers");if(window.brainstormTake)window.brainstormTake(items);if(!E){try{LS.removeItem(K+":sent")}catch(e){}}}
setInterval(function(){if(!pending)return;fetch(rcv(pendingTo),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(pending&&j.at&&j.at>=pending)received()}).catch(function(){})},1500);
// A send of a given text, apart from the board's answers: the runtime's tray of moved comments hands its items over with it
//. done(err) on failure, done(null,"sent"), then done(null,"received") once a tail has drained it.
window.liveHandOver=function(txt,done){var to0=TO;fetch("/live/send?f="+encodeURIComponent(F)+toQ(),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:txt}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(j){done(null,"sent");var iv=setInterval(function(){fetch(rcv(to0),{cache:"no-store"}).then(function(r){return r.json()}).then(function(k){if(k.at&&k.at>=j.at){clearInterval(iv);done(null,"received")}}).catch(function(){})},1500)}).catch(function(e){done(e)})};
// Reactive: when the board is rebuilt, the new build is fetched and patched into the page, zone by zone, so what they are
// typing, their focus, scroll, popups, the drawer and their stored state are never touched. A change that cannot be patched
// safely (the runtime or styles changed, a card or a figure was added, removed or reworded) falls back to a reload once they are idle.
var base=null,patching=false,KEEP=/(^| )(mine|takenmark|mdlive)( |$)/,SKIPA={style:1,contenteditable:1},RTC={done:1,sel:1,mine:1,on:1,open:1,"pin-target":1,"pin-hover":1,taken:1,solo:1,fx:1,picking:1,dark:1};
function parse(t){return new window.DOMParser().parseFromString(t,"text/html")}
function all(r,q){return Array.prototype.slice.call(r.querySelectorAll(q))}
function keyOf(e){var d=e.dataset||{};return d.k||d.d||d.block||d.fig||d.zk||e.id||""}
function isCtl(e){return e.nodeType===1&&(/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)||e.hasAttribute("contenteditable"))}
function inter(e){return e.nodeType===1&&(isCtl(e)||!!e.querySelector("input,textarea,select,[contenteditable],.figwrap,.sketch,.sk-mount"))}
function sig(z){return JSON.stringify(all(z,"input,textarea,select,[contenteditable],.dec,.stickies[data-block],.figwrap,.sketch").map(function(e){var c=e.classList;return c.contains("dec")?"dec:"+e.dataset.d+":"+(e.querySelector("h3")||{}).textContent:c.contains("figwrap")||c.contains("sketch")?e.outerHTML:e.tagName+":"+keyOf(e)+":"+(e.tagName==="INPUT"?e.getAttribute("value"):"")}))}
function same(l,f){return l.nodeType===f.nodeType&&(l.nodeType!==1||(l.nodeName===f.nodeName&&keyOf(l)===keyOf(f)&&l.classList.contains("add")===f.classList.contains("add")))}
function extra(l){return l.nodeType===1&&KEEP.test(l.getAttribute("class")||"")}
function drop(l){if(inter(l))throw new Error("interactive");l.remove()}
function put(par,f,before){if(inter(f))throw new Error("interactive");par.insertBefore(document.importNode(f,true),before)}
function attrs(l,f){Array.prototype.slice.call(f.attributes).forEach(function(a){if(SKIPA[a.name])return;if(a.name==="class"){var want=a.value.split(" ").filter(Boolean);want.forEach(function(c){if(!l.classList.contains(c))l.classList.add(c)});Array.prototype.slice.call(l.classList).forEach(function(c){if(want.indexOf(c)<0&&!RTC[c])l.classList.remove(c)})}else if(l.getAttribute(a.name)!==a.value)l.setAttribute(a.name,a.value)})}
function morph(l,f){if(l.nodeType!==1){if(l.nodeValue!==f.nodeValue)l.nodeValue=f.nodeValue;return}
attrs(l,f);if(isCtl(l)||l.classList.contains("figwrap"))return;
var lc=Array.prototype.slice.call(l.childNodes),fc=Array.prototype.slice.call(f.childNodes),j=0;
fc.forEach(function(x){while(j<lc.length&&extra(lc[j]))j++;var m=lc[j];if(m&&same(m,x)){morph(m,x);j++;return}
for(var q=j+1;q<lc.length;q++){if(!extra(lc[q])&&same(lc[q],x)){for(var r=j;r<q;r++)if(!extra(lc[r]))drop(lc[r]);morph(lc[q],x);j=q+1;return}}
put(l,x,m||null)});
for(;j<lc.length;j++)if(!extra(lc[j]))drop(lc[j])}
function scripts(d){return all(d,"body script").filter(function(s){return s.textContent.indexOf("(function(){var D=")<0}).map(function(s){return s.textContent}).join("|")}
function styles(d){return all(d,"head style").map(function(s){return s.textContent}).join("|")}
function zk(z){return z.dataset.zk||z.id}
function swap(t,hold){var nv=/V=("[^"]*"),C=/.exec(t);if(!base||!nv)return false;var a=parse(base),b=parse(t);
// a board that keeps its content as data (the PR template) swaps it in itself and redraws; same styles required
if(window.brainstormSwap){if(styles(a)!==styles(b))return false;if(hold)return null;var ok=false;try{ok=window.brainstormSwap(b,a)}catch(e){ok=false}if(ok){base=t;V=JSON.parse(nv[1]);document.title=b.title}return ok}
if(scripts(a)!==scripts(b))return false;
// Styles swap in place: each stylesheet that changed is found in the page by its old text (Excalidraw adds its own, so
// position alone cannot match them), and only if every one is found; a runtime change still needs the reload.
if(styles(a)!==styles(b)){var xa=all(a,"head style"),xb=all(b,"head style"),ds=all(document,"head style"),sw=[];if(xa.length!==xb.length)return false;for(var si=0;si<xa.length;si++){if(xa[si].textContent===xb[si].textContent)continue;var dd=ds.filter(function(x){return x.textContent===xa[si].textContent})[0];if(!dd)return false;sw.push([dd,xb[si].textContent])}if(hold)return null;sw.forEach(function(q){q[0].textContent=q[1]})}
var za=all(a,".board>.zone"),zb=all(b,".board>.zone"),zl=all(document,".board>.zone"),A={},L={},plan=[],i;
if(zl.length!==za.length)return false;
za.forEach(function(z,i){A[zk(z)]=z;L[zk(z)]=zl[i]});
var ka=za.map(zk).filter(function(k){return zb.some(function(z){return zk(z)===k})}).join(),kb=zb.map(zk).filter(function(k){return A[k]}).join();if(ka!==kb)return false;
zb.forEach(function(z,i){var k=zk(z),o=A[k];if(!o){if(inter(z))return plan.push(null);plan.push(function(){var prev=zb[i-1],at=prev&&L[zk(prev)];var n=document.importNode(z,true);L[k]=n;if(at)at.after(n);else document.querySelector(".board").insertBefore(n,document.querySelector(".board").firstChild)});return}
if(o.outerHTML===z.outerHTML)return;if(sig(o)!==sig(z))return plan.push(null);plan.push(function(){morph(L[k],z)})});
za.forEach(function(z){var k=zk(z);if(!zb.some(function(y){return zk(y)===k})){if(inter(z))plan.push(null);else plan.push(function(){L[k].remove()})}});
var ha=a.querySelector(".hero"),hb=b.querySelector(".hero"),hl=document.querySelector(".hero");
if(ha&&hb&&hl&&ha.outerHTML!==hb.outerHTML){if(sig(ha)!==sig(hb))return false;plan.push(function(){morph(hl,hb)})}
var na=all(a,".bar>a").map(function(x){return x.outerHTML}).join(),nb=all(b,".bar>a").map(function(x){return x.outerHTML}).join();
if(na!==nb)plan.push(function(){var bar=document.querySelector(".bar"),sp=bar.querySelector(".sp");all(bar,":scope>a").forEach(function(x){x.remove()});all(b,".bar>a").forEach(function(x){bar.insertBefore(document.importNode(x,true),sp)})});
if(plan.indexOf(null)>=0)return false;
if(hold)return null;
try{plan.forEach(function(f){f()})}catch(e){return false}
var sk={};all(b,".sticky[data-k]").forEach(function(n){sk[n.dataset.k]=n.innerHTML});
base=t;V=JSON.parse(nv[1]);document.title=b.title;if(window.brainstormPatched)window.brainstormPatched(sk);return true}
function boardUrl(){return location.pathname}
function baseline(){if(E)return;fetch(boardUrl(),{cache:"no-store"}).then(function(r){return r.text()}).then(function(t){var m=/V=("[^"]*"),C=/.exec(t);if(m&&JSON.parse(m[1])===V)base=t}).catch(function(){})}
// An open pin or anything-else popup holds a patch that would land: the build is checked, nothing in the page changes, and the
// next tick tries again once the popup is closed. A build that cannot be patched still goes
// behind the ready bar at once, and typing elsewhere still takes patches, which keep its text and focus.
function patchTo(){if(patching)return;patching=true;fetch(boardUrl(),{cache:"no-store"}).then(function(r){return r.text()}).then(function(t){if(swap(t,popOpen())===false)due=true}).catch(function(){due=true}).then(function(){patching=false})}
baseline();
setInterval(function(){fetch("/live/version?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.text()}).then(function(n){if(n&&n!==V&&!due&&!patching){if(E||!base)due=true;else patchTo()}if(due){if(!busy()){try{sessionStorage.setItem(K+":reloaded","1")}catch(e){}location.reload()}else ready(true)}}).catch(function(){})},2000);
// after a reload made by a rebuild, say so once, so a page that changed under them never looks like nothing happened
try{if(sessionStorage.getItem(K+":reloaded")){sessionStorage.removeItem(K+":reloaded");note("updated to the latest build "+hm())}}catch(e){}
// The drawer: the whole conversation, both sides, and a chat for general comments.
var box=document.getElementById("liveSay"),msgs=document.getElementById("liveMsgs"),tab=document.getElementById("liveTab"),badge=tab&&tab.lastChild,form=document.getElementById("liveChat"),ta=form&&form.querySelector("textarea"),list=[],first=true,isOpen=false;
function readAt(){try{return LS.getItem(K+":read")||""}catch(e){return""}}
// A message stays new until it was seen: shared/seen.js judges it, the drawer draws what it says. K+":read", the older single read mark, is only read now, so what it covered stays seen.
// The seen key follows the SERVED file (F), never the key baked at build time: a rebuild compiled to another name and moved over the served .html (demo#723) would otherwise open a fresh, empty seen set and bring every message back as new. For a board built to its served name the key is unchanged.
// a page that did not carry shared/seen.js keeps the older rule: opening the drawer reads everything
function readAll(){var last=list.length?list[list.length-1].at:"";try{if(last&&!E)LS.setItem(K+":read",last)}catch(e){}if(badge)badge.hidden=true}
function sid(m){return String(m.kind==="ask"?m.id:m.at)}
// A board whose baked name differed from its served name kept its seen ids under K+":seen": copied once into the served key when that one is still empty, so the upgrade does not bring every message back as new (demo#725).
var SK="brainstorm:"+F+":v1:seen";
try{if(!E&&D&&!LS.getItem(SK)){var oldSeen=LS.getItem(K+":seen"),oa=oldSeen&&JSON.parse(oldSeen);if(Array.isArray(oa)&&oa.length)LS.setItem(SK,oldSeen)}}catch(e){}
var SN=window.NB&&window.NB.seen,seen=D&&SN&&msgs?SN.create({root:msgs,jump:document.getElementById("liveJump"),storage:LS,key:SK,persist:!E,legacy:readAt(),labels:function(){return/^fr/i.test((document.body&&document.body.getAttribute("data-lang"))||"")?{divider:"Nouveaux messages",nw:"nouveau",jump:function(n,d){return(d==="up"?"\u2191 ":"\u2193 ")+n+(n>1?" nouveaux messages":" nouveau message")}}:{divider:"New messages",nw:"new",jump:function(n,d){return(d==="up"?"\u2191 ":"\u2193 ")+n+" new "+(n>1?"messages":"message")}}},onChange:function(){updateBadge()}}):null;
function updateBadge(){if(!D||!badge)return;var n=!seen&&isOpen?0:unread();badge.textContent=String(n);badge.hidden=!n;paintReadAll(n);try{var t=document.title.replace(/^\\(\\d+\\) /,""),nt=n?"("+n+") "+t:t;if(document.title!==nt)document.title=nt}catch(e){}}
// "Mark all read": one act clears every new-message marker, the badge and the (n) title prefix. It shows only while something is unread, in the page's language.
var readBtn=document.getElementById("liveReadAll");
function paintReadAll(n){if(!readBtn)return;var fr=/^fr/i.test((document.body&&document.body.getAttribute("data-lang"))||""),t=fr?"Tout marquer lu":"Mark all read";readBtn.textContent=t;readBtn.setAttribute("aria-label",fr?"Marquer tous les messages comme lus":"Mark all messages read");readBtn.hidden=!n}
function markEverythingRead(){if(seen)seen.markAll();else readAll();updateBadge()}
if(readBtn)readBtn.onclick=markEverythingRead;
function setOpen(o){isOpen=o;box.classList.toggle("open",o);tab.setAttribute("aria-expanded",String(o));if(SS)try{SS.setItem(K+":drawer",o?"1":"")}catch(e){}if(seen)seen.setActive(o);if(o){if(!seen)readAll();msgs.scrollTop=msgs.scrollHeight;ta.focus()}}
if(D){tab.onclick=function(){setOpen(!isOpen)};document.addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&(e.key==="k"||e.key==="K")){e.preventDefault();if(isOpen){if(find&&!fnd.hidden)findClose();setOpen(false);if(box.contains(document.activeElement))document.activeElement.blur()}else setOpen(true)}});box.querySelector(".x").onclick=function(){setOpen(false)};window.addEventListener("keydown",function(e){if(e.key!=="Escape"||!isOpen||(slash&&slash.open())||document.querySelector(".dv.on.dv-att"))return;if(find&&!fnd.hidden){e.preventDefault();e.stopImmediatePropagation();findClose();return}e.preventDefault();e.stopImmediatePropagation();setOpen(false);if(box.contains(document.activeElement))document.activeElement.blur()},true)}
// Quick search in the conversation: shared/chatsearch.js, its field in the header. Ctrl+F, or / outside a box, opens it while the focus is in the drawer, Esc closes it before the drawer, Enter and Shift+Enter step through the matches. The query is never stored: a search box keeps no draft.
var CS=window.NB&&window.NB.chatsearch,fnd=document.getElementById("liveFind"),fq=document.getElementById("liveFindQ"),fbtn=document.getElementById("liveFindBtn"),find=D&&CS&&fnd&&fq?CS.create({root:msgs,input:fq,count:document.getElementById("liveFindN")}):null;
function findOpen(){if(!find)return;fnd.hidden=false;fq.focus();fq.select();if(fq.value)find.set(fq.value)}
function findClose(){if(!find)return;fnd.hidden=true;fq.value="";find.clear();if(isOpen&&ta)ta.focus()}
if(D&&fbtn&&!find)fbtn.hidden=true;
if(find){fbtn.onclick=function(){if(fnd.hidden)findOpen();else findClose()};document.getElementById("liveFindX").onclick=findClose;document.getElementById("liveFindPrev").onclick=function(){find.step(-1)};document.getElementById("liveFindNext").onclick=function(){find.step(1)};fq.addEventListener("input",function(){find.set(fq.value)});fq.addEventListener("keydown",function(e){if(e.key==="Enter"){e.preventDefault();find.step(e.shiftKey?-1:1)}});
box.addEventListener("keydown",function(e){var t=e.target,k=e.key;if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&(k==="f"||k==="F")){e.preventDefault();e.stopPropagation();findOpen();return}if(k==="/"&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))){e.preventDefault();e.stopPropagation();findOpen()}})}
// My replies carry the usual output format: bold, italics, code, markdown links and bare URLs render, links open in a new tab unless the click below finds their anchor on this page; lines and bullets keep their breaks. A link to the board's own code, [label](#f=path:line) or (#r=path:line), stays on the page and opens that file at that line.
// a message, their or the session's, drawn by the board's markdown renderer (NB.mdChat, shared/mdclient.ts: the allowlist of a reply's Preview);
// without it (a page that did not carry the bundle) the session's keeps the inline marks and their stays plain
// A file or a zone marker ([image: name](attachments/...), [zone: ...]) is set aside wherever it stands in the message outside code, drawn by the
// renderer as a placeholder, and put back as plain TEXT between tags only (never inside an attribute: a marker typed into a markdown
// image title is dropped there), where attach-client.js turns it into its thumbnail or its chip, as it did before the chat was markdown.
var MKS=/\\[(?:image|file|text): [^\\]\\n<]{1,200}\\]\\(attachments\\/[A-Za-z0-9._-]{1,200}\\)|\\[zone: [0-9.]+,[0-9.]+,[0-9.]+,[0-9.]+(?: \\u00b7 [^\\]\\n<"]{1,40})?\\]\\(attachments\\/[A-Za-z0-9._-]{1,200}\\)(?: [^\\n]*)?/g;
function mdm(t,you){var C=window.NB&&window.NB.mdChat;if(C){try{var keep=[],fence=0,take=function(m){keep.push(m);return"\\uE000"+(keep.length-1)+"\\uE001"};
// code stays as typed: a marker in a fenced block or a code span is left where it is
var src=String(t).split("\\n").map(function(l){var f=/^(\\x60{3,})/.exec(l);if(fence){if(f&&f[1].length>=fence&&/^\\x60+\\s*$/.test(l))fence=0;return l}if(f){fence=f[1].length;return l}return l.split(/(\\x60[^\\x60\\n]+\\x60)/).map(function(g,i){return i%2?g:g.replace(MKS,take)}).join("")}).join("\\n");
var h=C(src).split(/(<[^>]*>)/).map(function(p,i){return i%2?p.replace(/\\uE000\\d+\\uE001/g,""):p.replace(/\\uE000(\\d+)\\uE001/g,function(_,k){return esc(keep[+k])})}).join("");return'<div class="md">'+h+"</div>"}catch(e){}}return quoted(t,you?esc:md)}
// without the renderer (a page that did not carry the bundle), a "> " run is still drawn as a blockquote on both sides
function quoted(t,f){var g=[],run=[],q=null;String(t==null?"":t).split("\\n").forEach(function(l){var is=/^>( |$)/.test(l);if(q!==null&&is!==q){g.push([q,run]);run=[]}q=is;run.push(is?l.replace(/^> ?/,""):l)});if(run.length)g.push([q,run]);return g.map(function(x){var s=x[1].join("\\n");return x[0]?"<blockquote>"+f(s)+"</blockquote>":f(s.replace(/^\\n+|\\n+$/g,""))}).join("")}
function md(t){return esc(t).replace(/\\x60([^\\x60\\n]+)\\x60/g,"<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g,"<b>$1</b>").replace(/(^|[\\s(])\\*([^*\\s][^*\\n]*?)\\*(?=[\\s.,;:!?)]|$)/g,"$1<i>$2</i>").replace(/\\[([^\\]\\n]+)\\]\\((#[fr]=[^)\\s"]+)\\)/g,'<a href="$2">$1</a>').replace(/\\[([^\\]\\n]+)\\]\\((#[A-Za-z][\\w.:%-]*)\\)/g,'<a href="$2">$1</a>').replace(/\\[([^\\]\\n]+)\\]\\((https?:[^)\\s]+)\\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|[^"=>])(https?:\\/\\/[^\\s<)]+[^\\s<).,;:!?])/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>')}
// A link is this page when its origin and path are the open page's (any query) and it carries a hash that is no code link. Its markup keeps the new tab: the click below takes it only when the hash names an element, so a hash the page reads as a route (#t=<seconds>, #map-<id>/<level>) still opens as before.
function samePath(a,b){try{return decodeURIComponent(a)===decodeURIComponent(b)}catch(x){return a===b}}
function samePage(h){var u;try{u=new URL(String(h).replace(/&amp;/g,"&"),location.href)}catch(x){return null}return u.origin===location.origin&&samePath(u.pathname,location.pathname)&&u.hash.length>1&&!/^#[fr]=/.test(u.hash)?u:null}
// A link to this page (same origin and path, with a hash) moves within it instead of opening a tab. An id that two theme copies of a
// diagram share resolves to the copy shown in the current theme, and a hash the page opens on is resolved the same way.
// A click with a modifier keeps the browser's own meaning (a new tab, a window), and a target in another tab's panel is shown by
// switching to that tab (NB.revealTab, shared/viewhistory.js); only one the page holds and no tab can show says so rather than claiming it is missing. Only a hash that names an element is taken: any
// other (#t=<seconds>, #map-<id>/<level>, #plan) is the page's own route and the click goes through untouched, and the
// hash is moved as a click on it would move it, so a page listening for hashchange (#iss-<id>, a PR board's tab) still hears it. When the hash is already the target, the link fires hashchange itself, so the same link opens its panel again after the panel was closed or moved to another row.
function shownById(id){var all=document.querySelectorAll('[id="'+String(id).replace(/["\\\\]/g,"")+'"]');for(var i=0;i<all.length;i++){var r=all[i].getBoundingClientRect();if(all[i].getClientRects().length&&(r.width||r.height))return all[i]}return null}
function goHere(hash,keepTab){var id;try{id=decodeURIComponent(String(hash).slice(1))}catch(x){id=String(hash).slice(1)}var any=document.getElementById(id);if(!any)return false;for(var n=any;n;n=n.parentElement)if(n.tagName==="DETAILS"&&!n.open)n.open=true;if(!keepTab&&window.NB&&window.NB.revealTab)window.NB.revealTab(any);var el=shownById(id);if(!el)return "hidden";var nh="#"+encodeURIComponent(id);if(location.hash!==nh)location.hash=nh;else window.dispatchEvent(new window.Event("hashchange"));var rr=el.getBoundingClientRect();el.scrollIntoView({behavior:"smooth",block:rr.height>(window.innerHeight||0)*.6?"start":"center"});el.classList.remove("liveflash");void el.getBoundingClientRect();el.classList.add("liveflash");setTimeout(function(){el.classList.remove("liveflash")},1800);return true}
// The same holds for a link in the board's own content that names this page by its address (a [label](url) of the source, a card's link): a bare #… there is the page's own navigation and is left to it.
document.addEventListener("click",function(e){if(e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var inMsgs=!!(msgs&&msgs.contains(a));var h=a.getAttribute("href")||"";if(/^#[fr]=/.test(h))return;if(!inMsgs&&h.charAt(0)==="#"&&a.getAttribute("target")!=="_blank")return;var u=samePage(h);if(!u)return;var id;try{id=decodeURIComponent(u.hash.slice(1))}catch(x){id=u.hash.slice(1)}if(!document.getElementById(id))return;e.preventDefault();if(inMsgs)e.stopPropagation();if(goHere(u.hash)==="hidden")toast((FRL?"sur cette page, mais masqué : ":"on this page, but not shown: ")+u.hash,8000)},true);
// A reload, or a return through Back and Forward, keeps the hash of a link followed long before: the tab the board restored
// is the one the reader was on, so only a page opened on the hash switches tabs to it (a reload used to lose the
// questions tab).
function returned(){try{var p=window.performance,n=p&&p.getEntriesByType&&p.getEntriesByType("navigation")[0];if(n)return n.type==="reload"||n.type==="back_forward";var o=p&&p.navigation;return!!o&&(o.type===1||o.type===2)}catch(x){return false}}
if(location.hash&&!/^#[fr]=/.test(location.hash)){var h0=location.hash;setTimeout(function(){var t0;try{t0=document.getElementById(decodeURIComponent(h0.slice(1)))}catch(x){}if(t0&&!t0.getClientRects().length)goHere(h0,returned())},300)}
// A question asked with "ask" is drawn as a card: its options to pick, a box for their own words, and once
// answered, what they picked. What they are choosing survives the redraw a new message causes, and holds a reload back.
var FRL=/^fr/i.test((document.body&&document.body.getAttribute("data-lang"))||""),askDraft={};
// what they are choosing on a card is kept in localStorage too, per question, so a reload or a crash gives it back; an answered card forgets it
function askStored(id){if(!(id in askDraft)){var j=DR.readJson("askdraft:"+id);if(j&&typeof j==="object")askDraft[id]={picks:Array.isArray(j.picks)?j.picks.map(String):[],other:typeof j.other==="string"?j.other:""}}return askDraft[id]}
function escA(t){return esc(t).replace(/"/g,"&quot;")}
function answerTo(id){return list.filter(function(x){return x.kind==="answer"&&x.id===id})[0]}
function card(m){var done=answerTo(m.id),t=m.multi?"checkbox":"radio",dr=(done?(DR.drop("askdraft:"+m.id),null):askStored(m.id))||{picks:[],other:""};
var h='<div class="m me ask'+(done?" done":"")+'" data-ask="'+escA(m.id)+'" data-sid="'+escA(sid(m))+'"><small>'+esc(m.from||"Claude")+' · '+esc(m.time)+'</small><span class="ask-h">'+esc(m.header)+'</span><div class="ask-q">'+md(m.question)+'</div>';
(m.options||[]).forEach(function(o){var on=done?(done.picks||[]).indexOf(o.label)>=0:dr.picks.indexOf(o.label)>=0;h+='<label class="ask-o'+(on?" on":"")+'"><input type="'+t+'" name="ask-'+escA(m.id)+'" value="'+escA(o.label)+'"'+(on?" checked":"")+(done?" disabled":"")+'><span class="ask-l"><b>'+esc(o.label)+'</b>'+(o.description?'<span>'+esc(o.description)+'</span>':"")+'</span></label>'});
if(done)h+=(done.other?'<p class="ask-said">'+esc(done.other)+'</p>':"")+'<p class="ask-sent">'+(FRL?"répondu":"answered")+" · "+esc(done.time||"")+'</p>';
else h+='<textarea class="ask-other" rows="2" aria-label="'+(FRL?"autre réponse":"another answer")+'" placeholder="'+(FRL?"une autre réponse, en vos mots (Ctrl+Entrée envoie)":"another answer, in your own words (Ctrl+Enter sends)")+'">'+esc(dr.other)+'</textarea><button type="button" class="ask-send">'+(FRL?"répondre":"answer")+'</button>';
return h+"</div>"}
// Quoting:
// Reply… on each of my messages, and Quote on a selection inside one (the context menu's action and its selection chip, shared/contextmenu.js),
// put the words into the chat as a markdown blockquote. Both sides of the conversation draw it as a blockquote through mdm().
function replyTo(i){var m=list[i];if(!m||!ta)return;var C=window.NB&&window.NB.contextmenu;if(C&&C.quoteInDrawer){C.quoteInDrawer(m.text);return}
// a page without the shared menu: the same format, written here
var was=ta.value.replace(/\\s+$/,""),src=String(m.text).replace(/\\s+$/,"");if(src.length>4000)src=src.slice(0,3999).replace(/\\s+\\S*$/,"")+"…";ta.value=(was?was+"\\n\\n":"")+src.split("\\n").map(function(l){return"> "+l}).join("\\n")+"\\n\\n";ta.dispatchEvent(new window.Event("input",{bubbles:true}));if(!isOpen)setOpen(true);ta.focus();try{ta.selectionStart=ta.selectionEnd=ta.value.length;ta.style.height="auto";ta.style.height=(ta.scrollHeight+2)+"px";ta.scrollTop=ta.scrollHeight}catch(e){}}
if(D&&msgs)msgs.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".m-reply");if(!b)return;e.preventDefault();replyTo(+b.getAttribute("data-mi"))});
// Reactions (asked for on 2026-11-15: a 👍 in the drawer chat, then a formal set kept open): the protocol of
// shared/reactions.ts, every reaction of the set one click away beside Reply…, in the file's order (Go first), each with its label and its meaning on
// hover and focus, shown on the message once given and taken back by a second click. They live in the history the server keeps (kind "react",
// signed; the server hands over only the ones that verify, and for a message and an emoji the latest by its signed time wins, never the
// file's order), so they come back on reload, and a reaction never sends a chat message.
var RXS=${js(reactions().map((r) => ({ e: r.emoji, l: r.label, fr: r.meaning.fr, en: r.meaning.en })))},RX=RXS.map(function(r){return r.e});
function rxMean(e){var r=RXS.filter(function(x){return x.e===e})[0];return r?r.l+" : "+(FRL?r.fr:r.en):e}
function rxOf(at){var w={};list.forEach(function(x){if(x.kind==="react"&&x.to===at&&(!w[x.emoji]||String(x.at)>=String(w[x.emoji].at)))w[x.emoji]=x});return RX.filter(function(e){return w[e]&&w[e].on!==false})}
function rxBtn(e,i,k,p){return'<button type="button" class="m-rx-btn" data-rx="'+e+'" data-mi="'+i+'" data-k="q|'+k+'|'+e+'" aria-pressed="'+p+'" aria-label="'+escA((FRL?(p?"retirer ":"réagir "):(p?"remove ":"react "))+e+" "+rxMean(e))+'" title="'+escA(e+" "+rxMean(e))+'">'+e+'</button>'}
function rxBar(m,i){if(!RX.length)return"";var on=rxOf(m.at),k=escA(m.at);return'<span class="m-rxq">'+RX.map(function(e){return rxBtn(e,i,k,on.indexOf(e)>=0)}).join("")+'</span>'}
function rxRow(m,i){var on=rxOf(m.at),k=escA(m.at);if(!on.length)return"";return'<div class="m-rxs" data-cm-skip role="group" aria-label="'+(FRL?"réactions":"reactions")+'">'+on.map(function(e){var p=on.indexOf(e)>=0;return'<button type="button" class="m-rx'+(p?" on":"")+'" data-rx="'+e+'" data-mi="'+i+'" data-k="r|'+k+'|'+e+'" aria-pressed="'+p+'" aria-label="'+escA((FRL?(p?"retirer ":"réagir "):(p?"remove ":"react "))+e+" "+rxMean(e))+'" title="'+escA(e+" "+rxMean(e))+'">'+e+" "+esc((RXS.filter(function(x){return x.e===e})[0]||{}).l||"")+'</button>'}).join("")+'</div>'}
function rxToggle(i,e){var m=list[i];if(!m)return;var on=rxOf(m.at).indexOf(e)<0;fetch("/live/react?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({to:m.at,emoji:e,on:on})}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||r.status)})}).then(function(){replies()}).catch(function(err){toast((FRL?"réaction non envoyée : ":"reaction not sent: ")+err.message,8000)})}
if(D&&msgs)msgs.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".m-rx-btn,.m-rx");if(!b)return;e.preventDefault();var i=+b.getAttribute("data-mi"),m=list[i];if(!m)return;rxToggle(i,b.getAttribute("data-rx"))});
function render(){if(!D)return;var foc=document.activeElement,fa=foc&&foc.closest&&foc.closest("[data-ask]"),fid=fa&&fa.getAttribute("data-ask"),fcls=foc&&foc.className,fk=foc&&msgs.contains(foc)&&foc.getAttribute&&foc.getAttribute("data-k");
msgs.innerHTML=list.length?list.map(function(m,i){if(m.kind==="ask")return card(m);if(m.kind==="answer"||m.kind==="react")return"";var you=m.who==="you";return'<div class="m '+(you?"you":"me")+'" id="liveMsg-'+String(m.at||"").replace(/\\D/g,"")+'" data-sid="'+escA(sid(m))+'"'+(you?"":' data-cm-quote data-cm-source="'+escA((FRL?"ton message de ":"your message of ")+m.time)+'" data-mi="'+i+'"')+'><small data-cm-skip>'+(you?"":'<button type="button" class="m-reply" data-mi="'+i+'" title="'+(FRL?"citer ce message dans votre réponse":"quote this message in your reply")+'">'+(FRL?"Répondre…":"Reply…")+'</button>'+rxBar(m,i))+(you?"you"+(m.to?" \\u2192 "+esc(toName(m.to)):""):esc(m.from||"Claude")+(m.re?" \\u2192 "+esc(m.re):""))+" · "+esc(m.time)+"</small>"+mdm(m.text,you)+(you?"":rxRow(m,i))+"</div>"}).join(""):'<p class="empty">Nothing yet. Write here for anything that is not about one card or pin.</p>';
if(fid){var fcard=msgs.querySelector('[data-ask="'+fid.replace(/"/g,"")+'"]'),c0=String(fcls||"").split(" ")[0],back=!fcard?null:foc.tagName==="INPUT"?Array.prototype.filter.call(fcard.querySelectorAll("input"),function(i){return i.value===foc.value})[0]:c0?fcard.querySelector("."+c0):null;if(back)back.focus()}else if(fk){var fb=msgs.querySelector('[data-k="'+fk.replace(/"/g,"")+'"]');if(fb)fb.focus()}else msgs.scrollTop=msgs.scrollHeight;if(seen){seen.observe();seen.paint()}if(find&&find.query().trim())find.refresh(true)}
function askDirty(){return Object.keys(askDraft).some(function(k){var d=askDraft[k];return!answerTo(k)&&(d.picks.length||d.other.trim())})}
function askSend(c){var id=c.getAttribute("data-ask"),picks=Array.prototype.slice.call(c.querySelectorAll("input:checked")).map(function(i){return i.value}),other=(c.querySelector(".ask-other")||{}).value||"";
if(!picks.length&&!other.trim()){toast(FRL?"choisissez une option ou écrivez une réponse":"pick an option or write an answer");return}
var btn=c.querySelector(".ask-send");if(btn)btn.disabled=true;
fetch("/live/answer?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:id,picks:picks,other:other})}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||r.status)})}).then(function(){delete askDraft[id];DR.drop("askdraft:"+id);replies()}).catch(function(e){if(btn)btn.disabled=false;toast((FRL?"réponse non envoyée : ":"answer not sent: ")+e.message,30000)})}
function askKeep(c){var id=c.getAttribute("data-ask");askDraft[id]={picks:Array.prototype.slice.call(c.querySelectorAll("input:checked")).map(function(i){return i.value}),other:(c.querySelector(".ask-other")||{}).value||""};var kd=askDraft[id];DR.writeJson("askdraft:"+id,kd,!kd.picks.length&&!kd.other.trim());Array.prototype.forEach.call(c.querySelectorAll(".ask-o"),function(l){l.classList.toggle("on",l.querySelector("input").checked)})}
if(D&&msgs){msgs.addEventListener("change",function(e){var c=e.target.closest&&e.target.closest("[data-ask]");if(c)askKeep(c)});msgs.addEventListener("input",function(e){var c=e.target.closest&&e.target.closest("[data-ask]");if(c)askKeep(c)});
msgs.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".ask-send");if(b)askSend(b.closest("[data-ask]"))});
msgs.addEventListener("keydown",function(e){if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)&&e.target.classList&&e.target.classList.contains("ask-other")){e.preventDefault();askSend(e.target.closest("[data-ask]"))}})}
function unread(){if(seen)return seen.count();var r=readAt();return list.filter(function(m){return m.who!=="you"&&m.at>r}).length}
function replies(){fetch("/live/replies?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(l){if(!Array.isArray(l))return;var fresh=first?[]:l.slice(list.length);var changed=l.length!==list.length;list=l;if(seen)seen.setThread(list.map(function(m){return{id:sid(m),at:m.at,counted:m.who!=="you"&&m.kind!=="answer"&&m.kind!=="react"}}));if(changed||first){render();cardTries=5}moreCards();
fresh.forEach(function(m){if(m.who!=="you"&&!isOpen)toast(m.text,0,true,m.from);if(m.kind==="ask"&&!isOpen&&D)setOpen(true)});
// a question still waiting when the page loads opens the drawer once; closing it afterwards is their call
if(first&&D&&!isOpen&&list.some(function(m){return m.kind==="ask"&&!answerTo(m.id)}))setOpen(true);if(!seen&&isOpen)readAll();updateBadge();first=false}).catch(function(){})}
// The chat keeps its draft on every keystroke, and a reload gives it back with the drawer open.
// The draft is dropped only once the server took the message: a failed send keeps it in the box and in storage.
if(D&&ta)DR.bind(ta,"chatdraft",function(){setTimeout(function(){setOpen(true)},0)});
// the microphone beside the chat box (shared/dictate.js): its words land at the caret and never send themselves
if(D&&ta&&window.NB&&window.NB.dictate)window.NB.dictate.mount(ta);
if(D)form.onsubmit=function(e){e.preventDefault();var sent=ta.value,t=sent.trim(),lk=ta.__mdlive&&ta.__mdlive.box;if(!t)return;function lock(on){ta.disabled=on;if(lk){lk.setAttribute("contenteditable",on?"false":"plaintext-only");if(on)lk.setAttribute("aria-disabled","true");else lk.removeAttribute("aria-disabled");lk.classList.toggle("mdlive-locked",on)}}lock(true);fetch("/live/send?kind=chat&f="+encodeURIComponent(F)+toQ(),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:t}).then(function(r){if(!r.ok)throw new Error(r.status);var now=ta.value;if(now===sent){ta.value="";ta.style.height="";DR.drop("chatdraft")}else if(now.indexOf(sent)===0){ta.value=now.slice(sent.length).replace(/^\\s+/,"");ta.dispatchEvent(new Event("input",{bubbles:true}))}replies()}).catch(function(err){toast("not sent, "+(/^\\d+$/.test(err.message)?"the server refused it ("+err.message+")":"the live server is not answering")+": your message is still in the box",30000)}).then(function(){lock(false);ta.focus()})};
// Skills by "/": a / that starts a word, anywhere in the message, lists the installed skills, filtered as the reader types
${SLASH_JS}
var slash=window.NB.slash.install({load:function(){return fetch("/live/skills",{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){return(j&&j.skills)||[]})},chat:D?{ta:ta,form:form}:null});
if(D)ta.addEventListener("keydown",function(e){if(e.isComposing||e.keyCode===229)return;if(e.key==="Enter"&&!e.shiftKey&&!e.altKey){e.preventDefault();e.stopPropagation();form.requestSubmit?form.requestSubmit():form.onsubmit(e)}});
// Working: what I said I am doing (Live.ts status), else inferred: their message or send is newer than my last reply.
// The inference needs a listener: with nobody listening nothing is reading it, and the dot already says so.
var busyEl=document.getElementById("liveBusy"),status={},gotAt="",FRESH=180000;
function fresh(at){return at&&Date.now()-new Date(at).getTime()<FRESH}
function pick(a){return a[Math.floor(Date.now()/4000)%a.length]}
function working(){var mine="",yours="";list.forEach(function(m){if(m.who==="you")yours=m.at;else mine=m.at});
if(status.text&&fresh(status.at)&&!(mine>status.at))return status.text;
if(on===true&&yours>mine&&fresh(yours))return pick(["reading your message","thinking it over","looking through the board"]);
if(on===true&&gotAt>mine&&fresh(gotAt))return pick(["reading your answers","folding them into the board","rebuilding the board"]);return""}
function showBusy(){var t=working();if(busyEl){busyEl.hidden=!t;busyEl.textContent=t?"Claude is "+t+"…":""}if(tab){tab.classList.toggle("busy",!!t);if(t)tab.title="Claude is "+t}w.classList.toggle("busy",!!t)}
function poll(){fetch("/live/status?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){status=j||{};showBusy()}).catch(function(){})}
poll();setInterval(poll,3000);setInterval(showBusy,1000);
// Taken: what I said I did with each pin and card note, drawn on its mark by the board's runtime.
var lastFx="";function effects(){fetch("/live/taken?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){var s=JSON.stringify(j||{});if(s!==lastFx&&window.brainstormEffects){lastFx=s;window.brainstormEffects(j||{})}}).catch(function(){})}
effects();setInterval(effects,3000);
// A second copy of what they write: every save of the board is pushed to the server a moment later, and a browser
// that lost its copy, or holds an older one, takes the server's on load (the head applies it, no click).
var SD=window.BRAINSTORM_STATE_DELAY!=null?window.BRAINSTORM_STATE_DELAY:1000,stT=0,stJson="";
var stBad=false;
// keepalive lets a push outlive the page, but the fetch spec refuses a keepalive body over 64 KiB (bytes, not characters): only a small state uses it
function pushState(){if(!stJson)return;var j=stJson;stJson="";fetch("/live/state?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:j,keepalive:new TextEncoder().encode(j).length<60000}).then(function(r){if(!r.ok)throw new Error(r.status);stBad=false}).catch(function(e){if(!stBad)toast("server copy not kept, "+(/^\\d+$/.test(e&&e.message)?"the server refused it ("+e.message+")":"the live server is not answering")+": your answers are still saved in this browser");stBad=true})}
// reset returns the post that empties the server's copy: a page reloads once it has landed, or the reload is served the old copy
if(!E){window.brainstormOnReset=function(){clearTimeout(stT);stJson="";return fetch("/live/state?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({savedAt:new Date().toISOString()}),keepalive:true}).catch(function(){})};window.brainstormOnSave=function(json){stJson=json;clearTimeout(stT);stT=setTimeout(pushState,SD)};document.addEventListener("visibilitychange",function(){if(document.hidden){clearTimeout(stT);pushState()}})}
function content(s){return!!(s&&((s.dec&&Object.keys(s.dec).some(function(k){var d=s.dec[k];return d&&(d.pick||d.note||d.edits)}))||(s.pins&&s.pins.length)||(s.orphans&&s.orphans.length)||(s.cur&&Object.keys(s.cur).some(function(k){var c=s.cur[k];return c&&(c.v||String(c.n||"").trim())}))||(s.comment&&String(s.comment).trim())||(s.reply&&Object.keys(s.reply).some(function(k){return String(s.reply[k]).trim()}))||(s.added&&Object.keys(s.added).some(function(k){return s.added[k]&&s.added[k].length}))||reqN(s)>0||(s.other&&String(s.other).trim())||(s.draft&&s.draft.text)))}
// a requirements board, or any template on the threads module: its priorities, statuses, picks and thread entries (pm#46)
function reqN(s){var n=0;["pri","status","pick"].forEach(function(k){if(s[k]&&typeof s[k]==="object")n+=Object.keys(s[k]).length});Object.keys(s.threads||{}).forEach(function(k){var t=s.threads[k];n+=t&&t.entries?t.entries.length:0});return n}
function mine(){try{return JSON.parse(LS.getItem(K)||"null")}catch(e){return null}}
// A browser copy newer than the server's and different from it is pushed at once, with no question asked: it is what they
// did last, and the server keeps every earlier copy in its history. The load itself makes one: the head moves picks to
// new cards and folds a send's record with a fresh savedAt and no push, and a save during load waits a second to push,
// while this runs at once. A restore bar asked here after every rebuild (2026-11-19: "So it will be always !?").
// Server newer was applied in the head; equal needs nothing; a browser copy without content is never pushed from here.
function offer(){if(E)return;fetch("/live/state?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){var sv=j&&j.state,b=mine(),bAt=b&&b.savedAt||"",sAt=sv&&sv.savedAt||j&&j.at||"";
var bare=function(x){var o={};Object.keys(x||{}).sort().forEach(function(k){if(k!=="savedAt")o[k]=x[k]});return JSON.stringify(o)};
if(!content(b)||!(bAt>sAt)||bare(b)===bare(sv))return;clearTimeout(stT);stJson=JSON.stringify(b);pushState()}).catch(function(){})}
offer();
try{if(D&&SS&&SS.getItem(K+":drawer"))setOpen(true)}catch(e){}
// The hover card of a forge link a message carries (demo#751): the server reads it after the message is written, so the
// page asks /live/cards for the cards its messages still miss, on each poll for a few polls after the thread changed.
var cardTries=0;function cardsMissing(){var P=window.NB&&window.NB.linkPreview;if(!P||!P.add||!msgs)return false;var c=P.cards(),a=msgs.querySelectorAll("a[href]");for(var i=0;i<a.length;i++){var k=P.keyOf(a[i].href);if(k&&!c[k])return true}return false}
function moreCards(){if(cardTries<=0)return;if(!cardsMissing()){cardTries=0;return}cardTries--;fetch("/live/cards?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){var P=window.NB&&window.NB.linkPreview;if(P&&P.add)P.add(j)}).catch(function(){})}
replies();setInterval(replies,3000);
// a correction of the reply made by the session (Live.ts correct): into the box, once per correction, never over newer typing
function corrected(){if(E||!window.brainstormReplySet)return;fetch("/live/correct?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(!j||!j.at)return;var seen="";try{seen=SS&&SS.getItem(K+":correct")||""}catch(e){}if(seen===j.at)return;if(window.brainstormReplySet(j.box,j.text,j.original,j.at)===false){console.warn("[niceboard] correction of reply box "+j.box+" made at "+j.at+" not applied: already taken or undone on this board, or older than what was typed since");fetch("/live/correct?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({refused:true,box:Number(j.box),at:j.at})}).catch(function(){})}try{if(SS)SS.setItem(K+":correct",j.at)}catch(e){}}).catch(function(){})}
corrected();setInterval(corrected,3000);
// what was sent from each reply box, under its stub on the board, never older than the latest Send
function sentPoll(){if(!window.brainstormSent)return;fetch("/live/sent?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){window.brainstormSent(j||{})}).catch(function(){})}
sentPoll();setInterval(sentPoll,3000)})()</script>`
  // the first <head> and </head> are the page's own; inlined scripts carry later copies, and the real </body> is the last
  const out = html.replace("<head>", `<head>${head}`).replace("</head>", `${css}</head>`)
  const end = out.lastIndexOf("</body>")
  const page = end < 0 ? out + body : out.slice(0, end) + body + out.slice(end)
  return base === "/live/" ? page : page.replaceAll('fetch("/live/', `fetch(${JSON.stringify(base).slice(0, -1)}`)
}

// shared/dictate.js: the microphone of the drawer's chat and of every Threads reply box; its server half is transcribe.ts
const DICTATE_JS = readFileSync(join(import.meta.dir, "shared/dictate.js"), "utf8").replaceAll("</script", "\\x3C/script")
const ATTACH_JS = readFileSync(join(import.meta.dir, "attach-client.js"), "utf8")
// shared/attachments.js: the one paste, drop, upload and copy-image module, which the drawer's chat and every reply box mount on
// Always inlined ahead of the drawer script, even on a page that carries it already: a board's own runtime is a module script, which runs after every classic script, so the drawer would otherwise find no NB.attachments. The module installs itself once.
const ATTACHMENTS_JS = readFileSync(join(import.meta.dir, "shared/attachments.js"), "utf8").replaceAll("</script", "\\x3C/script")
// references to parts of the board, dragged into the chat (shared/chatref.js)
// shared/chatsearch.js: the quick search of a thread, which the drawer's header mounts
const SEARCH_JS = readFileSync(join(import.meta.dir, "shared/chatsearch.js"), "utf8").replaceAll("</script", "\\x3C/script")
// shared/chatsearch.css: the search field lives in the drawer's header, under its title row, wrapping to a second line; its marks
// keep the theme's ink and tint the accent into the panel, so the text contrast follows each theme (a test checks every theme).
const SEARCH_CSS = readFileSync(join(import.meta.dir, "shared/chatsearch.css"), "utf8")
// shared/seen.js and seen.css: a message stays new until it was seen (the drawer open, the tab visible, the window focused, the message in view, for a second)
const SEEN_JS = readFileSync(join(import.meta.dir, "shared/seen.js"), "utf8").replaceAll("</script", "\\x3C/script")
const SEEN_CSS = readFileSync(join(import.meta.dir, "shared/seen.css"), "utf8")
const CHATREF_JS = readFileSync(join(import.meta.dir, "shared/chatref.js"), "utf8").replaceAll("</script", "\\x3C/script")

/** The chat field's placeholder a board asks for (window.BRAINSTORM_CHAT_HINT, a board-reply's hint), or "". */
export function chatHint(html: string): string {
  const m = html.match(/window\.BRAINSTORM_CHAT_HINT=("(?:[^"\\]|\\.)*")/)?.[1]
  if (!m) return ""
  try { return String(JSON.parse(m)).replace(/[*_`]/g, "").replace(/\s+/g, " ").trim() } catch { return "" }
}
const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
// shared/drafts.js, inlined in the drawer's script: the one helper that keeps a box's draft in localStorage
const DRAFTS_JS = readFileSync(join(import.meta.dir, "shared/drafts.js"), "utf8")
// shared/slash.js, inlined in the drawer's script: the one / completion of every text box on the page, the chat and the popups alike
const SLASH_JS = readFileSync(join(import.meta.dir, "shared/slash.js"), "utf8")
const ZONE_JS = readFileSync(join(import.meta.dir, "zone-math.js"), "utf8")
const ATTACH_CSS = `#liveFiles{display:flex;flex-wrap:wrap;gap:.3rem;padding:.4rem .9rem 0}#liveFiles[hidden]{display:none}.att-chip{display:inline-flex;align-items:center;gap:.3rem;max-width:100%;padding:.15rem .3rem .15rem .6rem;border:1px solid var(--line,#444);border-radius:999px;font-size:.78rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.att-chip button{border:0;background:transparent;color:var(--dim,#999);cursor:pointer;font-size:.95rem;line-height:1}#liveMsgs .att-img{display:block;margin:.4rem 0;cursor:zoom-in;outline:none}#liveMsgs .att-img img{display:block;max-width:100%;max-height:14rem;border-radius:6px;border:1px solid var(--line,#444);background:#fff}#liveMsgs .att-img:focus-visible img{outline:2px solid var(--accent,#c9a227);outline-offset:2px}#liveMsgs .att-file{display:inline-block;margin:.3rem 0;padding:.2rem .6rem;border:1px solid var(--line,#444);border-radius:999px;color:var(--accent,#c9a227);text-decoration:none;font-size:.82rem}#liveSay.att-drop{outline:3px dashed var(--accent,#c9a227);outline-offset:-6px}#liveMsgs .att-zone{display:block;margin:.4rem 0;cursor:zoom-in;outline:none}#liveMsgs .zimg{position:relative;display:inline-block;max-width:100%}#liveMsgs .zimg img{display:block;max-width:100%;max-height:12rem;border-radius:6px;border:1px solid var(--line,#444);background:#fff}#liveMsgs .zimg i{position:absolute;border:2px solid #e5534b;background:rgba(229,83,75,.15);box-sizing:border-box;border-radius:2px}#liveMsgs .ztext{display:block;margin-top:.25rem}#liveMsgs .att-zone:focus-visible .zimg img{outline:2px solid var(--accent,#c9a227);outline-offset:2px}.dv-cam .zimg i{display:none}.dv-zlayer{position:absolute;inset:0;pointer-events:none;z-index:4}.dv-zone{position:absolute;box-sizing:border-box;border:2px solid #e5534b;background:rgba(229,83,75,.12);border-radius:2px;pointer-events:none}.dv-zone[data-i]{pointer-events:auto;cursor:pointer;border-style:dashed}.dv-zone.sent{border-color:#d29922;background:rgba(210,153,34,.12)}.dv-zone.drawing{border-style:dashed}.dv-zone b{position:absolute;top:-.75rem;left:-.75rem;min-width:1.4rem;height:1.4rem;border-radius:999px;display:grid;place-items:center;background:#e5534b;color:#fff;font:700 .75rem/1 system-ui,sans-serif}.dv-zone.sent b{background:#d29922;color:#111}.dv-zcap{position:absolute;inset:0;z-index:6;cursor:crosshair}.dv-zbox{position:absolute;z-index:7;width:300px;padding:.5rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--accent,#c9a227);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.45)}.dv-zbox textarea{width:100%;box-sizing:border-box;font:inherit;background:transparent;color:inherit;border:1px solid var(--line,#444);border-radius:4px;padding:.3rem}.dv-zbox .zb{display:flex;gap:.4rem;margin-top:.4rem}.dv-zbox button{font:600 .8rem system-ui,sans-serif;padding:.25rem .6rem;border:1px solid var(--line,#444);border-radius:999px;background:transparent;color:inherit;cursor:pointer}.dv-zbox .zsave{border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}.dv-zbtn.on{background:var(--accent,#c9a227);color:#111}.dv-zsend{border-color:var(--accent,#c9a227)!important;color:var(--accent,#c9a227)}.dv-zone em{position:absolute;top:-.75rem;left:1rem;padding:0 .4rem;border-radius:999px;background:#e5534b;color:#fff;font:600 .72rem/1.4rem system-ui,sans-serif;font-style:normal;white-space:nowrap}.dv-zone.sent em{background:#d29922;color:#111}.dv-zbox .zlab{width:100%;box-sizing:border-box;margin-bottom:.35rem;font:inherit;background:transparent;color:inherit;border:1px solid var(--line,#444);border-radius:4px;padding:.25rem .3rem}#liveMsgs .zlabel{display:inline-block;margin-bottom:.25rem;padding:0 .5rem;border-radius:999px;background:#e5534b;color:#fff;font:600 .72rem/1.5 system-ui,sans-serif}.dv.dv-att{z-index:415}.att-chip.att-text{cursor:pointer;border-style:dashed}.att-chip.att-text::before{content:"\\2261";margin-right:.1rem;color:var(--accent,#c9a227);font-weight:700}#livePeek{margin:.3rem .9rem .1rem;padding:.4rem .5rem;max-height:14rem;overflow:auto;border:1px solid var(--line,#444);border-radius:6px;font:.74rem/1.4 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word;color:var(--ink,#eee)}#livePeek[hidden]{display:none}#liveMsgs .att-ptw{display:block;margin:.3rem 0}#liveMsgs .att-pt{display:inline-block;padding:.2rem .6rem;border:1px dashed var(--line,#444);border-radius:999px;background:transparent;color:var(--accent,#c9a227);font:inherit;font-size:.82rem;cursor:pointer}#liveMsgs .att-pt::before{content:"\\25B8 "}#liveMsgs .att-pt[aria-expanded="true"]::before{content:"\\25BE "}#liveMsgs .att-pt-body{margin:.3rem 0 0;padding:.4rem .5rem;max-height:16rem;overflow:auto;border:1px solid var(--line,#444);border-radius:6px;font:.74rem/1.4 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word}#liveMsgs .att-pt-body[hidden]{display:none}.att-chip.ref-chip{border-color:var(--accent,#c9a227);color:var(--ink,#eee)}.att-chip.ref-chip::before{content:"#";color:var(--accent,#c9a227);font-weight:700}#liveSay.ref-drop{outline:3px dashed var(--accent,#c9a227);outline-offset:-6px}.nb-grip{position:fixed;z-index:400;width:1.25rem;height:1.5rem;padding:0;display:grid;place-items:center;border:1px solid var(--line,#555);border-radius:4px;background:var(--panel,#1b1b1b);color:var(--dim,#999);font:700 .85rem/1 system-ui,sans-serif;cursor:grab;opacity:.75}.nb-grip[hidden]{display:none}.nb-grip:hover{opacity:1;color:var(--accent,#c9a227);border-color:var(--accent,#c9a227)}.nb-grip:active{cursor:grabbing}body.nb-dragging #liveTab{outline:3px dashed var(--accent,#c9a227);outline-offset:2px}`

/** Every board page under dir, at its top and one folder down, as paths relative to dir. */
export function listBoards(dir: string): string[] {
  const page = (f: string) => f.endsWith(".html") && !f.endsWith(".plain.html")
  const out: string[] = []
  for (const e of readdirSync(dir).sort()) {
    if (e.startsWith(".")) continue
    const p = join(dir, e)
    try {
      if (statSync(p).isDirectory()) {
        if (!boardFolder(dir, e)) continue
        for (const f of readdirSync(p).sort()) if (page(f) && statSync(join(p, f)).isFile() && realInside(dir, join(p, f))) out.push(`${e}/${f}`)
      }
      else if (page(e)) out.push(e)
    } catch {}
  }
  return out
}

function index(dir: string, port: number): string {
  return indexPage(dir, port, listBoards(dir))
}

export function event(dir: string, e: Record<string, unknown>) {
  mkdirSync(liveDir(dir), { recursive: true })
  appendFileSync(eventsFile(dir), JSON.stringify({ at: new Date().toISOString(), time: now(), ...e }) + "\n")
}

// ── Questions asked in the drawer ────────────────────────────────────────────────────────────
//
// The reader can answer questions on the board itself, presented well. A question a session would put to them in the terminal goes into the board's drawer
// instead, as a card with its options; their answer is written next to the conversation and comes back
// on the tail as one ANSWER event, so a session waiting on it reads it the way it reads a CHAT.

export type AskOption = { label: string; description?: string }
export type Ask = { id: string; header: string; question: string; options: AskOption[]; multi?: boolean }
export type AnswerBody = { id: string; picks: string[]; other?: string }

/**
 * The round a board's chat belongs to, from the head of its source (`<board>.md` beside the page): `round:` when
 * set, else a PR board's `head:`, else null (one history for the board's whole life). The head is the block
 * between a first line `---` and the next line that is `---`, possibly empty; a `head:` in the body never counts.
 * A value in matching quotes is read without them.
 */
export function chatRound(home: string, s: string): string | null {
  let src = ""
  try { src = readFileSync(join(home, `${s}.md`), "utf8") } catch { return null }
  const fm = /^---[ \t]*\r?\n((?:.*\r?\n)*?)---[ \t]*(?:\r?\n|$)/.exec(src)?.[1]
  if (fm === undefined) return null
  const field = (k: string) => {
    const v = new RegExp(`^${k}:[ \\t]*(\\S.*?)[ \\t]*\\r?$`, "m").exec(fm)?.[1]
    return v === undefined ? null : v.replace(/^(["'])(.*)\1$/, "$2")
  }
  return field("round") ?? field("head")
}

/**
 * The one path to a board's drawer chat, for every reader and writer (#435). The board's chat lives in
 * `<board>.replies.jsonl` beside the page, and `<board>.replies.round` records the round it belongs to, empty
 * for a source that names none. When the board's round differs from the recorded one, the old history moves to
 * `<board>.replies.<until>.jsonl` (its last message's time), never deleted, and the drawer opens on an empty
 * chat. A board with history and no record at all adopts the current round and keeps its history: which round
 * that history belongs to cannot be known, and hiding a live round's chat costs more than showing an old one.
 * The server's poll and a `say` can see the same change at once, so the move holds `<board>.replies.lock`
 * (created exclusively, taken over when older than ten seconds) and checks the record again under it.
 */
export function repliesPath(home: string, board: string): string {
  const s = stem(board), p = join(home, `${s}.replies.jsonl`), mark = join(home, `${s}.replies.round`)
  const round = chatRound(home, s) ?? ""
  const recorded = () => { try { return readFileSync(mark, "utf8").trim() } catch { return null } }
  const was = recorded()
  if (was === round) return p
  const lock = join(home, `${s}.replies.lock`)
  let fd: number
  try { fd = openSync(lock, "wx") } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    try { if (Date.now() - statSync(lock).mtimeMs < 10_000) return p; rmSync(lock, { force: true }); fd = openSync(lock, "wx") } catch { return p }
  }
  try {
    const now = recorded()
    if (now === round) return p
    if (now !== null && existsSync(p) && statSync(p).size > 0) {
      let until = ""
      try { until = String(JSON.parse(readFileSync(p, "utf8").trim().split("\n").pop() ?? "{}").at ?? "") } catch {}
      if (!/^\d{4}-\d\d-\d\dT/.test(until)) until = new Date(statSync(p).mtimeMs).toISOString()
      const tag = until.replace(/\.\d+Z$/, "Z").replace(/:/g, "-")
      // the archive's name is taken by a hard link, which fails rather than replaces: an archive is never overwritten
      for (let n = 1; ; n++) {
        const a = join(home, `${s}.replies.${tag}${n === 1 ? "" : `-${n}`}.jsonl`)
        try { linkSync(p, a); break } catch (e) {
          const code = (e as NodeJS.ErrnoException).code
          if (code === "ENOENT") break
          if (code !== "EEXIST") throw e
        }
      }
      rmSync(p, { force: true })
    }
    writeFileSync(mark, round + "\n")
    return p
  } finally { closeSync(fd); rmSync(lock, { force: true }) }
}

const repliesFile = (dir: string, board: string) => repliesPath(boardHome(dir, board), board)
function repliesOf(dir: string, board: string): Record<string, unknown>[] {
  const p = repliesFile(dir, board), out: Record<string, unknown>[] = []
  if (existsSync(p)) for (const l of readFileSync(p, "utf8").split("\n").filter(Boolean)) { try { out.push(JSON.parse(l)) } catch {} }
  return out
}

/** Why an ask is refused, or null: the card has to fit the drawer and be answerable. */
export function askError(a: Partial<Ask>): string | null {
  const str = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max
  if (!str(a.header, 40)) return "a header of 1 to 40 characters is required (the chip above the question)"
  if (!str(a.question, 1000)) return "a question of 1 to 1000 characters is required"
  const o = a.options
  if (!Array.isArray(o) || o.length < 2 || o.length > 4) return "2 to 4 options are required"
  if (o.some((x) => !x || !str(x.label, 80) || (x.description !== undefined && (typeof x.description !== "string" || x.description.length > 300)))) return "each option needs a label of 1 to 80 characters and at most 300 characters of description"
  if (new Set(o.map((x) => x.label.trim())).size !== o.length) return "option labels must differ"
  return null
}

/**
 * Who asks, for an `ask` given no --as: the label of the tail this same session runs on that board (a listener of the board's folder
 * or of a folder above it, whose short session id is this session's), so the reader's answer goes back to the agent that asked and not to every
 * tail. Undefined when no such tail listens, or when the session runs tails under two labels there: the ask is then for all, as before.
 */
export function askerOf(dir: string, board: string, session: string, now = Date.now()): string | undefined {
  const s = session.slice(0, 8)
  if (!s) return undefined
  const b = basename(board), labels = new Set<string>()
  for (let d = resolve(dir), i = 0; i < 8; i++) {
    for (const l of listeners(d, now, b)) if (l.session === s) labels.add(l.label)
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return labels.size === 1 ? [...labels][0] : undefined
}

/** Put a question in the board's drawer; the page draws it as a card. `from` is the asking agent's tail label: the card names it, and the reader's answer goes to that agent alone. */
export function askOn(dir: string, board: string, a: Omit<Ask, "id"> & { id?: string; from?: string }): Ask {
  const bad = askError(a)
  if (bad) throw new Error(bad)
  const ask: Ask = { id: a.id ?? `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, header: a.header.trim(), question: a.question.trim(), options: a.options.map((o) => ({ label: o.label.trim(), ...(o.description ? { description: o.description.trim() } : {}) })), ...(a.multi ? { multi: true } : {}) }
  const from = a.from ? recipient(a.from) : ""
  const by = from && from !== "all" ? from : ""
  appendFileSync(repliesFile(dir, board), JSON.stringify({ at: new Date().toISOString(), time: now(), who: by || "Claude", ...(by ? { from: by } : {}), kind: "ask", text: ask.question, ...ask }) + "\n")
  return ask
}

/** The reader's answer to a question, checked against it: picks among its options, one only unless it allows several, or the reader's own words, never twice. */
export function answerOn(dir: string, board: string, body: unknown): { ok: true; answer: AnswerBody } | { ok: false; status: number; error: string } {
  const b = (body ?? {}) as Partial<AnswerBody>
  if (typeof b.id !== "string" || !b.id) return { ok: false, status: 400, error: "no question id" }
  const all = repliesOf(dir, board)
  const ask = all.find((m) => m.kind === "ask" && m.id === b.id) as (Ask & Record<string, unknown>) | undefined
  if (!ask) return { ok: false, status: 404, error: "no such question" }
  if (answerOf(dir, board, b.id)) return { ok: false, status: 409, error: "already answered" }
  const labels = new Set(ask.options.map((o) => o.label))
  const picks = Array.isArray(b.picks) ? b.picks.filter((x): x is string => typeof x === "string") : []
  if (picks.some((x) => !labels.has(x))) return { ok: false, status: 400, error: "a pick is not one of the options" }
  if (!ask.multi && picks.length > 1) return { ok: false, status: 400, error: "this question takes one pick" }
  const other = typeof b.other === "string" ? b.other.trim().slice(0, 5000) : ""
  if (!picks.length && !other) return { ok: false, status: 400, error: "pick an option or write an answer" }
  const at = new Date().toISOString()
  const text = [picks.join(" | "), other].filter(Boolean).join(" · ")
  // signed like the reader's chat messages, so a line a session wrote into the file never passes for the reader's answer
  const rec = { at, time: now(), board: basename(board), folder: folderOf(dir, board), ask: askDigest(ask), who: "you", kind: "answer", id: b.id, picks, ...(other ? { other } : {}), text }
  appendFileSync(repliesFile(dir, board), JSON.stringify({ ...rec, sig: signAnswer(rec) }) + "\n")
  // the answer goes to the agent that asked, when it asked under its label; otherwise to every tail, as before
  event(dir, { kind: "ANSWER", board: basename(board), id: b.id, picks, ...(other ? { other } : {}), sent: at, ...(typeof ask.from === "string" && ask.from ? { to: ask.from } : {}) })
  return { ok: true, answer: { id: b.id, picks, ...(other ? { other } : {}) } }
}

// ── Reactions in the drawer ──────────────────────────────────────────────────────────────────
//
// Asked for on 2026-11-15: a reaction in the drawer chat, then a formal set kept open (2026-11-23: ✅ Go first and every reaction one click away, no + menu). A reaction on one of my messages says
// it was read without a word typed, and the set is a protocol (shared/reactions.ts: each one's meaning, what the
// session owes it). It is kept in the conversation's history as a `react` entry carrying its label and whether a reply
// is owed (the latest by its signed time, for a message and an emoji, says whether it is on), never as a chat message, and reaches the tail
// as one REACT line. A ✅ Go means "execute what the message proposed", so it is a permission channel: the line is signed over the digest
// of the message it is on (`msgDigest`), and no reader takes its label or excerpt from the line itself.

export type ReactBody = { to: string; emoji: string; on: boolean }

/** Their reaction to one of my messages, or its removal (`on: false`): one of the protocol's, on a message of mine that exists. */
export function reactOn(dir: string, board: string, body: unknown): { ok: true; react: ReactBody } | { ok: false; status: number; error: string } {
  const b = (body ?? {}) as Partial<ReactBody>
  if (typeof b.to !== "string" || !b.to) return { ok: false, status: 400, error: "no message" }
  const r = reactionOf(b.emoji)
  if (typeof b.emoji !== "string" || !r) return { ok: false, status: 400, error: "not one of the reactions" }
  const on = b.on !== false
  const ms = reactTargets(repliesOf(dir, board), b.to)
  if (!ms.length) return { ok: false, status: 404, error: "no such message" }
  const m = ms[0], msg = msgDigest(m)
  // two messages of mine under one time with different words: a reaction could not say which one it approves
  if (ms.some((x) => msgDigest(x) !== msg)) return { ok: false, status: 409, error: "two messages share that time" }
  const at = new Date().toISOString()
  let folder: string
  try { folder = realpathSync(dir) } catch { folder = resolve(dir) }
  // signed over the digest of the message it is on, so it approves those words and no others; label, toTime and excerpt are kept on the
  // line for a human reading the file, and every reader takes them from the protocol and the verified message instead
  const sig = signReact({ at, who: "you", to: b.to, msg, emoji: b.emoji, on, board: basename(board), folder })
  appendFileSync(repliesFile(dir, board), JSON.stringify({ at, time: now(), who: "you", kind: "react", to: b.to, msg, emoji: b.emoji, label: r.label, on, board: basename(board), folder, sig, owed: on && r.owed, toTime: String(m.time ?? ""), excerpt: excerptOf(m.text), text: "" }) + "\n")
  // `to` here is the message reacted to, as it always was; the agent that wrote it, when it signed under a label, is `for`
  event(dir, { kind: "REACT", board: basename(board), emoji: b.emoji, label: r.label, on, to: b.to, toTime: String(m.time ?? ""), excerpt: excerptOf(m.text), sent: at, ...(typeof m.from === "string" && m.from ? { for: m.from } : {}) })
  return { ok: true, react: { to: b.to, emoji: b.emoji, on } }
}

/** The tail's line for one reaction: `REACT 23:20:01 x.html ✅ Go on 22:49:15 "Here is my answer."`, UNREACT when taken back. */
export function reactLine(e: { time?: unknown; board?: unknown; emoji?: unknown; label?: unknown; on?: unknown; toTime?: unknown; excerpt?: unknown }): string {
  const clean = (v: unknown) => String(v ?? "").replace(/[\r\n]+/g, " ")
  const label = clean(e.label ?? reactionOf(e.emoji)?.label ?? "")
  return `${e.on === false ? "UNREACT" : "REACT"} ${clean(e.time)} ${clean(e.board)} ${clean(e.emoji)}${label ? ` ${label}` : ""} on ${clean(e.toTime)} "${clean(e.excerpt)}"`
}

/**
 * Past this many UTF-16 units a MORE line goes on in `MORE ↪ <rest>` lines. The watcher cuts each line at 500 units, before
 * escaping, and trims trailing whitespace (measured in the review of #909), so a piece plus its prefix stays well under 500.
 */
export const MORE_WIDTH = 300

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const isBlank = (g: string) => /^\s+$/.test(g)

/**
 * One line of a message as the tail prints it: `MORE <line>`, broken past MORE_WIDTH units into `MORE ↪ <rest>` lines.
 * Pieces are whole graphemes, so a surrogate pair or an emoji sequence is never split. A piece breaks before the first
 * whitespace of the last run that fits, so it never ends in whitespace the watcher would trim; joining each ↪ piece to the
 * line above as is gives the line back. Inside a word only when the piece has no whitespace at all.
 */
export function moreLines(line: string): string[] {
  if (line.length <= MORE_WIDTH) return [`MORE ${line}`]
  const gs = Array.from(graphemes.segment(line), (s) => s.segment)
  const pieces: string[] = []
  let at = 0
  while (at < gs.length) {
    // the graphemes that fit the budget from `at`; always at least one, so a piece always advances
    let end = at, units = 0
    while (end < gs.length && (end === at || units + gs[end]!.length <= MORE_WIDTH)) units += gs[end++]!.length
    if (end < gs.length) {
      // break before a whitespace stretch that starts inside the piece (a break at `end` itself is one too), at that stretch's first
      let s = end
      while (s > at && !isBlank(gs[s]!)) s -= 1
      while (s > at && isBlank(gs[s - 1]!)) s -= 1
      if (s > at) end = s
    }
    pieces.push(gs.slice(at, end).join(""))
    at = end
  }
  return pieces.map((p, i) => (i ? `MORE ↪ ${p}` : `MORE ${p}`))
}

/** The tail's lines for one answer: a head line, then what they picked and their own words. `to` is the agent that asked, when it asked under a label. */
export function answerLines(time: string, board: string, a: { id: string; picks?: string[]; other?: string }, to?: unknown): string[] {
  const body = [`picked: ${(a.picks ?? []).join(" | ") || "(none)"}`, ...(a.other ? a.other.split("\n").map((l, i) => (i ? l : `other: ${l}`)) : [])]
  return [`ANSWER ${time} ${board} ${a.id} ${body.length} lines${toField(to)}`, ...body.flatMap(moreLines)]
}

/** The folder a board lives in, as the answer's signature names it: the same board name in another folder is another board. */
function folderOf(dir: string, board: string): string {
  const h = resolve(boardHome(dir, board))
  try { return realpathSync(h) } catch { return h }
}

/** Whether one answer line of a board's replies is the reader's answer to the question asked there: signed, of this board and folder, and of every question that bears its id. */
function answerHolds(rows: Record<string, unknown>[], r: Record<string, unknown>, dir: string, board: string, secret: string): boolean {
  if (r.kind !== "answer" || r.board !== basename(board) || r.folder !== folderOf(dir, board)) return false
  const asks = rows.filter((m) => m.kind === "ask" && m.id === r.id)
  // a question put under the same id later is another question: the answer then answers neither
  return asks.length > 0 && asks.every((m) => askDigest(m) === r.ask) && verifyAnswer(r, secret)
}

/** The answer to one question, once it is there and verified; with no secret on the machine nothing verifies, and none is made. */
export function answerOf(dir: string, board: string, id: string): (AnswerBody & { time: string }) | null {
  const secret = readDrawerSecret()
  if (!secret) return null
  const rows = repliesOf(dir, board)
  const m = rows.find((r) => r.id === id && answerHolds(rows, r, dir, board, secret))
  return m ? { id, picks: (m.picks as string[]) ?? [], ...(m.other ? { other: String(m.other) } : {}), time: String(m.time ?? "") } : null
}

/** A send repeated with the same text inside this window is dropped as the same send. */
export const DEDUPE_MS = 5000

// ------------------------------------------------------------------------------------- hover cards of drawer links

/** One forge call of the drawer's reader is given up after this long: the card is a nicety, never worth a stuck process. */
export const CARD_TIMEOUT_MS = 8_000
/** At most this many links of one message are read; a thread's cards are looked up for at most `CARD_LINKS_MAX` links. */
const CARD_URLS_MAX = 20, CARD_LINKS_MAX = 200

/** What a test swaps: the cache and forge `/live/cards` reads through, and the environment the detached reader starts in. */
export const liveCards: { opts: GatherOptions; env: NodeJS.ProcessEnv } = { opts: {}, env: process.env }

/**
 * Starts `Live.ts cards` on the forge links of a message just written, detached, so neither `say` nor the server waits on gh
 * (demo#751). Nothing starts for a message without a forge link, or when previews are off (`NODE_ENV=test`,
 * `NICEBOARD_NO_PREVIEWS=1`). Returns whether a reader started; a failure to start one only costs the card.
 */
export function readCardsLater(text: string, env = liveCards.env): boolean {
  const urls = forgeUrlsIn(text).slice(0, CARD_URLS_MAX)
  if (!urls.length || previewsOff(env)) return false
  try {
    spawn(process.execPath, [join(import.meta.dir, "Live.ts"), "cards", ...urls], { detached: true, stdio: "ignore", env }).unref()
    return true
  } catch { return false }
}

/** The cards the cache holds for the forge links of a board's conversation; never asks a forge, never throws. */
export function drawerCards(dir: string, board: string): Record<string, Preview> {
  const p = repliesPath(dir, board)
  let raw = ""
  try { raw = existsSync(p) ? readFileSync(p, "utf8") : "" } catch { return {} }
  const texts: string[] = []
  for (const l of raw.split("\n")) { if (!l) continue; try { const r = JSON.parse(l); if (typeof r?.text === "string") texts.push(r.text) } catch { /* a damaged line has no links */ } }
  const refs = forgeUrlsIn(texts.join("\n")).slice(0, CARD_LINKS_MAX).map(previewRef).filter((r): r is Ref => !!r)
  return gatherPreviews(refs, { warn: () => {}, ...liveCards.opts, cacheOnly: true })
}

/** The newest send of a board a tail has drained, as the page's receipt; empty when none. With a recipient label, the newest that a tail of that label drained. */
export function receivedAt(dir: string, board: string, to?: string | null): string {
  try { return readFileSync(receiptFile(dir, board, to), "utf8").trim() } catch { return "" }
}
// One small file per board, and one per board and recipient label: tails draining at the same moment never overwrite each other's receipt.
const receiptFile = (dir: string, board: string, to?: string | null) => {
  const r = to == null ? "all" : recipient(to)
  return join(liveDir(dir), "received", r === "all" ? `${basename(board)}.at` : `${basename(board)}@${labelSlug(r)}.at`)
}

/** What I said I did with each pin and card note they sent, keyed as the page keys them: `p:<pin id>` or `d:<the card's question>`. */
export type Taken = Record<string, { at: string; text: string }>
const takenFile = (dir: string, board: string) => join(boardHome(dir, board), `${stem(board)}.taken.json`)
export function takenOf(dir: string, board: string): Taken {
  try { const t = JSON.parse(readFileSync(takenFile(dir, board), "utf8")); return t && typeof t === "object" && !Array.isArray(t) ? t : {} } catch { return {} }
}

/** Record (or, with no text, clear) what I did with one item. A card is named `d<N>` as in the send and stored by its question, so a rebuild that renumbers the cards keeps the mark on the right one. */
export function markTaken(dir: string, board: string, id: string, text: string): string {
  let key: string
  if (/^d\d+$/.test(id)) {
    const html = readFileSync(join(boardHome(dir, board), `${stem(board)}.html`), "utf8")
    const card = cards(html).find((c) => c.id === id.slice(1))
    if (!card) throw new Error(`no card ${id} on ${board}`)
    key = `d:${card.q.replace(/\s+/g, " ")}`
  } else if (/^p[0-9a-z]+$/.test(id)) key = `p:${id}`
  else if (/^f\d+$/.test(id)) key = `f:${id}`
  else throw new Error(`"${id}" is neither a pin id (p...), a card (d<N>) nor a PR board finding (f<N>)`)
  const all = takenOf(dir, board), f = takenFile(dir, board), tmp = `${f}.tmp`
  if (text) all[key] = { at: new Date().toISOString(), text: text.slice(0, 500) }
  else delete all[key]
  writeFileSync(tmp, JSON.stringify(all))
  renameSync(tmp, f)
  return key
}

/** The safety net under their writing: the board state the page last pushed, and a timestamped history of every change. */
export const STATE_MAX = 1_000_000
const HISTORY_MAX = 8_000_000
const HISTORY_KEEP_MS = 7 * 24 * 3600 * 1000
const HISTORY_FLOOR = 20
const stateFile = (dir: string, board: string) => join(boardHome(dir, board), `${stem(board)}.state.json`)
/**
 * A board's state under every name the compiler has given it. At 19:51 on 2026-10-22 a rebuild moved a served
 * board from `x.html` to `x.board.html` (the plain page took `x.html`), and the state filed under `x` became
 * invisible to the board now at `x.board`. Both names are one board: a read takes the newest copy of the two.
 */
const stateNames = (board: string) => { const b = stem(board).replace(/\.board$/, ""); return [b, `${b}.board`] }
const historyFile = (dir: string, board: string) => join(boardHome(dir, board), `${stem(board)}.state-history.jsonl`)
export type Snapshot = { at: string; state: Record<string, any> }

export function stateOf(dir: string, board: string, at?: string): Snapshot | null {
  try {
    let found: Snapshot | null = null
    for (const n of stateNames(board)) {
      if (!at) { try { const e = JSON.parse(readFileSync(join(boardHome(dir, n), `${n}.state.json`), "utf8")); if (!found || e.at > found.at) found = e } catch {} continue }
      try { for (const l of readFileSync(join(boardHome(dir, n), `${n}.state-history.jsonl`), "utf8").split("\n").filter(Boolean)) { try { const e = JSON.parse(l); if (e.at <= at && (!found || e.at >= found.at)) found = e } catch {} } } catch {}
    }
    return found
  } catch { return null }
}

/** Keep a pushed state; false when it is not a JSON object. A state equal to the latest adds nothing. */
export function saveState(dir: string, board: string, body: string): boolean {
  let state: unknown
  try { state = JSON.parse(body) } catch { return false }
  if (!state || typeof state !== "object" || Array.isArray(state)) return false
  // savedAt changes with every save, so it cannot count when asking whether anything else changed
  const bare = (x: any) => { const { savedAt: _s, ...rest } = x ?? {}; return JSON.stringify(rest) }
  const last = stateOf(dir, board)
  if (last && bare(last.state) === bare(state)) return true
  const snap = { at: new Date().toISOString(), state }, f = stateFile(dir, board), tmp = `${f}.${process.pid}.tmp`, h = historyFile(dir, board)
  writeFileSync(tmp, JSON.stringify(snap))
  renameSync(tmp, f)
  appendFileSync(h, JSON.stringify(snap) + "\n")
  try {
    if (statSync(h).size > HISTORY_MAX) {
      // trimmed by age: every snapshot of the last 7 days and the last 20 whatever their age stay; only past twice the cap, in bytes, do the oldest of those go
      const all = readFileSync(h, "utf8").split("\n").filter(Boolean), cut = new Date(Date.now() - HISTORY_KEEP_MS).toISOString()
      const recent = (l: string) => { try { return JSON.parse(l).at >= cut } catch { return false } }
      // the last 20 snapshots stay whatever their age, so a reset after a quiet week cannot leave only the empty one
      const keep = all.filter((l, i) => i >= all.length - HISTORY_FLOOR || recent(l))
      let total = keep.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)
      while (keep.length > HISTORY_FLOOR && total > 2 * HISTORY_MAX) total -= Buffer.byteLength(keep.shift()!) + 1
      writeFileSync(h, keep.join("\n") + "\n")
    }
  } catch {}
  return true
}

/** What was sent from each reply box, the latest Send per box: what the board shows under that box's stub. */
const sentFile = (dir: string, board: string) => join(boardHome(dir, board), `${stem(board)}.sent.json`)
export type SentAtt = { name: string; type: string; src: string; size?: number; marker?: string }
export type Sent = Record<string, { at?: string; to: string; text: string; atts?: SentAtt[]; correctedAt?: string; touches?: string }>
export function sentOf(dir: string, board: string): Sent {
  try { return JSON.parse(readFileSync(sentFile(dir, board), "utf8")) as Sent } catch { return {} }
}
/** Keep the boxes a Send carried, each only if its Send is not older than the one already kept. */
export function keepSent(dir: string, board: string, at: string, replies: Record<string, { to?: unknown; text?: unknown; atts?: unknown }>): Sent {
  const all = sentOf(dir, board)
  for (const [k, r] of Object.entries(replies ?? {})) {
    // the attachments a reply carried: only files of this board's attachments folder, by name, never a path elsewhere
    const atts: SentAtt[] = (Array.isArray(r?.atts) ? r.atts : []).slice(0, 50).flatMap((a: any) =>
      a && typeof a.name === "string" && typeof a.src === "string" && /^attachments\/[A-Za-z0-9._-]{1,200}$/.test(a.src)
        ? [{ name: a.name.slice(0, 300), type: typeof a.type === "string" ? a.type.slice(0, 100) : "", src: a.src, ...(typeof a.size === "number" ? { size: a.size } : {}), ...(typeof a.marker === "string" && MARKER.test(a.marker) ? { marker: a.marker } : {}) }]
        : [])
    if (!/^\d+$/.test(k) || typeof r?.text !== "string" || (!r.text.trim() && !atts.length)) continue
    if (all[k]?.at && all[k]!.at! > at) continue
    all[k] = { at, to: typeof r.to === "string" ? r.to : "", text: r.text.slice(0, 100_000), ...(atts.length ? { atts } : {}) }
  }
  const f = sentFile(dir, board), tmp = `${f}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(all)); renameSync(tmp, f)
  return all
}

/** The note an open page reads at /live/correct: the last correction put into a reply box. */
const correctFile = (dir: string, board: string) => join(boardHome(dir, board), `${stem(board)}.correct.json`)
export type Correction = { at: string; box: number; text: string; original: string }

/**
 * Put a corrected text into a facts board's reply box (`board-reply`, numbered from 1 in page order): the board's
 * stored state takes it, so the page loads it, and the note at /live/correct hands it to a page already open. The
 * text before the correction stays in `replyOriginal`, and the page offers it back as one undo. Only written text is
 * corrected: a box a Send emptied is corrected from its sent copy, and a box never written in, or one the board does
 * not have, is refused.
 */
export function correctReply(dir: string, board: string, box: number, text: string, touches = ""): { box: number; original: string } {
  const page = boardFile(dir, board)
  const html = page ? readFileSync(page, "utf8") : ""
  if (!new RegExp(`<div class="reply" data-r="${box}"[ >]`).test(html)) throw new Error(`${board} has no reply box ${box}`)
  const snap = stateOf(dir, board), state = (snap?.state ?? {}) as Record<string, any>
  // a box keeps its text through a Send; one an older board emptied is corrected from what it sent, and takes the corrected text back
  const kept = state.reply?.[String(box)]
  const original = typeof kept === "string" && kept.trim() ? kept : sentOf(dir, board)[String(box)]?.text
  if (typeof original !== "string" || !original.trim()) throw new Error(`reply box ${box} of ${board} holds nothing yet: there is nothing written to correct`)
  const at = new Date().toISOString()
  // a text the last Send carried unchanged stays delivered once corrected: the session made the correction, so the board's next
  // Send names the reply "unchanged" instead of carrying it again (BoardRuntime.js, replySent)
  const sentMark = state.replySent?.[String(box)]
  const replySent = sentMark && typeof sentMark.text === "string" && sentMark.text.trimEnd() === original.trimEnd() ? { ...state.replySent, [String(box)]: { ...sentMark, text } } : state.replySent
  const next = { ...state, reply: { ...state.reply, [String(box)]: text }, replyOriginal: { ...(state.replyOriginal ?? {}), [String(box)]: original }, ...(replySent ? { replySent } : {}), savedAt: at }
  saveState(dir, board, JSON.stringify(next))
  const f = correctFile(dir, board), tmp = `${f}.tmp`
  writeFileSync(tmp, JSON.stringify({ at, box, text, original } satisfies Correction))
  renameSync(tmp, f)
  // what the board shows as sent from this box becomes the corrected text, with the touches named
  const sent = sentOf(dir, board), prev = sent[String(box)]
  // a box never sent keeps no send time: the board then heads it "corrected", never "sent"
  sent[String(box)] = { ...(prev?.at ? { at: prev.at } : {}), to: prev?.to ?? "", text, correctedAt: at, ...(touches ? { touches } : {}) }
  const sf = sentFile(dir, board), st2 = `${sf}.${process.pid}.tmp`
  writeFileSync(st2, JSON.stringify(sent)); renameSync(st2, sf)
  return { box, original }
}

/** A stored state in the export format "copy my answers" produces, built from the compiled board's cards, so words can be recovered without the browser. */
export function exportState(html: string, snap: Snapshot): string {
  const st = snap.state, flat = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim()
  // the page's own rules (BoardRuntime.js noteOf, noteTail; shared/pins.js tail): a note that holds a fenced block keeps its lines, and one
  // that begins with a fence leaves it on a line of its own, because a fence only opens at the start of a line
  const noteOf = (x: unknown) => { const t = String(x ?? "").replace(/​/g, "").replace(/\r\n?/g, "\n"); return /^[ \t]*(```|~~~)/m.test(t) ? t.replace(/^\n+|\s+$/g, "") : flat(x) }
  const tailOf = (t: string, pad: string) => (/^[ \t]*(```|~~~)/.test(t) ? `\n${pad}` : " ") + t.replace(/\n/g, `\n${pad}`)
  const taken = (st.taken ?? {}) as Record<string, string>
  const out = [`## My answers (recovered from the server copy of ${snap.at})`, ""]
  const open: string[] = []
  // a decided card never leaves and is never left open (Format.md § Decided cards), whatever the stored state still holds for it
  for (const c of cards(html).filter((c) => !c.decided)) {
    const d = st.dec?.[c.id] ?? {}, note = noteOf(d.note)
    const edits = Object.entries((d.edits ?? {}) as Record<string, unknown>).map(([k, v]) => `\n  - Edit ${k}: ${JSON.stringify(String(v).replace(/\r\n?/g, "\n"))}`).join("")
    if (!d.pick && !note && !edits) { open.push(c.id); continue }
    out.push(`- **${c.id}. ${c.q}** ${d.pick || "(no pick)"}${note ? `\n  - Note (refines or overrides the pick):${tailOf(note, "    ")}${taken[`d:${c.q}`] === note ? " (marked taken)" : ""}` : ""}${edits}`)
  }
  if (open.length) out.push(`- Left open: ${open.join(", ")}`)
  const added = Object.values(st.added ?? {}).flat().map((i: any) => {
    const t = flat(i.md ?? String(i.html ?? "").replace(/<[^>]+>/g, " "))
    // the kinds are the compiler's own; anything else counts as an idea, which writes no prefix
    return t && (STICKY_KINDS as readonly string[]).includes(i.kind) && i.kind !== "idea" ? `(${i.kind}) ${t}` : t
  }).filter(Boolean)
  if (added.length) { out.push("", "### Stickies I added"); added.forEach((t) => out.push(`- ${t}`)) }
  for (const [k, sc] of Object.entries((st.scenes ?? {}) as Record<string, any>)) {
    const base = (st.base?.[k] ?? {}) as Record<string, string>
    const texts = ((sc?.elements ?? []) as any[]).filter((e) => e?.text && base[e.id] !== e.text).map((e) => flat(e.text))
    if (texts.length) { out.push("", `### What I sketched on ${k}`); texts.forEach((t) => out.push(`- ${t}`)) }
  }
  if (st.pins?.length) {
    out.push("", "### Comments I pinned on the board")
    st.pins.forEach((p: any, i: number) => out.push(`- ${i + 1}. [${p.id}] On **${p.where ?? ""}**${p.label ? `, “${p.label}”` : ""}:${tailOf(String(p.text), "  ")}${taken[`p:${p.id}`] === p.text ? " (marked taken)" : ""}`))
  }
  if (st.orphans?.length) {
    out.push("", "### Cards whose question or answer changed")
    st.orphans.forEach((o: any) => out.push(`- **${o.q}**${o.pick ? ` I had picked: ${o.pick}` : ""}${o.why === "option" ? " (that option no longer exists)" : " (the question changed or is gone)"}${flat(o.note) ? `\n  - Note: ${flat(o.note)}` : ""}${o.edits ? `\n  - Edits: ${JSON.stringify(o.edits)}` : ""}`))
  }
  for (const [k, t] of Object.entries((st.reply ?? {}) as Record<string, string>)) if (String(t).trim()) out.push("", `### My reply (${k})`, "", String(t).replace(/\s+$/, ""))
  // a curriculum board's module verdicts, in the lines the page writes, before the general comments as on the page
  const curData = curriculumDataOf(html), curLines = curData ? curriculumAnswerLines(curData, st.cur) : []
  if (curLines.length) out.push("", "### Modules", ...curLines)
  if (flat(st.comment)) out.push("", "### General comments", "", String(st.comment).trim())
  return out.join("\n")
}

/** The skills a chat message can name: name and a one-line description from each SKILL.md frontmatter, nothing else. The folder is the skills folder of the Claude Code home, or NICEBOARD_SKILLS_DIR. */
export type Skill = { name: string; description: string }
let skillCache: { dir: string; mtime: number; at: number; list: Skill[] } | null = null
/** A message that names /<Name> of an installed skill, at its start or later: the first such word, so the session knows to run it. */
function pickedSkillName(text: string): string | undefined {
  const installed = new Set(skills().map((x) => x.name))
  return [...text.matchAll(/(?:^|\s)\/([A-Za-z0-9][A-Za-z0-9_:.-]*)(?=[\s,;!?)]|$)/g)].map((m) => m[1]!.replace(/[.:]+$/, "")).find((n) => installed.has(n))
}

/**
 * The reader's own words in a SEND body: their notes, replies, stickies, sketch texts, pinned and general comments. The export
 * also carries the board's words (the document title, section names, each card's question and pick, a pin's zone and label,
 * a sticky's zone), and a skill named there is the board's, not their.
 */
export function readerWords(text: string): string {
  let mode: "cards" | "free" | "plain" | "stickies" | "pins" = "cards"
  const out: string[] = []
  for (const line of text.split("\n")) {
    if (/^#{2,3} /.test(line)) {
      mode = /^### (My reply to|General comments)/.test(line) ? "free" : /^### Stickies I added/.test(line) ? "stickies" : /^### Comments I pinned/.test(line) ? "pins" : /^### What I sketched/.test(line) ? "plain" : "cards"
      continue
    }
    if (mode === "free") { out.push(line); continue }
    const pin = /^- \d+\. \[[^\]]*\] On (?:\*\*[^*]*\*\*|[^,:]*)(?:, “[^”]*”)?(?: \(no longer on the board\))?: (.*)$/.exec(line)
    if (pin) { out.push(pin[1]!); continue }
    // a moved comment or card handed over from the tray: only the note after ", note: " is their
    const card = /^- Card “[^”]*”(?:, picked: .*?)?(?:, note: (.*))?$/.exec(line)
    if (card) { if (card[1]) out.push(card[1]); continue }
    if (mode === "stickies") { out.push(line.replace(/ \(in .*\)$/, "")); continue }
    // a top-level bullet left here is the board's: a card line, "Left open", the received count; indented lines are notes and the rest of the reader's multi-line texts
    if (mode === "plain" || !/^- /.test(line)) out.push(line)
  }
  return out.join("\n")
}

export function skills(): Skill[] {
  const dir = resolve(process.env.NICEBOARD_SKILLS_DIR || join(getClaudeHome(), "skills"))
  let mtime = 0
  try { mtime = statSync(dir).mtimeMs } catch { return [] }
  if (skillCache && skillCache.dir === dir && skillCache.mtime === mtime && Date.now() - skillCache.at < 30_000) return skillCache.list
  const list: Skill[] = []
  for (const e of readdirSync(dir).sort()) {
    try {
      const real = realpathSync(join(dir, e))
      if (!statSync(real).isDirectory()) continue
      const head = readFileSync(join(real, "SKILL.md"), "utf8").slice(0, 8000)
      const fm = /^---\n([\s\S]*?)\n---/.exec(head)?.[1]
      if (!fm) continue
      const field = (k: string) => {
        const m = new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(fm)
        if (!m) return ""
        let v = m[1]!.trim()
        if (/^[>|][+-]?$/.test(v)) v = fm.slice(m.index + m[0].length).split("\n").slice(1).filter((l) => /^\s+\S/.test(l)).map((l) => l.trim()).join(" ")
        return v.replace(/^(["'])([\s\S]*)\1$/, "$2").replace(/\\"/g, '"')
      }
      if (/^(false|no)$/i.test(field("user-invocable"))) continue
      const name = field("name") || e
      if (!/^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(name)) continue
      const description = field("description").split(/ (?:USE WHEN|NOT FOR)\b/)[0]!.replace(/\s+/g, " ").trim().slice(0, 160)
      list.push({ name, description })
    } catch {}
  }
  skillCache = { dir, mtime, at: Date.now(), list }
  return list
}

/** The most hits one repo-wide search returns; the panel states it. */
export const GREP_CAP = 500

/**
 * git grep over a board's head-sha worktree (`<board>.code`, detached at the PR's head). Arguments only, no shell:
 * the query is a fixed string behind -e, so a leading dash or a regex character is text. NUL-separated output
 * (-z) keeps a path with a colon or a newline whole; binary files are skipped; output is read as it comes and the
 * search stops at one hit past the cap, so a query matching everything costs a few hundred lines, not the repo.
 */
export async function grepRepo(codeDir: string, q: string, o: { matchCase?: boolean; word?: boolean } = {}): Promise<{ hits: { path: string; line: number; text: string }[]; capped: boolean; cap: number }> {
  const args = ["git", "-C", codeDir, "grep", "-z", "-n", "-I", "-F", "--no-color", "--no-recurse-submodules", ...(o.matchCase ? [] : ["-i"]), ...(o.word ? ["-w"] : []), "-e", q]
  const proc = Bun.spawn(args, { stdout: "pipe", stderr: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } })
  const timer = setTimeout(() => proc.kill(), 15_000)
  const hits: { path: string; line: number; text: string }[] = []
  let capped = false, buf = ""
  const take = (l: string) => {
    const a = l.indexOf("\0"), b = a < 0 ? -1 : l.indexOf("\0", a + 1)
    if (b < 0) return
    if (hits.length >= GREP_CAP) { capped = true; return }
    hits.push({ path: l.slice(0, a), line: Number(l.slice(a + 1, b)), text: l.slice(b + 1).slice(0, 300) })
  }
  try {
    const dec = new TextDecoder()
    for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true })
      const parts = buf.split("\n"); buf = parts.pop()!
      for (const l of parts) { take(l.replace(/\r$/, "")); if (capped) break }
      if (capped) { proc.kill(); break }
    }
    if (!capped && buf) take(buf)
  } finally { clearTimeout(timer) }
  return { hits, capped, cap: GREP_CAP }
}

/** The most a board's source path may be: a repo-relative path, never absolute and never climbing out. */
const SOURCE_MAX = 500
/** The most of a launch request's body that is read: a source is a path, so a body past this carries no usable one. */
const LAUNCH_BODY_MAX = 2_000
function launchSource(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > SOURCE_MAX || v.startsWith("/") || v.split("/").includes("..") || /[\u0000-\u001f]/.test(v)) return null
  return v
}

/** A queue file's state as a reader sees it: an overdue request shown as expired. A read never writes; the expiry is kept by the next write (ask, take). */
const launchSettled = (file: string): LaunchState => peekLaunch(file, Date.now())

/**
 * Every request still waiting in a served folder: the queues of its boards, the folder's own and its board folders'. A board
 * folder or a queue file that resolves outside the served folder (a symlink) is skipped, as boardFile skips such a page, and
 * a request is shown as `board` relative to the served folder, never with the folder's absolute path (the route is unauthenticated).
 */
function pendingLaunches(dir: string): ReturnType<typeof publicRequest>[] {
  const homes = [dir]
  try { for (const d of readdirSync(dir)) if (boardFolder(dir, d) && realInside(dir, join(dir, d))) homes.push(join(dir, d)) } catch {}
  const out: LaunchRequest[] = []
  for (const h of homes) {
    let names: string[] = []
    try { names = readdirSync(h).filter((n) => n.endsWith(".launch.json")) } catch {}
    for (const n of names) {
      if (!realInside(dir, join(h, n))) continue
      const s = launchSettled(join(h, n))
      if (s.state === "pending") out.push(s.request)
    }
  }
  return out.sort((a, b) => a.asked.localeCompare(b.asked)).map(publicRequest)
}

/**
 * The /live/launch routes, for a board's launch queue. Live.ts only keeps the request: a host (Herdr's soush-boards) reads
 * `pending`, takes one (the first wins, the rest get 409), starts the session itself and reports `done`.
 */
async function launchRoute(dir: string, file: string, req: Request, path: string, url: URL, nostore: Record<string, string>): Promise<Response | null> {
  const lf = launchPath(file)
  const id = url.searchParams.get("id") ?? ""
  if (path === "/live/launch" && req.method === "POST") {
    let src: unknown = null
    const body = await req.text()
    try { src = (JSON.parse(body.slice(0, LAUNCH_BODY_MAX)) as { source?: unknown } | null)?.source } catch {}
    const source = launchSource(src)
    // a source that did not make it into the request is said, never dropped in silence
    const note = body.length > LAUNCH_BODY_MAX ? `source dropped: the body is over ${LAUNCH_BODY_MAX} characters`
      : src !== null && src !== undefined && source === null ? "source dropped: it must be a repo-relative path of up to 500 characters" : undefined
    const request: LaunchRequest = { id: crypto.randomUUID(), board: relative(dir, file), folder: realLoose(dir), source: body.length > LAUNCH_BODY_MAX ? null : source, asked: new Date().toISOString() }
    const state = updateLaunch(lf, (s) => { const next = askLaunch(expireLaunch(s, Date.now()), request); return { next, out: next } })
    return Response.json({ ...publicState(state), ...(note ? { note } : {}) }, { headers: nostore })
  }
  if (path === "/live/launch") return Response.json(publicState(launchSettled(lf)), { headers: nostore })
  if (path === "/live/launch/take" && req.method === "POST") {
    if (!id) return Response.json({ ok: false, error: "no id" }, { status: 400, headers: nostore })
    const by = (url.searchParams.get("by") || "host").replace(/[\u0000-\u001f]/g, "").slice(0, 80)
    const won = updateLaunch(lf, (s) => { const r = takeLaunch(expireLaunch(s, Date.now()), id, by, new Date().toISOString()); return { next: r.next, out: r.won } })
    return won ? Response.json({ ok: true }, { headers: nostore }) : Response.json({ ok: false, error: "not pending, or taken already" }, { status: 409, headers: nostore })
  }
  if (path === "/live/launch/done" && req.method === "POST") {
    if (!id) return Response.json({ ok: false, error: "no id" }, { status: 400, headers: nostore })
    let b: { terminal?: unknown; refused?: unknown } = {}
    try { b = JSON.parse((await req.text()).slice(0, 4_000)) ?? {} } catch {}
    const outcome = typeof b.terminal === "string" && b.terminal ? { terminal: b.terminal.slice(0, 200) } : typeof b.refused === "string" && b.refused ? { refused: b.refused.slice(0, 500) } : null
    if (!outcome) return Response.json({ ok: false, error: "needs { terminal } or { refused }" }, { status: 400, headers: nostore })
    const by = url.searchParams.has("by") ? url.searchParams.get("by")!.replace(/[\u0000-\u001f]/g, "").slice(0, 80) : undefined // a host that names itself may only finish what it took
    const ended = updateLaunch(lf, (s) => { const next = doneLaunch(s, id, outcome, new Date().toISOString(), by); return { next, out: next !== s } })
    return ended ? Response.json({ ok: true }, { headers: nostore }) : Response.json({ ok: false, error: "not taken, not this request, or taken by another host" }, { status: 409, headers: nostore })
  }
  return null
}

/**
 * The /live endpoints of one folder of boards, for any server: `serve` here, the dashboard's boards
 * host there. `path` is the request path with its prefix already reduced to "/live/<endpoint>";
 * null when the path is not a /live one. The caller owns the Host and Origin guards.
 */
export async function liveResponse(dir: string, req: Request, path: string, lastSent: Map<string, { text: string; at: string; t: number }>): Promise<Response | null> {
  const url = new URL(req.url)
  const nostore = { "cache-control": "no-store" }
  // the folder it serves rides on the ping, so a record naming a port another folder's server took is never trusted
  if (path === "/live/ping") return new Response("ok", { headers: { ...nostore, [LIVE_DIR_HEADER]: encodeURIComponent(realLoose(dir)) } })
  if (path === "/live/listeners") {
    const f = url.searchParams.get("f")
    return Response.json({ listeners: listeners(dir, Date.now(), f ? boardName(f) : undefined), staleMs: STALE_MS }, { headers: nostore })
  }
  if (path === "/live/skills") return Response.json({ skills: skills() }, { headers: nostore })
  if (path.startsWith("/live/")) {
    // A write needs the secret the served page carries (demo#503); a read does not.
    if (drawerGate.enforce && req.method !== "GET" && req.method !== "HEAD" && !secretOk(req)) return new Response("forbidden", { status: 403 })
    if (path === "/live/launch/pending" && req.method === "GET") return Response.json({ pending: pendingLaunches(dir) }, { headers: nostore })
    const file = boardFile(dir, url.searchParams.get("f"))
    if (!file) return new Response("no such board", { status: 404 })
    if (path.startsWith("/live/launch")) { const r = await launchRoute(dir, file, req, path, url, nostore); if (r) return r }
    // a PR board's Viewed tick, mirrored on GitHub; the file must be one of the PR's changed files
    if (path === "/live/pr/viewed" && req.method === "POST") {
      try {
        const data = JSON.parse(readFileSync(join(dirname(file), `${stem(file)}.pr.json`), "utf8")) as { forge?: string; repo: string; number: number; files: { path: string }[] }
        const p = url.searchParams.get("path") ?? "", on = url.searchParams.get("viewed") === "1"
        if (!data.files.some((f) => f.path === p)) return Response.json({ ok: false, error: "not a changed file of this PR" }, { status: 400, headers: nostore })
        // Gitea's API exposes no viewed state: the tick stays on the board alone
        if (data.forge === "gitea") return Response.json({ ok: false, error: "Gitea keeps no viewed state in its API; the tick stays on this board" }, { headers: nostore })
        if (data.forge === "local") return Response.json({ ok: false, error: "a local board has no forge PR; the tick stays on this board" }, { headers: nostore })
        const { setViewed } = await import("./pr/Forge.ts")
        return Response.json({ ok: await setViewed(data.repo, data.number, p, on) }, { headers: nostore })
      } catch (e) { return Response.json({ ok: false, error: (e as Error).message }, { status: 500, headers: nostore }) }
    }
    // repo-wide content search for a PR board: git grep in the board's own head-sha worktree, which must sit inside dir
    if (path === "/live/grep") {
      const q = url.searchParams.get("q") ?? ""
      if (!q || q.length > 200 || q.includes("\n") || q.includes("\0")) return Response.json({ error: "give a query of one line, up to 200 characters" }, { status: 400, headers: nostore })
      const code = join(dirname(file), `${stem(file)}.code`)
      if (!existsSync(code) || !statSync(code).isDirectory() || !realInside(dir, code)) return Response.json({ error: "this board has no head worktree to search" }, { status: 404, headers: nostore })
      try { return Response.json(await grepRepo(code, q, { matchCase: url.searchParams.get("case") === "1", word: url.searchParams.get("word") === "1" }), { headers: nostore }) }
      catch (e) { return Response.json({ error: (e as Error).message }, { status: 500, headers: nostore }) }
    }
    if (path === "/live/version") return new Response(String(statSync(file).mtimeMs), { headers: nostore })
    if (path === "/live/replies") {
      const p = repliesPath(dirname(file), file)
      // a half-written or damaged line is skipped, never an error for the whole conversation
      const list: unknown[] = []
      if (existsSync(p)) for (const l of readFileSync(p, "utf8").split("\n").filter(Boolean)) { try { list.push(JSON.parse(l)) } catch {} }
      // a line that says it is the reader's is drawn only when it verifies where it sits: a chat line by its signature, an answer by its signature
      // over the question it answered; a line of Claude's needs none
      const secret = readDrawerSecret()
      const rows = list as Record<string, unknown>[]
      const where = { folder: homeOf(file), board: basename(file) }
      const keep = (r: Record<string, unknown>) => r?.who !== "you" || (!!secret && (r.kind === "answer" ? answerHolds(rows, r, dirname(file), basename(file), secret) : r.kind === "react" ? reactHolds(r) : verifyReply(r, secret, where)))
      // a reaction is drawn when it is signed where it sits, over the message as it still reads, and at the first place of its signature
      // (the page then orders what is left by the signed time, as the reply gate does)
      const reactHolds = (r: Record<string, unknown>) => !!reactTarget(rows, r, secret!, where) && firstOfSig(rows, rows.indexOf(r))
      return Response.json(rows.filter(keep), { headers: nostore })
    }
    // the hover cards of the forge links the conversation carries, from the cache only: `Live.ts cards` fills it (demo#751)
    if (path === "/live/cards") return Response.json(drawerCards(dirname(file), file), { headers: nostore })
    if (path === "/live/state") {
      if (req.method === "POST") {
        const text = await req.text()
        if (text.length > STATE_MAX) return new Response("state too large", { status: 413 })
        return saveState(dir, basename(file), text) ? Response.json({ ok: true }, { headers: nostore }) : new Response("not a board state", { status: 400 })
      }
      return Response.json(stateOf(dir, basename(file)) ?? {}, { headers: nostore })
    }
    if (path === "/live/taken") return Response.json(takenOf(dir, basename(file)), { headers: nostore })
    if (path === "/live/sent") {
      if (req.method === "POST") {
        let body: { at?: unknown; replies?: unknown } = {}
        try { body = JSON.parse((await req.text()).slice(0, 400_000)) } catch { return Response.json({ ok: false, error: "not JSON" }, { status: 400, headers: nostore }) }
        const at = typeof body.at === "string" && /^\d{4}-\d\d-\d\dT/.test(body.at) ? body.at : new Date().toISOString()
        return Response.json(keepSent(dir, basename(file), at, (body.replies ?? {}) as Record<string, { to?: unknown; text?: unknown }>), { headers: nostore })
      }
      return Response.json(sentOf(dir, basename(file)), { headers: nostore })
    }
    if (path === "/live/correct" && req.method === "POST") {
      // the page refused a correction (undone, already taken, older than what was typed since): the session hears it
      let b: { refused?: unknown; box?: unknown; at?: unknown } = {}
      try { b = JSON.parse((await req.text()).slice(0, 2_000)) } catch {}
      if (b.refused !== true || !Number.isInteger(b.box) || typeof b.at !== "string" || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(b.at)) return Response.json({ ok: false, error: "expected {refused: true, box, at}" }, { status: 400, headers: nostore })
      event(dir, { kind: "CORRECT_REFUSED", board: basename(file), box: b.box, correction: b.at })
      return Response.json({ ok: true }, { headers: nostore })
    }
    if (path === "/live/correct") {
      let c: unknown = {}
      try { c = JSON.parse(readFileSync(correctFile(dir, basename(file)), "utf8")) } catch {}
      return Response.json(c, { headers: nostore })
    }
    // ?to=<label> asks whether a tail of that label took it; no to, or to=all, whether any tail did
    if (path === "/live/received") return Response.json({ at: receivedAt(dir, basename(file), url.searchParams.get("to")) }, { headers: nostore })
    if (path === "/live/status") {
      let st: unknown = {}
      try { st = JSON.parse(readFileSync(join(dirname(file), `${stem(file)}.status.json`), "utf8")) } catch {}
      return Response.json(st, { headers: nostore })
    }
    if (path === "/live/answer" && req.method === "POST") {
      const text = (await req.text()).slice(0, 20_000)
      let body: unknown = null
      try { body = JSON.parse(text) } catch { return Response.json({ ok: false, error: "not JSON" }, { status: 400, headers: nostore }) }
      const r = answerOn(dirname(file), basename(file), body)
      return r.ok ? Response.json({ ok: true }, { headers: nostore }) : Response.json({ ok: false, error: r.error }, { status: r.status, headers: nostore })
    }
    if (path === "/live/react" && req.method === "POST") {
      let body: unknown = null
      try { body = JSON.parse((await req.text()).slice(0, 2_000)) } catch { return Response.json({ ok: false, error: "not JSON" }, { status: 400, headers: nostore }) }
      const r = reactOn(dirname(file), basename(file), body)
      return r.ok ? Response.json({ ok: true }, { headers: nostore }) : Response.json({ ok: false, error: r.error }, { status: r.status, headers: nostore })
    }
    // a file pasted or dropped in the drawer, written beside the board
    if (path === "/live/attach" && req.method === "POST") return attachResponse(req, file)
    // dictation (demo#716): a clip recorded in the drawer or a reply box becomes text on this machine; the GET says whether the engine can run
    if (path === "/live/transcribe" && req.method === "GET") return probeResponse(url)
    if (path === "/live/transcribe" && req.method === "POST") return transcribeResponse(req, file)
    if (path === "/live/send" && req.method === "POST") {
      const text = (await req.text()).slice(0, 200_000)
      const chat = url.searchParams.get("kind") === "chat"
      // who they sent it to, picked on the board: a listener's label, or all; a page that names nobody sends to every tail
      // a Send whose pinned comments go to different agents names each one: to=A&to=B
      const toParams = url.searchParams.getAll("to"), to = toParams.length ? recipients(toParams) : undefined, dest = to ? { to } : {}
      const s = stem(file), seenKey = `${chat ? "CHAT" : "SEND"} ${s} ${JSON.stringify(to ?? "")}`, last = lastSent.get(seenKey)
      // One press, one send: the same text again within DEDUPE_MS is the same send (a held key, a double click).
      if (last && last.text === text && Date.now() - last.t < DEDUPE_MS) return Response.json({ at: last.at, duplicate: true })
      const at = new Date().toISOString()
      lastSent.set(seenKey, { text, at, t: Date.now() })
      if (chat) {
        const home = homeOf(file)
        const crec = { at, who: "you", text, board: basename(file), folder: home }
        appendFileSync(repliesPath(dirname(file), file), JSON.stringify({ at, time: now(), who: "you", kind: "chat", text, board: crec.board, folder: home, sig: signReply(crec), ...dest }) + "\n")
        readCardsLater(text)
        const named = pickedSkillName(text)
        // the files the message carries, by absolute path, so the tail can name them and the session read them
        const files = filesIn(dirname(file), text), zones = zonesIn(dirname(file), text).map(zoneLine)
        event(dir, { kind: "CHAT", board: basename(file), text, sent: at, ...dest, ...(named ? { skill: named } : {}), ...(files.length ? { files } : {}), ...(zones.length ? { zones } : {}) })
      } else {
        writeFileSync(join(dirname(file), `${s}.answers.md`), text)
        appendFileSync(join(dirname(file), `${s}.answers-log.md`), `\n\n<!-- sent ${at} -->\n${text}\n`)
        // a comment can carry a picked skill into the send, so a send is marked the same way a chat is, from their words only
        const named = pickedSkillName(readerWords(text))
        // the files a reply box carried (shared/attachments.js), by absolute path, as for a chat message
        const files = filesIn(dirname(file), text)
        // signed under its own "send" prefix, over the folder and board it was sent from, so BoardReplyGate can tell their Send from a line a session wrote into the log
        const home = homeOf(file)
        event(dir, { kind: "SEND", board: basename(file), answers: `${s}.answers.md`, text, sent: at, folder: home, sig: signSend({ at, who: "you", text, board: basename(file), folder: home }), ...dest, ...(named ? { skill: named } : {}), ...(files.length ? { files } : {}) })
      }
      return Response.json({ at, ...dest })
    }
    return new Response("not found", { status: 404 })
  }
  return null
}

/** The most a request to any endpoint but /live/attach may carry. */
const BODY_MAX = 2 * 1024 * 1024
export function serve(dir: string, port = DEFAULT_PORT) {
  // whatever spelling or wrapper brought the folder here, its real path is what is served: the secret's folder, or a folder above it, is never served
  if (servesSecretFolder(dir)) throw new Error(`refusing to serve ${dir}: it holds the drawer secret's folder (${dirname(secretPath())})`)
  const lastSent = new Map<string, { text: string; at: string; t: number }>()
  const server = Bun.serve({
    // a file attached in the drawer may weigh up to ATTACH_MAX; every other endpoint caps its own body
    port, hostname: "127.0.0.1", maxRequestBodySize: ATTACH_MAX + 64 * 1024,
    async fetch(req, srv) {
      const url = new URL(req.url), path = url.pathname
      const nostore = { "cache-control": "no-store" }
      // Loopback is no boundary for a browser: any page the user visits can POST here (a SEND the
      // watching session would fold as their answers), and a rebinding DNS name can read the boards.
      // Only a loopback Host is served, and a request carrying another site's Origin is refused.
      const origin = req.headers.get("origin")
      if (!["127.0.0.1", "localhost"].includes(url.hostname) || (origin && origin !== `http://${url.hostname}:${srv.port}`)) {
        return new Response("forbidden", { status: 403 })
      }
      // every endpoint but a file attached in the drawer keeps the 2 MB cap, refused before the body is read
      if (path !== "/live/attach" && Number(req.headers.get("content-length") || "0") > BODY_MAX) return new Response("too large", { status: 413 })
      // the refresh button of an implementation board: re-read GitHub and rebuild it; the page's version poll reloads it
      if (path === "/live/rederive") {
        if (req.method !== "POST") return new Response("POST only", { status: 405 })
        const page = boardFile(dir, url.searchParams.get("f"))
        const { sourceOfPage, freshBuild } = await import("./implementation/forgeWatch.ts")
        const s = page ? sourceOfPage(dir, page) : null
        if (!s) return Response.json({ ok: false, why: "not an implementation board that reads GitHub in this folder" }, { status: 404, headers: nostore })
        freshBuild()(s.source)
        return Response.json({ ok: true, at: new Date().toISOString() }, { status: 202, headers: nostore })
      }
      const live = await liveResponse(dir, req, path, lastSent)
      if (live) return live
      if (path === "/") return new Response(index(dir, srv.port ?? 0), { headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      const p = inside(dir, path)
      if (!p || p.startsWith(liveDir(dir))) return new Response(forbiddenPage(dir, srv.port ?? 0), { status: 403, headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      if (!existsSync(p) || !statSync(p).isFile()) {
        // a board moved one folder down (forge/pr<N>/) still opens from its old address
        // a link from a page in another folder (queues/ to pr320.html) lands here too: the last segment names the board
        const moved = boardFile(dir, decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)))
        if (moved) return new Response(null, { status: 302, headers: { location: `/${relative(dir, moved).split("/").map(encodeURIComponent).join("/")}${url.search}` } })
        // a page that says where the board is: another live server that holds it, the close names here, every board here
        const asked = decodeURIComponent(path.slice(1)), name = basename(asked)
        const elsewhere = servedElsewhere(name, srv.port ?? 0, boardFile, (d, f) => relative(d, f))
        return new Response(notFoundPage({ asked, dir, port: srv.port ?? 0, boards: listBoards(dir), elsewhere }), { status: 404, headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      }
      // the file is opened once: its real path, its inode and its bytes all come from that one descriptor, so a swap after the check serves nothing it did not check
      let buf: Buffer, mtime: number
      {
        let fd = -1
        try {
          fd = openSync(p, "r")
          const st = fstatSync(fd)
          if (!st.isFile()) return new Response("not found", { status: 404 })
          let real: string
          try { real = realpathSync(`/proc/self/fd/${fd}`) } catch { real = realpathSync(p) }
          if (!realInside(dir, real)) return new Response("forbidden", { status: 403 })
          // a link made earlier, or a hardlink, that reaches the secret is not served either
          if (inSecretDir(real, st)) return new Response("forbidden", { status: 403 })
          buf = readFileSync(fd)
          mtime = st.mtimeMs
        } catch { return new Response("not found", { status: 404 }) } finally { if (fd >= 0) closeSync(fd) }
      }
      // a file attached in the drawer is shown, never run: an SVG stays a picture, an HTML file is never served as a
      // board (no live runtime, a sandboxed origin), nothing is sniffed
      if (isAttachment(relative(dir, p).split(sep).join("/"))) return new Response(buf, { headers: { "content-type": Bun.file(p).type, ...ATTACH_HEADERS } })
      if (p.endsWith(".html")) {
        const html = buf.toString("utf8")
        return new Response(inject(html, p, String(mtime), "/live/", stateOf(dir, basename(p))), { headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      }
      return new Response(buf, { headers: { "content-type": Bun.file(p).type } })
    },
  })
  mkdirSync(liveDir(dir), { recursive: true })
  writeFileSync(serverFile(dir), JSON.stringify({ port: server.port, pid: process.pid, dir }))
  registerServer({ port: server.port ?? 0, pid: process.pid, dir: realLoose(dir) })
  return server
}

/** Who is draining: a named tail keeps its own mark, in .live/marks/<id>.mark, and may be bound to boards. No id is the old shared mark. `label` is its --as label: it hears what is addressed to it, or to its id, or to all. */
export type Watch = { id?: string; boards?: string[]; label?: string }

/** The recipient an event names: `for` on a reaction (whose `to` is the message reacted to), `to` on every other kind. */
const eventTo = (e: { kind?: unknown; to?: unknown; for?: unknown }): unknown => (e.kind === "REACT" ? e.for : e.to)

/** The identity of a tail: --id when given, else its boards plus its label, as a file name. A restarted tail with the same identity resumes from its own mark. */
export function watchId(boards: string[], label: string, explicit?: string): string {
  const raw = explicit || `${[...boards].sort().join("+") || "all"}~${label}`
  return raw.replace(/[^A-Za-z0-9._+~-]+/g, "_").slice(0, 100)
}

function receipts(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  try { for (const f of readdirSync(join(liveDir(dir), "received"))) if (f.endsWith(".at")) out[f.slice(0, -3)] = receivedAt(dir, f.slice(0, -3)) } catch {}
  return out
}

/** Events after the tail's mark, printed as lines; the mark moves past them. Every tail sees every event of its boards: marks are never shared. A tail new to the folder starts with the events nobody has taken yet. */
export function drain(dir: string, w: Watch = {}): string[] {
  const told = new Set<string>() // an answer is printed once per drain, however many events name it
  const log = eventsFile(dir), mark = w.id ? join(liveDir(dir), "marks", `${w.id}.mark`) : join(liveDir(dir), "tail.mark")
  let isNew = !!w.id && !existsSync(mark)
  const setMark = (n: number) => { mkdirSync(join(mark, ".."), { recursive: true }); writeFileSync(mark, String(n)) }
  // A tail new to a folder whose older tails used the shared mark starts where that mark stands, so it does not replay what they took.
  const legacy = join(liveDir(dir), "tail.mark")
  if (isNew && existsSync(legacy)) { setMark(Number(readFileSync(legacy, "utf8")) || 0); isNew = false }
  if (!existsSync(log)) { if (isNew) setMark(0); return [] }
  const all = readFileSync(log, "utf8"), from = existsSync(mark) ? Number(readFileSync(mark, "utf8")) || 0 : 0
  const start = from <= all.length ? from : 0
  const fresh = all.slice(start), end = start + fresh.lastIndexOf("\n") + 1
  if (end <= start) { if (isNew) setMark(start); return [] }
  const out: string[] = [], got: Record<string, string> = {}, gotMine: Record<string, string> = {}, taken = isNew ? receipts(dir) : {}
  // what this tail took that was addressed to someone in particular, by recipient: that recipient's receipt, never the board's
  const gotFor: Record<string, Record<string, string>> = {}
  // a send addressed to this tail alone waits for this tail: whether it was taken is its own receipt, never another tail's
  const mine = w.label ? recipient(w.label) : "", takenMine = (b: string) => (mine && mine !== "all" ? receivedAt(dir, b, mine) : "")
  for (const line of all.slice(start, end).split("\n").filter(Boolean)) {
    let e: any
    try { e = JSON.parse(line) } catch { continue }
    if (w.boards?.length && e.board && !w.boards.includes(e.board)) continue
    // an event for another agent is not this tail's: its mark moves past it, the event stays for that agent's tail
    const to = eventTo(e)
    if (!addressedTo(to, w)) continue
    const forAll = forEveryone(to)
    // a new tail starts with what is still waiting: a send some tail already took is not told again
    // events written without a `sent` (older logs) are dated by `at`
    const when: string | undefined = e.sent ?? e.at
    if (isNew && e.board && when) {
      const t = forAll ? taken[e.board] : takenMine(e.board)
      if (t && when <= t) continue
    }
    if (e.kind === "SEND" || e.kind === "CHAT") {
      const body = String(e.text ?? "").split("\n")
      out.push(`${e.kind} ${e.time} ${e.board} ${body.length} lines${(e.kind === "CHAT" || e.kind === "SEND") && typeof e.skill === "string" && /^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(e.skill) ? ` skill=${e.skill}` : ""}${toField(e.to)}`, ...body.flatMap(moreLines))
      // each file the message carries, by absolute path: read it before answering
      if (Array.isArray(e.files)) for (const p of e.files) if (typeof p === "string" && !/[\r\n]/.test(p)) out.push(`FILE ${p}`)
      // each zone of an image they commented on: crop the image there and read that region
      if (Array.isArray(e.zones)) for (const z of e.zones) if (typeof z === "string" && /^ZONE /.test(z) && !/[\r\n]/.test(z)) out.push(z)
      // the board's receipt says a send for all was taken; one addressed to an agent moves only the receipt of the recipient this tail
      // answers to, so one agent's private message never marks an all-send as taken for another (review of #980, 2026-12-01)
      if (forAll) {
        if (e.board && when && when > (got[e.board] ?? "")) got[e.board] = when
        if (mine && mine !== "all" && e.board && when && when > (gotMine[e.board] ?? "")) gotMine[e.board] = when
      } else if (e.board && when) {
        for (const r of (Array.isArray(to) ? to : [to]).map(recipient)) {
          if (r === "all" || !addressedTo(r, w)) continue
          const k = r.toLowerCase(), m = (gotFor[k] ??= {})
          if (when > (m[e.board] ?? "")) m[e.board] = when
        }
      }
    } else if (e.kind === "ANSWER" && typeof e.id === "string") {
      // an event line is not signed: the answer is read from the signed record, and a line with none that verifies prints nothing
      const key = `${e.board}\n${e.id}`
      const a = typeof e.board === "string" && !told.has(key) ? answerOf(dir, e.board, e.id) : null
      if (a) { told.add(key); out.push(...answerLines(a.time, e.board, a, e.to)) }
    } else if (e.kind === "REACT") out.push(reactLine(e))
    else if (e.kind === "CORRECT_REFUSED") out.push(`CORRECT_REFUSED ${e.time} ${e.board} box ${e.box} (correction of ${e.correction}): not applied, undone or already taken on the board, or older than what was typed since`)
    else out.push(`${e.kind} ${e.time} ${e.board ?? ""}`.trim())
  }
  // The receipt: the page polls it and says received once a tail has taken its send. The newest per board wins.
  // A tail with a label also keeps its own receipt, so the page can say "received by Hermes" for a send to Hermes alone.
  const write = (bd: string, at: string, to?: string) => {
    if (at <= receivedAt(dir, bd, to)) return
    mkdirSync(join(liveDir(dir), "received"), { recursive: true })
    const f = receiptFile(dir, bd, to), tmp = `${f}.${process.pid}.tmp`
    writeFileSync(tmp, at)
    renameSync(tmp, f)
  }
  for (const [bd, at] of Object.entries(got)) write(bd, at)
  for (const [bd, at] of Object.entries(gotMine)) write(bd, at, mine)
  for (const [r, m] of Object.entries(gotFor)) for (const [bd, at] of Object.entries(m)) write(bd, at, r)
  setMark(end)
  return out
}

/** The server recorded for dir, if it still answers; a record left by a dead server is removed. */
export async function running(dir: string): Promise<{ port: number } | null> {
  let s: { port: number }
  try { s = JSON.parse(readFileSync(serverFile(dir), "utf8")) } catch { return null }
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/live/ping`, { signal: AbortSignal.timeout(1000) })
    if (r.ok && (await r.text()) === "ok" && decodeURIComponent(r.headers.get(LIVE_DIR_HEADER) ?? "") === realLoose(dir)) return s
  } catch {}
  rmSync(serverFile(dir), { force: true })
  return null
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2)
  // --as, --board and --id take the next word as their value; every other flag is --name=value
  const flags = rest.filter((a) => a.startsWith("--")), args = rest.filter((a, i) => !a.startsWith("--") && !["--as", "--board", "--id", "--at", "--image", "--to"].includes(rest[i - 1] ?? ""))
  if (cmd === "serve") {
    const dir = boardDir(args[0]), port = Number(flags.find((f) => f.startsWith("--port="))?.split("=")[1] ?? DEFAULT_PORT)
    let s: ReturnType<typeof serve>
    try { s = serve(dir, port) } catch (e) {
      if ((e as { code?: string }).code !== "EADDRINUSE") throw e
      console.error(`port ${port} is taken: pick another with --port=<n>, or bun Live.ts url ${dir} if it is already serving this folder`)
      process.exit(1)
    }
    console.log(`Live boards: http://127.0.0.1:${s.port}/  (serving ${dir})`)
    // an implementation board naming its covenant is rebuilt on every append to it, so the page is always current
    const { covenantSources, watchCovenants } = await import("./implementation/covenantWatch.ts")
    for (const c of covenantSources(dir)) console.log(`rebuilding ${relative(dir, c.source)} on every change to ${c.chains}`)
    watchCovenants(dir)
    // an implementation board that names what GitHub holds is re-read on its timer and on its refresh button
    const { forgeSources, forgeLine, watchForge } = await import("./implementation/forgeWatch.ts")
    for (const f of forgeSources(dir)) console.log(forgeLine(f))
    watchForge(dir)
  } else if (cmd === "rederive") {
    // re-read GitHub for one implementation board (--board) or every one in the folder, and rebuild it: through the
    // folder's server when it runs (the same queue as the refresh button), else directly
    const dir = boardDir(args[0])
    const b = rest.find((_a, i) => rest[i - 1] === "--board") ?? rest.find((a) => a.startsWith("--board="))?.slice(8)
    const { forgeSources, sourceOfPage } = await import("./implementation/forgeWatch.ts")
    const page = b ? boardFile(dir, boardName(b.replace(/\.md$/, ""))) : null
    const targets = b ? (page ? [sourceOfPage(dir, page)].filter((x) => x !== null) : []) : forgeSources(dir)
    if (!targets.length) { console.error(b ? `${b}: not an implementation board that reads GitHub in ${dir}` : `no implementation board that reads GitHub in ${dir}`); process.exit(1) }
    const srv = await running(dir)
    for (const t of targets) {
      if (srv) {
        const r = await fetch(`http://127.0.0.1:${srv.port}/live/rederive?f=${encodeURIComponent(basename(t.page))}`, { method: "POST" })
        console.log(`${basename(t.page)}: ${r.ok ? "re-reading GitHub through the server; the open page reloads once it is rebuilt" : `refused (${r.status})`}`)
      } else {
        const r = Bun.spawnSync(["bun", join(import.meta.dir, "Board.ts"), t.source, "--fresh"], { stdout: "ignore", stderr: "inherit" })
        console.log(`${basename(t.page)}: ${r.exitCode === 0 ? "rebuilt from a fresh GitHub reading" : "rebuild failed"}`)
      }
    }
  } else if (cmd === "tail") {
    const val = (name: string) => {
      const out: string[] = []
      rest.forEach((a, i) => { if (a === name && rest[i + 1]) out.push(rest[i + 1]!); else if (a.startsWith(`${name}=`)) out.push(a.slice(name.length + 1)) })
      return out
    }
    const dir = boardDir(args[0])
    const as = val("--as").at(-1)
    const boards = [...new Set(val("--board").flatMap((v) => v.split(",")).filter((v) => v.trim()).map(boardName))]
    const sessionId = process.env.CLAUDE_CODE_SESSION_ID ?? "", session = sessionId.slice(0, 8)
    const window = windowSize(val("--window").at(-1))
    let transcript = transcriptOf(sessionId)
    const me: Listener = { label: listenerLabel(as, process.cwd(), session), session, cwd: basename(process.cwd()), boards, since: new Date().toISOString(), beat: "" }
    const watch: Watch = { id: watchId(boards, me.label, val("--id").at(-1)), boards, label: me.label }
    if (!as && !val("--id").length && !session) console.error(`warning: no --as, no --id and no CLAUDE_CODE_SESSION_ID: this tail's identity is "${watch.id}", shared by any other session started the same way, and they would consume each other's events. Pass --as or --id.`)
    for (const b of boards) if (!boardFile(dir, b)) console.error(`warning: ${b} is not in ${dir} or a folder under it; this tail will hear nothing until that board exists`)
    prune(dir)
    beat(dir, me)
    let n = 0
    setInterval(() => {
      try {
        // the fill moves once a turn, so it is reread every fifth beat
        // the status line's own reading comes first, so the board and the terminal say the same; the transcript stays the fallback
        if (n++ % 5 === 0) {
          const sl = statuslineOf(sessionId)
          if (sl) me.usage = sl.usage
          else delete me.usage
          if (sl?.context) me.context = sl.context
          else { transcript ??= transcriptOf(sessionId); const c = transcript && contextOf(transcript, window); if (c) me.context = c }
        }
        beat(dir, me)
      } catch {}
    }, BEAT_MS)
    const gone = () => { rmSync(join(listenersDir(dir), `${process.pid}.json`), { force: true }); process.exit(0) }
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, gone)
    console.log(`LIVE ${now()} watching ${boards.length ? boards.join(", ") + " in " : ""}${dir} as ${me.label}`)
    const flush = () => { const lines = drain(dir, watch); if (lines.length) process.stdout.write(lines.join("\n") + "\n") }
    flush()
    setInterval(flush, 1000)
  } else if (cmd === "say") {
    // --image <path> attaches an image from the session, shown in the drawer; its value is not a word of the reply
    const ii = rest.indexOf("--image"), image = ii >= 0 ? rest[ii + 1] : undefined
    // --as "<label>" signs the reply as that agent (its tail label, so the drawer names who answered); --to "<label>" names who it answers
    const opt = (n: string) => { const i = rest.lastIndexOf(n); return i >= 0 ? rest[i + 1] : rest.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1) }
    const as = opt("--as"), re = opt("--to")
    const by = as ? recipient(as) : "", answers = re ? recipient(re) : ""
    const [board, ...words] = args
    let text = words.filter((w) => !/^--(as|to)=/.test(w)).join(" ").trim()
    if (!board || (!text && !image)) { console.error('usage: bun Live.ts say <board> "<text>" [--as "<label>"] [--to "<label>"] [--image <path>]'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = boardHome(board.includes("/") ? resolve(board, "..") : boardDir(), board)
    if (image) {
      const r = sayImage(dir, stem(board), image)
      if (!r.ok) { console.error(r.error); process.exit(2) }
      text = (text ? text + "\n\n" : "") + r.marker
    }
    const who = by && by !== "all" ? by : "Claude"
    appendFileSync(repliesPath(dir, board), JSON.stringify({ at: new Date().toISOString(), time: now(), who, ...(by && by !== "all" ? { from: by } : {}), ...(answers ? { re: answers } : {}), text }) + "\n")
    rmSync(join(dir, `${stem(board)}.status.json`), { force: true })
    // the message is written first: its links' cards are read after it, by a process of their own
    readCardsLater(text)
    console.log(`said on ${stem(board)}${who !== "Claude" ? ` as ${who}` : ""}${answers ? ` to ${answers}` : ""}`)
  } else if (cmd === "ask") {
    // A question for the user in their drawer instead of the terminal; --wait blocks until the question is answered.
    // flags and their values come from the full argument list: `args` drops the flags but keeps their values
    const rest2 = rest, board = rest.find((a, i) => !a.startsWith("--") && !(rest[i - 1] ?? "").startsWith("--") && a.endsWith(".html"))
    const flag = (name: string) => rest2.flatMap((a, i) => (a === name && rest2[i + 1] !== undefined ? [rest2[i + 1]!] : a.startsWith(`${name}=`) ? [a.slice(name.length + 1)] : []))
    if (!board || !board.endsWith(".html") || !board.includes("/")) { console.error('usage: bun Live.ts ask <dir>/<board>.html --header "<chip>" --question "<q>" --option "<label> :: <description>" ... [--multi] [--wait [--timeout <s>]]'); process.exit(2) }
    const dir = resolve(board, "..")
    // without --as, the ask carries the label of this session's own tail on the board, so the answer comes back to it alone
    const asker = flag("--as").at(-1) ?? askerOf(dir, board, process.env.CLAUDE_CODE_SESSION_ID ?? "")
    let ask: Ask
    try {
      ask = askOn(dir, board, { from: asker, header: flag("--header").at(-1) ?? "", question: flag("--question").at(-1) ?? "", multi: rest2.includes("--multi"), options: flag("--option").map((o) => { const [label, ...d] = o.split("::"); return { label: (label ?? "").trim(), ...(d.length ? { description: d.join("::").trim() } : {}) } }) })
    } catch (e) { console.error(`ask refused: ${(e as Error).message}`); process.exit(2) }
    const by = asker ? recipient(asker) : ""
    console.log(`asked ${ask.id} on ${stem(board)}${by && by !== "all" ? ` as ${by}` : ""}`)
    if (rest2.includes("--wait")) {
      const asked = Number(flag("--timeout").at(-1) ?? 3600), limit = (Number.isFinite(asked) && asked > 0 ? asked : 3600) * 1000, t0 = Date.now()
      const iv = setInterval(() => {
        const a = answerOf(dir, board, ask.id)
        if (a) { clearInterval(iv); console.log(answerLines(a.time, basename(board), a, by && by !== "all" ? by : undefined).join("\n")); process.exit(0) }
        if (Date.now() - t0 > limit) { clearInterval(iv); console.error(`no answer to ${ask.id} after ${limit / 1000} s`); process.exit(3) }
      }, 1000)
    }
  } else if (cmd === "status") {
    // What I am doing right now, shown on the board until my next say (or 3 minutes, the page's FRESH); "status <board>" alone clears it.
    const [board, ...words] = args
    if (!board) { console.error('usage: bun Live.ts status <board> "<what I am doing>"'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = boardHome(board.includes("/") ? resolve(board, "..") : boardDir(), board), text = words.join(" ").trim(), f = join(dir, `${stem(board)}.status.json`)
    if (text) writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), text }))
    else rmSync(f, { force: true })
    console.log(text ? `status on ${stem(board)}: ${text}` : `status cleared on ${stem(board)}`)
  } else if (cmd === "taken") {
    // What I did with a pin or a card note they sent: the page marks it "taken: <done>". No text clears the mark's wording back to "not yet answered".
    const [board, id, ...words] = args
    if (!board || !id) { console.error('usage: bun Live.ts taken <board> <p...|d<N>|f<N>> "<what I did>"'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir(), text = words.join(" ").trim()
    try { console.log(`taken ${markTaken(dir, board, id, text)} on ${stem(board)}${text ? `: ${text}` : " (cleared)"}`) } catch (e) { console.error((e as Error).message); process.exit(2) }
  } else if (cmd === "correct") {
    // the corrected text of a reply, into the reply box it was written in; the text before stays one undo away on the page
    const [board] = args
    const val = (n: string) => flags.find((f) => f.startsWith(`--${n}=`))?.split("=").slice(1).join("=")
    const file = val("file"), box = Number(val("box") ?? "1"), touches = val("touches") ?? ""
    if (!board || !file || !(Number.isInteger(box) && box > 0)) { console.error("usage: bun Live.ts correct <dir>/<board>.html --file=<corrected text> [--box=<n>, default 1] [--touches=\"<what changed>\"]"); process.exit(2) }
    const bad = boardArgError(board, []); if (bad) { console.error(bad); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir()
    try { const r = correctReply(dir, basename(board), box, readFileSync(file, "utf8"), touches); console.log(`corrected reply box ${r.box} of ${stem(board)}; the text before kept as the undo (${r.original.length} chars)`) } catch (e) { console.error((e as Error).message); process.exit(2) }
  } else if (cmd === "state") {
    // Their words as the server kept them, for when the browser lost its own copy.
    const [board] = args
    if (!board) { console.error("usage: bun Live.ts state <dir>/<board>.html [--at <iso>]"); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir(), at = rest.find((a, i) => rest[i - 1] === "--at") ?? rest.find((a) => a.startsWith("--at="))?.slice(5)
    const snap = stateOf(dir, board, at), file = join(boardHome(dir, board), `${stem(board)}.html`)
    if (!snap) { console.error(`no stored state for ${stem(board)}${at ? ` at or before ${at}` : ""}`); process.exit(1) }
    if (!existsSync(file)) { console.error(`${file} not found: the board's cards are needed to name its questions`); process.exit(1) }
    console.log(exportState(readFileSync(file, "utf8"), snap))
  } else if (cmd === "cards") {
    // the drawer's reader (demo#751): started detached by say and by a chat message, it asks gh and glab, read-only
    const refs = args.map(previewRef).filter((r): r is Ref => !!r)
    if (!refs.length) { console.error("usage: bun Live.ts cards <forge url>..."); process.exit(2) }
    console.log(JSON.stringify(gatherPreviews(refs, { timeoutMs: CARD_TIMEOUT_MS })))
  } else if (cmd === "url") {
    const dir = boardDir(args[0] && !args[0].endsWith(".html") ? args[0] : undefined), s = await running(dir)
    const board = args.find((a) => a.endsWith(".html"))
    if (!s) { console.error(`live server not running for ${dir}: bun Live.ts serve ${dir}`); process.exit(1) }
    // a board one folder down (forge/pr<N>/pr<N>.html) is addressed by its path from the served folder
    const path = board ? (board.includes("/") ? relative(dir, resolve(board)) : relative(dir, boardFile(dir, board) ?? join(dir, board))) : ""
    console.log(`http://127.0.0.1:${s.port}/${path.split("/").map(encodeURIComponent).join("/")}`)
  } else {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 8).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"))
  }
}
