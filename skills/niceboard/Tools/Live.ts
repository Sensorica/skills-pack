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
//                                           --window=<1m|200k|n> is the session's context window, so the page shows its fill as a
//                                           percentage; without it, the tokens used.
//   bun Live.ts say <board> "<text>"        my reply, drawn on that board's page (clears my status)
//   bun Live.ts status <board> "<doing>"    what I am working on, shown until my next say; no text clears it
//   bun Live.ts taken <board> <id> "<done>" what I did with a pin (p...) or a card (d<N>) they sent; no text clears it
//   bun Live.ts state <board> [--at <iso>]  their notes, picks and pins as the server kept them, in the export format
//   bun Live.ts url [dir] [board]           the live address of the folder or of one board
//
// The compiled .html stays the offline artefact: everything live is injected as the page is served.
// Events, one per line on tail:
//   LIVE <time> watching <dir>
//   SEND <time> <board> <n> lines           the user pressed Send; the answers follow on MORE lines
//   CHAT <time> <board> <n> lines [skill=<Name>]  the user wrote in the Claude drawer; the message follows on MORE lines; skill=<Name> when a word of it is /<Name> of an installed skill
//   MORE <line>                             one line of the answers, printed in the same write
// A running tail beats every 2 s into .live/listeners/<pid>.json (label, short session id, cwd basename,
// the boards it is bound to, since, beat, and how full its context window is, read from its own transcript); the page
// shows who listens and that fill, and a beat older than 8 s counts as gone.
// The page shows a send as received once a tail has drained it (.live/received/<board>.at), and keeps the whole
// conversation, their drawer messages and my replies, in <board>.replies.jsonl.
// Writes only inside dir: <board>.answers.md, <board>.answers-log.md, <board>.replies.jsonl, <board>.status.json, <board>.taken.json, <board>.state.json, <board>.state-history.jsonl, .live/.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve, sep } from "node:path"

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
const listenersDir = (dir: string) => join(liveDir(dir), "listeners")

/** How often a tail beats, and how old a beat may get before its tail counts as gone (crashed, killed, expired). */
export const BEAT_MS = 2000
export const STALE_MS = 8000

/** How full the watching session's context window is: input tokens of its last turn, and the window when known. */
export type Context = { used: number; window?: number; pct?: number }
/** What a tail says about itself, and all it says: nothing else about the session leaves the folder. */
export type Listener = { label: string; session: string; cwd: string; boards: string[]; since: string; beat: string; context?: Context }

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

/** A session's transcript, found by its full id under Claude Code's projects folder. */
export function transcriptOf(sessionId: string, root = join(homedir(), ".claude", "projects")): string | undefined {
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
      out.push({ label: l.label, session: String(l.session ?? ""), cwd: String(l.cwd ?? ""), boards, since: String(l.since ?? ""), beat: l.beat, ...(context ? { context } : {}) })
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
function ctx(l){var c=l.context;if(!c)return"";return c.pct!=null?"context "+c.pct+"% ("+k(c.used)+" of "+k(c.window)+")"+(c.pct>=80?", time to /compact in the terminal":""):"context "+k(c.used)+" used"}
if(!list||!list.length)return{on:false,short:"nobody listening",text:"nobody listening: a send waits until a session tails this folder",lines:["A send is kept and delivered by the next tail on this folder, from its mark."]};
return{on:true,short:"listening: "+list[0].label+(list[0].context&&list[0].context.pct!=null?" · "+list[0].context.pct+"%":"")+(list.length>1?" +"+(list.length-1):""),text:"listening: "+list.map(function(l){return l.label+" (since "+hm(l.since)+")"}).join(", "),
lines:list.map(function(l){return l.label+": session "+(l.session||"?")+", started in "+(l.cwd||"?")+", since "+hm(l.since)+", last beat "+hm(l.beat,1)+(l.context?", "+ctx(l):"")})}}`
const stem = (f: string) => basename(f).replace(/\.(plain\.)?html$|\.md$/, "")
/** say, status and taken name one board by its page. A folder, or a --board flag, used to write `<folder>.replies.jsonl` beside it, a file no page reads, so the reply never showed. */
export function boardArgError(board: string, words: string[]): string | null {
  if (!/\.(html|md)$/.test(board) || words.some((w) => w.startsWith("--board"))) return `"${board}" is not a board page: pass the page itself, e.g. .local/forge/pr382.html`
  return null
}

/** A board's file name from a query value: a bare name in dir, ending in .html, existing. */
function boardFile(dir: string, f: string | null): string | null {
  if (!f || f !== basename(f) || !f.endsWith(".html") || f.endsWith(".plain.html")) return null
  const p = join(dir, f)
  return existsSync(p) ? p : null
}

/** A file that exists, resolved through its symlinks, still inside dir: a PR's worktree is untrusted, and a link in it could name any file on the machine. */
export function realInside(dir: string, p: string): boolean {
  try { const d = realpathSync(dir), r = realpathSync(p); return r === d || r.startsWith(d + sep) } catch { return false }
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
export function cards(html: string): { id: string; q: string; o: string[] }[] {
  return html.split('<div class="dec" data-d="').slice(1).map((chunk) => {
    const id = chunk.slice(0, chunk.indexOf('"'))
    const q = decode(chunk.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? "").replace(/^\d+\.\s*/, "")
    const o = [...chunk.matchAll(/<input type="radio" name="d[^"]*" value="([^"]*)"/g)].map((m) => decode(m[1]!))
    return { id, q, o }
  })
}

const js = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")

/**
 * The page as served: the board plus the live layer. Pages that are not boards pass through.
 * `base` is where the page finds the /live endpoints: "/live/" under `serve`, a per-folder prefix
 * when another server (the dashboard's boards host) serves the board.
 */
export function inject(html: string, file: string, version: string, base = "/live/"): string {
  const key = html.match(/window\.BRAINSTORM_KEY=("(?:[^"\\]|\\.)*")/)?.[1]
  if (!key) return html
  const f = basename(file)
  // A board built with `drawer: off` (or --no-drawer) says so in window.BRAINSTORM_DRAWER: no tab, no drawer, no chat.
  const drawer = !/window\.BRAINSTORM_DRAWER=false/.test(html)
  // Before the runtime reads its state: mark what was sent as taken once a newer build has folded it, then move each stored pick, and each pin on a card, to the card that now carries
  // its question. A pin whose question is gone loses its key, so the runtime shows it as moved.
  const head = `<script>(function(){if(/[?&]ephemeral\\b/.test(location.search))return;try{var K=${key}+":v1",V=${js(version)},C=${js(cards(html))},LS=localStorage;
var raw=LS.getItem(K),sent=JSON.parse(LS.getItem(K+":sent")||"null");
var was=JSON.parse(LS.getItem(K+":cards")||"null"),st=raw?JSON.parse(raw):null;
// A send that a newer build has folded: what it carried is marked taken. Nothing they wrote is ever removed here.
if(sent&&V!==sent.v){if(st&&sent.items){st.taken=st.taken||{};sent.items.forEach(function(i){st.taken[i.key]=i.text})}LS.removeItem(K+":sent")}
if(st&&was){
// old card -> new card by question, in page order, so two cards asking the same question each keep their own writing
var byQ={},to={},opt={};for(var o in was)(byQ[was[o]]=byQ[was[o]]||[]).push(o);C.forEach(function(c){opt[c.id]=c.o;var l=byQ[c.q],m=l&&l.shift();if(m)to[m]=c.id});
if(st.dec){var dec={},orph=st.orphans||[];for(var id in st.dec){var v=st.dec[id],n=to[id];if(n){if(v&&v.pick&&opt[n].indexOf(v.pick)<0){orph.push({q:was[id],pick:v.pick,why:"option"});delete v.pick}dec[n]=v}
// a card whose question was reworded or removed keeps what they wrote, listed by the runtime as a comment whose place changed
else if(v&&(v.pick||v.note))orph.push({q:was[id]||"card "+id,pick:v.pick,note:v.note,why:"question"})}
st.orphans=orph;st.dec=dec}
(st.pins||[]).forEach(function(p){var a=p.a,k=a&&a.key&&a.key.slice(0,2)==="d:"&&a.key.slice(2);if(!k||!was[k])return;var n=to[k];if(n)a.key="d:"+n;else{delete a.key;a.i=-1}})}
// a state this load moved to new cards is newer than any copy an older tab still holds: stamp it, so that tab stops saving
if(st){var nj=JSON.stringify(st);if(nj!==raw){st.savedAt=new Date().toISOString();nj=JSON.stringify(st)}LS.setItem(K,nj)}
var map={};C.forEach(function(c){map[c.id]=c.q});LS.setItem(K+":cards",JSON.stringify(map))}catch(e){}})()</script>`
  const css = `<style>#liveSend{border-color:var(--accent,#c9a227)}#liveTab kbd{margin-left:.15rem;padding:0 .3rem;border:1px solid var(--line,#555);border-radius:3px;font:600 .68rem/1.4 system-ui,sans-serif;color:var(--dim,#999)}#liveSend kbd{margin-left:.45rem;padding:0 .3rem;border:1px solid var(--line,#555);border-radius:3px;font:600 .68rem/1.4 system-ui,sans-serif;color:var(--dim,#999)}#liveSend .dot{display:inline-block;width:.5rem;height:.5rem;margin-left:.45rem;vertical-align:middle;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveSend.on .dot{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveSend[data-state=busy],#liveSend[data-state=sent]{border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}#liveSend[data-state=ok]{border-color:var(--ok,#3fb950);color:var(--ok,#3fb950)}#liveSend[data-state=err]{border-color:#e5534b;color:#e5534b}#liveSend.flash{animation:liveFlash .6s}@keyframes liveFlash{0%{transform:scale(1)}40%{transform:scale(1.08)}100%{transform:scale(1)}}
body{padding-bottom:3.5rem}#liveWho{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:.35rem;font-family:system-ui,sans-serif;font-size:.8rem}#liveWho .pill{display:flex;align-items:center;gap:.4rem;max-width:100%;padding:.25rem .65rem;border-radius:999px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);box-shadow:0 4px 14px rgba(0,0,0,.3);cursor:pointer;font:inherit}#liveWho .pill .s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#liveWho i{flex:none;width:.55rem;height:.55rem;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveWho.on i{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveWho.busy i{background:var(--accent,#c9a227);border-color:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}#liveWho .det{width:max-content;max-width:min(26rem,calc(100vw - 32px));padding:.5rem .7rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.35);line-height:1.4}#liveWho .det p{margin:.15rem 0;overflow-wrap:anywhere}#liveWho .det[hidden]{display:none}
#liveTab{position:fixed;right:16px;bottom:16px;z-index:51;display:flex;align-items:center;gap:.4rem;padding:.35rem .8rem;border-radius:999px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--accent,#c9a227);box-shadow:0 4px 14px rgba(0,0,0,.35);font:600 .85rem system-ui,sans-serif;cursor:pointer}#liveTab i{flex:none;width:.55rem;height:.55rem;border-radius:50%;box-sizing:border-box;border:2px solid var(--dim,#888)}#liveTab.on i{background:var(--ok,#3fb950);border-color:var(--ok,#3fb950)}#liveTab.busy i{background:var(--accent,#c9a227);border-color:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}#liveTab .n{min-width:1.1rem;padding:0 .3rem;border-radius:999px;background:var(--accent,#c9a227);color:#111;font-size:.72rem;text-align:center}#liveTab .n[hidden]{display:none}
#liveSay{position:fixed;top:0;right:0;z-index:60;width:min(26rem,100vw);height:100vh;display:flex;flex-direction:column;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border-left:3px solid var(--accent,#c9a227);box-shadow:-8px 0 24px rgba(0,0,0,.45);transform:translateX(100%);transition:transform .22s ease,visibility 0s linear .22s;font-family:system-ui,sans-serif;visibility:hidden}#liveSay.open{transform:none;visibility:visible;transition:transform .22s ease,visibility 0s}@media (prefers-reduced-motion:reduce){#liveSay,#liveSay.open{transition:none}}#liveSay header{display:flex;align-items:baseline;gap:.5rem;padding:.7rem .9rem;border-bottom:1px solid var(--line,#444)}#liveSay header b{color:var(--accent,#c9a227);font-size:1rem}#liveSay header .hint{flex:1;color:var(--dim,#999);font-size:.75rem}#liveSay .x{cursor:pointer;color:var(--dim,#999);background:none;border:0;font-size:1.2rem}#liveMsgs{flex:1;overflow:auto;padding:.6rem .9rem;display:flex;flex-direction:column;gap:.5rem}#liveMsgs .m{max-width:88%;padding:.45rem .65rem;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.92rem;line-height:1.4}#liveMsgs .m code{font:.85em ui-monospace,monospace;padding:0 .2rem;border-radius:3px;background:rgba(127,127,127,.18)}#liveMsgs .m a{color:color-mix(in srgb,var(--accent,#c9a227) 45%,var(--ink,#eee));text-decoration:underline;text-underline-offset:2px}#liveMsgs .m small{display:block;color:color-mix(in srgb,var(--dim,#999) 55%,var(--ink,#eee));font-size:.7rem;margin-bottom:.15rem}#liveMsgs .me{align-self:flex-start;background:rgba(127,127,127,.12);border-left:3px solid var(--accent,#c9a227)}#liveMsgs .you{align-self:flex-end;background:rgba(63,185,80,.12);border-right:3px solid var(--ok,#3fb950)}#liveMsgs .empty{color:var(--dim,#999);font-size:.85rem}#liveChat{display:flex;gap:.5rem;padding:.6rem .9rem;border-top:1px solid var(--line,#444)}#liveChat textarea{flex:1;resize:vertical;min-height:2.6rem;max-height:40vh;padding:.4rem .5rem;background:var(--bg,#111);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:4px;font:inherit;font-size:.9rem}
#liveChat{position:relative}#liveSkills{position:absolute;left:.9rem;right:.9rem;bottom:100%;margin:0 0 .25rem;padding:.2rem 0;list-style:none;max-height:14rem;overflow:auto;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-radius:6px;box-shadow:0 -6px 18px rgba(0,0,0,.35);font-size:.85rem}#liveSkills[hidden]{display:none}#liveSkills li{display:flex;gap:.6rem;align-items:baseline;padding:.25rem .6rem;cursor:pointer}#liveSkills li b{flex:none;color:var(--accent,#c9a227)}#liveSkills li span{color:var(--dim,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#liveSkills li.on{background:rgba(127,127,127,.2)}
#liveBusy{margin:0;padding:.35rem .9rem;color:color-mix(in srgb,var(--accent,#c9a227) 45%,var(--ink,#eee));font-size:.82rem;font-style:italic}#liveBusy[hidden]{display:none}#liveBusy::before{content:"";display:inline-block;width:.5rem;height:.5rem;margin-right:.45rem;border-radius:50%;background:var(--accent,#c9a227);animation:livePulse 1.2s ease-in-out infinite}@keyframes livePulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1.1)}}
#liveToasts{position:fixed;right:16px;bottom:3.6rem;z-index:52;display:flex;flex-direction:column;align-items:flex-end;gap:.4rem;max-width:min(24rem,calc(100vw - 32px))}#liveToasts .t{padding:.5rem .75rem;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border:1px solid var(--line,#444);border-left:3px solid var(--accent,#c9a227);border-radius:4px;box-shadow:0 6px 18px rgba(0,0,0,.45);font:.88rem/1.4 system-ui,sans-serif;cursor:pointer;white-space:pre-wrap;overflow-wrap:anywhere}#liveToasts .t b{color:var(--accent,#c9a227);margin-right:.35rem}</style>`
  // After the runtime: Send with its receipt, the reload that waits for them, and the Claude drawer.
  const drawerHtml = !drawer ? "" : `<div id="liveSay" role="complementary" aria-label="Claude conversation"><header><b>Claude</b><button class="x" type="button" title="close (Esc)">×</button></header><div id="liveMsgs" aria-live="polite"></div><p id="liveBusy" hidden></p><form id="liveChat"><textarea rows="2" placeholder="General comments for Claude · Enter sends, Shift+Enter new line · Ctrl+K opens this"></textarea><button class="btn" type="submit">Send</button></form></div><button id="liveTab" type="button" aria-expanded="false" title="the conversation with Claude (Ctrl+K)"><i aria-hidden="true"></i>Claude<kbd>Ctrl+K</kbd><span class="n" hidden></span></button>`
  const body = `${drawerHtml}<div id="liveToasts" aria-live="polite"></div><script>(function(){var D=${drawer},F=${js(f)},K=${key}+":v1",V=${js(version)},E=/[?&]ephemeral\\b/.test(location.search),LS=window.localStorage,SS;try{SS=window.sessionStorage}catch(e){}
var bar=document.querySelector(".bar"),copy=document.getElementById("copyAll"),saved=document.getElementById("saved");
var b=document.createElement("button");b.className="btn";b.id="liveSend";b.innerHTML='<span class="l">Send to Claude</span><kbd>Ctrl+Shift+Enter</kbd><i class="dot" aria-hidden="true"></i>';var tip="Send your answers to the session watching this board (Ctrl+Shift+Enter)";b.title=tip;var lbl=b.firstChild;
if(copy)copy.parentNode.insertBefore(b,copy.nextSibling);else if(bar)bar.appendChild(b);
// Who listens: a dot on Send and on the Claude tab, and in the drawer a line that opens on the detail (2026-10-12:
// one place for Claude, not a third corner). Copy my answers is the fallback for when nobody does.
var w=document.createElement("div");w.id="liveWho";w.innerHTML='<button class="pill" type="button" aria-expanded="false"><i aria-hidden="true"></i><span class="s" role="status">checking who listens</span></button><div class="det" hidden></div>';var hd=D?document.querySelector("#liveSay header"):null;if(hd)hd.insertBefore(w,hd.lastChild);
var pill=w.firstChild,ws=pill.lastChild,det=w.lastChild;pill.onclick=function(){det.hidden=!det.hidden;pill.setAttribute("aria-expanded",String(!det.hidden))};
${WHO_JS}
function esc(s){return String(s).replace(/[&<>]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;"}[c]})}
var on=null;function show(s){on=s.on;w.classList.toggle("on",!!s.on);b.classList.toggle("on",!!s.on);var tb=document.getElementById("liveTab");if(tb){tb.classList.toggle("on",!!s.on);tb.title=s.text}if(copy)copy.hidden=s.on===true&&!failed;if(ws.textContent!==s.short)ws.textContent=s.short;pill.title=[s.text].concat(s.lines).join("\\n");b.title=tip+"\\n"+s.text;det.innerHTML="<p><b>"+esc(s.text)+"</b></p>"+s.lines.map(function(l){return"<p>"+esc(l)+"</p>"}).join("")}
function listen(){fetch("/live/listeners?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){show(who(j.listeners))}).catch(function(){show({on:null,short:"live server not answering",text:"live server not answering",lines:["Is bun Live.ts serve still running for this folder?"]});on=null})}
listen();setInterval(listen,3000);document.addEventListener("visibilitychange",function(){if(!document.hidden)listen()});
function note(t){if(saved)saved.textContent=E?t+" (ephemeral view: nothing you write here is kept, a reload loses it)":t}
function hm(){var d=new Date();return("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2)}
var toasts=document.getElementById("liveToasts");
function toast(t,ms){var d=document.createElement("div");d.className="t";d.title="click to dismiss";d.innerHTML="<b>Claude</b>"+esc(t.length>220?t.slice(0,220)+"…":t);d.onclick=function(){d.remove()};toasts.insertBefore(d,toasts.firstChild);setTimeout(function(){d.remove()},ms||(D?9000:30000))}
// Send: one press is one send (held keys repeat), the button says sent, then received once a session has drained it.
var state0="Send to Claude",failed=false,inflight=false,pending=null,pendingItems=[],resetT=0;
function state(t,c){lbl.textContent=t;if(c)b.setAttribute("data-state",c);else b.removeAttribute("data-state")}
function send(){if(inflight)return;var txt=window.brainstormAnswers?window.brainstormAnswers():"";var rest=txt.split("\\n").slice(1).filter(function(l){return l.trim()&&!/^- (Left open|Already received)/.test(l)});
if(!rest.length){note("nothing to send yet: pick, write or pin something first");return}
inflight=true;b.disabled=true;b.classList.remove("flash");void b.offsetWidth;b.classList.add("flash");state("sending…","busy");
// what the send holds is read before it leaves: the board may change while the request is in flight
var items0=window.brainstormItems?window.brainstormItems():[];
fetch("/live/send?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:txt}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(j){
if(!E){try{LS.setItem(K+":sent",JSON.stringify({v:V,items:items0}))}catch(e){}}
failed=false;pending=j.at;pendingItems=items0;state(on===false?"sent "+hm()+", waiting for a listener":"sent "+hm(),"sent");note(on===false?"sent "+hm()+": nobody listening yet, it waits until a session tails this folder":"sent "+hm())}).catch(function(e){state("not sent","err");failed=true;if(copy)copy.hidden=false;var m="not sent, "+(/^\\d+$/.test(e.message)?"the server refused it ("+e.message+")":e instanceof SyntaxError?"the server answered something unreadable":"the live server is not answering")+": your answers are still on this page, press copy my answers before reloading";note(m);toast(m,30000)}).then(function(){inflight=false;b.disabled=false})}
b.onclick=send;document.addEventListener("keydown",function(e){if(e.key==="Enter"&&e.shiftKey&&(e.ctrlKey||e.metaKey)){e.preventDefault();if(!e.repeat)send()}});
var typed=0;document.addEventListener("input",function(){typed=Date.now()},true);document.addEventListener("keydown",function(){typed=Date.now()},true);
function busy(){var a=document.activeElement;if(Date.now()-typed<5000)return true;var dt=document.querySelector("#liveChat textarea");if(dt&&dt.value.trim())return true;if(!a||a===document.body)return false;return a.isContentEditable||!!(a.closest&&a.closest(".excalidraw"))}
var due=false;
// Received: each pin and card note that was in the send is marked taken (until they edit it again) and is not
// sent twice. Nothing they wrote is removed: sent items stay on the board, marked, and a rebuilt page marks them too.
function received(){gotAt=new Date().toISOString();var items=pendingItems;pending=null;pendingItems=[];state("received by Claude "+hm(),"ok");resetT=setTimeout(function(){state(state0)},6000);
toast("received your answers");if(window.brainstormTake)window.brainstormTake(items);if(!E){try{LS.removeItem(K+":sent")}catch(e){}}}
setInterval(function(){if(!pending)return;fetch("/live/received?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){if(pending&&j.at&&j.at>=pending)received()}).catch(function(){})},1500);
// A send of a given text, apart from the board's answers: the runtime's tray of moved comments hands its items over with it
//. done(err) on failure, done(null,"sent"), then done(null,"received") once a tail has drained it.
window.liveHandOver=function(txt,done){fetch("/live/send?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:txt}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(j){done(null,"sent");var iv=setInterval(function(){fetch("/live/received?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(k){if(k.at&&k.at>=j.at){clearInterval(iv);done(null,"received")}}).catch(function(){})},1500)}).catch(function(e){done(e)})};
// Reactive: when the board is rebuilt, the new build is fetched and patched into the page, zone by zone, so what they are
// typing, their focus, scroll, popups, the drawer and their stored state are never touched. A change that cannot be patched
// safely (the runtime or styles changed, a card or a figure was added, removed or reworded) falls back to a reload once they are idle.
var base=null,patching=false,KEEP=/(^| )(mine|takenmark)( |$)/,SKIPA={style:1,contenteditable:1},RTC={done:1,sel:1,mine:1,on:1,open:1,"pin-target":1,"pin-hover":1,taken:1,solo:1,fx:1,picking:1,dark:1};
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
function swap(t){var nv=/V=("[^"]*"),C=/.exec(t);if(!base||!nv)return false;var a=parse(base),b=parse(t);
// a board that keeps its content as data (the PR template) swaps it in itself and redraws; same styles required
if(window.brainstormSwap){if(styles(a)!==styles(b))return false;var ok=false;try{ok=window.brainstormSwap(b,a)}catch(e){ok=false}if(ok){base=t;V=JSON.parse(nv[1]);document.title=b.title}return ok}
if(scripts(a)!==scripts(b)||styles(a)!==styles(b))return false;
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
try{plan.forEach(function(f){f()})}catch(e){return false}
var sk={};all(b,".sticky[data-k]").forEach(function(n){sk[n.dataset.k]=n.innerHTML});
base=t;V=JSON.parse(nv[1]);document.title=b.title;if(window.brainstormPatched)window.brainstormPatched(sk);return true}
function boardUrl(){return"/"+encodeURIComponent(F)}
function baseline(){if(E)return;fetch(boardUrl(),{cache:"no-store"}).then(function(r){return r.text()}).then(function(t){var m=/V=("[^"]*"),C=/.exec(t);if(m&&JSON.parse(m[1])===V)base=t}).catch(function(){})}
function patchTo(){if(patching)return;patching=true;fetch(boardUrl(),{cache:"no-store"}).then(function(r){return r.text()}).then(function(t){if(!swap(t))due=true}).catch(function(){due=true}).then(function(){patching=false})}
baseline();
setInterval(function(){fetch("/live/version?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.text()}).then(function(n){if(n&&n!==V&&!due&&!patching){if(E||!base)due=true;else patchTo()}if(due&&!busy()){try{sessionStorage.setItem(K+":reloaded","1")}catch(e){}location.reload()}}).catch(function(){})},2000);
// after a reload made by a rebuild, say so once, so a page that changed under them never looks like nothing happened
try{if(sessionStorage.getItem(K+":reloaded")){sessionStorage.removeItem(K+":reloaded");note("updated to the latest build "+hm())}}catch(e){}
// The drawer: the whole conversation, both sides, and a chat for general comments.
var box=document.getElementById("liveSay"),msgs=document.getElementById("liveMsgs"),tab=document.getElementById("liveTab"),badge=tab&&tab.lastChild,form=document.getElementById("liveChat"),ta=form&&form.firstChild,list=[],first=true,isOpen=false;
function readAt(){try{return LS.getItem(K+":read")||""}catch(e){return""}}
function setOpen(o){isOpen=o;box.classList.toggle("open",o);tab.setAttribute("aria-expanded",String(o));if(SS)try{SS.setItem(K+":drawer",o?"1":"")}catch(e){}if(o){var last=list.length?list[list.length-1].at:"";try{if(last&&!E)LS.setItem(K+":read",last)}catch(e){}badge.hidden=true;msgs.scrollTop=msgs.scrollHeight;ta.focus()}}
if(D){tab.onclick=function(){setOpen(!isOpen)};document.addEventListener("keydown",function(e){if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&(e.key==="k"||e.key==="K")){e.preventDefault();if(isOpen&&document.activeElement===ta)setOpen(false);else{if(!isOpen)setOpen(true);if(ta)ta.focus()}}});box.querySelector(".x").onclick=function(){setOpen(false)};document.addEventListener("keydown",function(e){if(e.key==="Escape"&&isOpen&&box.contains(document.activeElement))setOpen(false)})}
// My replies carry the usual output format: bold, italics, code, markdown links and bare URLs render, links open in a new tab; lines and bullets keep their breaks. A link to the board's own code, [label](#f=path:line) or (#r=path:line), stays on the page and opens that file at that line.
function md(t){return esc(t).replace(/\\x60([^\\x60\\n]+)\\x60/g,"<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g,"<b>$1</b>").replace(/(^|[\\s(])\\*([^*\\s][^*\\n]*?)\\*(?=[\\s.,;:!?)]|$)/g,"$1<i>$2</i>").replace(/\\[([^\\]\\n]+)\\]\\((#[fr]=[^)\\s"]+)\\)/g,'<a href="$2">$1</a>').replace(/\\[([^\\]\\n]+)\\]\\((https?:[^)\\s]+)\\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/(^|[^"=>])(https?:\\/\\/[^\\s<)]+[^\\s<).,;:!?])/g,'$1<a href="$2" target="_blank" rel="noopener">$2</a>')}
function render(){if(!D)return;msgs.innerHTML=list.length?list.map(function(m){var you=m.who==="you";return'<div class="m '+(you?"you":"me")+'"><small>'+(you?"you":"Claude")+" · "+esc(m.time)+"</small>"+(you?esc(m.text):md(m.text))+"</div>"}).join(""):'<p class="empty">Nothing yet. Write here for anything that is not about one card or pin.</p>';msgs.scrollTop=msgs.scrollHeight}
function unread(){var r=readAt();return list.filter(function(m){return m.who!=="you"&&m.at>r}).length}
function replies(){fetch("/live/replies?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(l){if(!Array.isArray(l))return;var fresh=first?[]:l.slice(list.length);var changed=l.length!==list.length;list=l;if(changed||first)render();
fresh.forEach(function(m){if(m.who!=="you"&&!isOpen)toast(m.text)});if(isOpen){var last=list.length?list[list.length-1].at:"";try{if(last&&!E)LS.setItem(K+":read",last)}catch(e){}}if(D){var n=isOpen?0:unread();badge.textContent=String(n);badge.hidden=!n}first=false}).catch(function(){})}
if(D)form.onsubmit=function(e){e.preventDefault();var t=ta.value.trim();if(!t)return;ta.disabled=true;fetch("/live/send?kind=chat&f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"text/markdown;charset=utf-8"},body:t}).then(function(r){if(!r.ok)throw new Error(r.status);ta.value="";replies()}).catch(function(err){toast("not sent, "+(/^\\d+$/.test(err.message)?"the server refused it ("+err.message+")":"the live server is not answering")+": your message is still in the box",30000)}).then(function(){ta.disabled=false;ta.focus()})};
// Skills by "/": a / that starts a word, anywhere in the message, lists the installed skills, filtered as they type
//. The word is the one the caret is in.
var sk={list:null,items:[],at:0,ul:null};
function skOpen(){return!!sk.ul&&!sk.ul.hidden}
function skClose(){if(sk.ul)sk.ul.hidden=true}
function skLoad(){if(sk.list)return;sk.list=[];fetch("/live/skills",{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){sk.list=(j&&j.skills)||[];skShow()}).catch(function(){})}
function skTok(){var v=ta.value,end=ta.selectionStart==null?v.length:ta.selectionStart,i=end;while(i>0&&" \\t\\n".indexOf(v.charAt(i-1))<0)i--;return v.charAt(i)==="/"?{from:i,to:end,q:v.slice(i+1,end)}:null}
function skShow(){var t=skTok();if(!t||!sk.list){skClose();return}var q=t.q.toLowerCase();
var hit=sk.list.filter(function(x){return x.name.toLowerCase().indexOf(q)===0}).concat(sk.list.filter(function(x){var n=x.name.toLowerCase();return n.indexOf(q)>0}));sk.items=hit.slice(0,8);
if(!sk.items.length){skClose();return}
if(!sk.ul){sk.ul=document.createElement("ul");sk.ul.id="liveSkills";sk.ul.setAttribute("role","listbox");form.appendChild(sk.ul)}
sk.ul.innerHTML="";sk.at=Math.min(sk.at,sk.items.length-1);
sk.items.forEach(function(x,i){var li=document.createElement("li"),b=document.createElement("b"),d=document.createElement("span");li.setAttribute("role","option");b.textContent="/"+x.name;d.textContent=x.description;li.appendChild(b);li.appendChild(d);if(i===sk.at)li.className="on";li.onmousedown=function(e){e.preventDefault();skPick(i)};sk.ul.appendChild(li)});sk.ul.hidden=false}
function skPick(i){var x=sk.items[i],t=skTok();if(!x||!t)return;var v=ta.value,ins="/"+x.name+" ";ta.value=v.slice(0,t.from)+ins+v.slice(t.to).replace(/^ /,"");skClose();ta.focus();var c=t.from+ins.length;try{ta.setSelectionRange(c,c)}catch(e){}}
if(D){ta.addEventListener("input",function(){sk.at=0;if(skTok())skLoad();skShow()});ta.addEventListener("focus",function(){if(skTok())skLoad()});ta.addEventListener("click",skShow)}
if(D)ta.addEventListener("keydown",function(e){if(skOpen()){var n=sk.items.length;if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();sk.at=(sk.at+(e.key==="ArrowDown"?1:n-1))%n;skShow();return}if(e.key==="Enter"||e.key==="Tab"){e.preventDefault();skPick(sk.at);return}if(e.key==="Escape"){e.preventDefault();e.stopPropagation();skClose();return}}
if(e.key==="Enter"&&!e.shiftKey&&!e.altKey){e.preventDefault();e.stopPropagation();form.requestSubmit?form.requestSubmit():form.onsubmit(e)}});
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
// that lost its copy is offered the server's, never silently.
var SD=window.BRAINSTORM_STATE_DELAY!=null?window.BRAINSTORM_STATE_DELAY:1000,stT=0,stJson="";
var stBad=false;
// keepalive lets a push outlive the page, but the fetch spec refuses a keepalive body over 64 KiB (bytes, not characters): only a small state uses it
function pushState(){if(!stJson)return;var j=stJson;stJson="";fetch("/live/state?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:j,keepalive:new TextEncoder().encode(j).length<60000}).then(function(r){if(!r.ok)throw new Error(r.status);stBad=false}).catch(function(e){if(!stBad)toast("server copy not kept, "+(/^\\d+$/.test(e&&e.message)?"the server refused it ("+e.message+")":"the live server is not answering")+": your answers are still saved in this browser");stBad=true})}
if(!E){window.brainstormOnReset=function(){clearTimeout(stT);stJson="";fetch("/live/state?f="+encodeURIComponent(F),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({savedAt:new Date().toISOString()}),keepalive:true}).catch(function(){})};window.brainstormOnSave=function(json){stJson=json;clearTimeout(stT);stT=setTimeout(pushState,SD)};document.addEventListener("visibilitychange",function(){if(document.hidden){clearTimeout(stT);pushState()}})}
function content(s){return!!(s&&((s.dec&&Object.keys(s.dec).some(function(k){var d=s.dec[k];return d&&(d.pick||d.note)}))||(s.pins&&s.pins.length)||(s.orphans&&s.orphans.length)||(s.comment&&String(s.comment).trim())||(s.reply&&Object.keys(s.reply).some(function(k){return String(s.reply[k]).trim()}))||(s.added&&Object.keys(s.added).some(function(k){return s.added[k]&&s.added[k].length}))))}
function mine(){try{return JSON.parse(LS.getItem(K)||"null")}catch(e){return null}}
function offer(){if(E)return;fetch("/live/state?f="+encodeURIComponent(F),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){var sv=j&&j.state;if(!content(sv))return;var b=mine(),bAt=b&&b.savedAt||"",sAt=sv.savedAt||j.at||"";
if(!(!content(b)||(bAt&&bAt<sAt)))return;try{if(SS&&SS.getItem(K+":norestore")===sAt)return}catch(e){}
var n=0,pn=(sv.pins||[]).length;Object.keys(sv.dec||{}).forEach(function(k){var d=sv.dec[k];if(d&&d.note)n++;if(d&&d.pick)n++});
var bar=document.createElement("div");bar.id="liveRestore";bar.setAttribute("role","alert");bar.style.cssText="position:fixed;top:0;left:0;right:0;z-index:70;display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;padding:.5rem 16px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);border-bottom:3px solid var(--accent,#c9a227);font:.9rem system-ui,sans-serif";
var msg=document.createElement("span");msg.style.flex="1";var t=new Date(sAt);msg.textContent=(content(b)?"This browser holds an older copy of your answers. ":"This browser holds no copy of your answers. ")+"The live server kept one from "+(isNaN(t)?sAt:("0"+t.getHours()).slice(-2)+":"+("0"+t.getMinutes()).slice(-2))+": "+n+" note"+(n===1?"":"s")+" and pick"+(n===1?"":"s")+", "+pn+" pin"+(pn===1?"":"s")+".";
var yes=document.createElement("button"),no=document.createElement("button");yes.className=no.className="btn";yes.type=no.type="button";yes.textContent="Restore";no.textContent="Not now";
yes.onclick=function(){var b2=mine();if(content(b2)&&(b2.savedAt||"")>=sAt){msg.textContent="This browser already holds a newer copy: nothing restored.";yes.remove();return}try{LS.setItem(K,JSON.stringify(sv))}catch(e){msg.textContent="This browser refuses storage: use bun Live.ts state to read the copy.";return}location.reload()};
no.onclick=function(){try{if(SS)SS.setItem(K+":norestore",sAt)}catch(e){}bar.remove()};
bar.appendChild(msg);bar.appendChild(yes);bar.appendChild(no);document.body.appendChild(bar)}).catch(function(){})}
offer();
try{if(D&&SS&&SS.getItem(K+":drawer"))setOpen(true)}catch(e){}
replies();setInterval(replies,3000)})()</script>`
  // the first <head> and </head> are the page's own; inlined scripts carry later copies, and the real </body> is the last
  const out = html.replace("<head>", `<head>${head}`).replace("</head>", `${css}</head>`)
  const end = out.lastIndexOf("</body>")
  const page = end < 0 ? out + body : out.slice(0, end) + body + out.slice(end)
  return base === "/live/" ? page : page.replaceAll('fetch("/live/', `fetch(${JSON.stringify(base).slice(0, -1)}`)
}

function index(dir: string): string {
  const boards = readdirSync(dir).filter((f) => f.endsWith(".html") && !f.endsWith(".plain.html")).sort()
  const li = boards.map((f) => `<li><a href="/${encodeURIComponent(f)}">${f}</a></li>`).join("")
  return `<!doctype html><meta charset="utf-8"><title>Live boards</title><style>body{font-family:system-ui,sans-serif;background:#111;color:#ddd;padding:1rem 16px}a{color:#c9a227}</style><h1>Live boards in ${basename(dir)}</h1><ul>${li || "<li>no board yet</li>"}</ul>`
}

export function event(dir: string, e: Record<string, unknown>) {
  mkdirSync(liveDir(dir), { recursive: true })
  appendFileSync(eventsFile(dir), JSON.stringify({ at: new Date().toISOString(), time: now(), ...e }) + "\n")
}

/** A send repeated with the same text inside this window is dropped as the same send. */
export const DEDUPE_MS = 5000

/** The newest send of a board a tail has drained, as the page's receipt; empty when none. */
export function receivedAt(dir: string, board: string): string {
  try { return readFileSync(receiptFile(dir, board), "utf8").trim() } catch { return "" }
}
// One small file per board: tails draining at the same moment never overwrite each other's receipt.
const receiptFile = (dir: string, board: string) => join(liveDir(dir), "received", `${basename(board)}.at`)

/** What I said I did with each pin and card note they sent, keyed as the page keys them: `p:<pin id>` or `d:<the card's question>`. */
export type Taken = Record<string, { at: string; text: string }>
const takenFile = (dir: string, board: string) => join(dir, `${stem(board)}.taken.json`)
export function takenOf(dir: string, board: string): Taken {
  try { const t = JSON.parse(readFileSync(takenFile(dir, board), "utf8")); return t && typeof t === "object" && !Array.isArray(t) ? t : {} } catch { return {} }
}

/** Record (or, with no text, clear) what I did with one item. A card is named `d<N>` as in the send and stored by its question, so a rebuild that renumbers the cards keeps the mark on the right one. */
export function markTaken(dir: string, board: string, id: string, text: string): string {
  let key: string
  if (/^d\d+$/.test(id)) {
    const html = readFileSync(join(dir, `${stem(board)}.html`), "utf8")
    const card = cards(html).find((c) => c.id === id.slice(1))
    if (!card) throw new Error(`no card ${id} on ${board}`)
    key = `d:${card.q.replace(/\s+/g, " ")}`
  } else if (/^p[0-9a-z]+$/.test(id)) key = `p:${id}`
  else throw new Error(`"${id}" is neither a pin id (p...) nor a card (d<N>)`)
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
const stateFile = (dir: string, board: string) => join(dir, `${stem(board)}.state.json`)
const historyFile = (dir: string, board: string) => join(dir, `${stem(board)}.state-history.jsonl`)
export type Snapshot = { at: string; state: Record<string, any> }

export function stateOf(dir: string, board: string, at?: string): Snapshot | null {
  try {
    if (!at) return JSON.parse(readFileSync(stateFile(dir, board), "utf8"))
    let found: Snapshot | null = null
    for (const l of readFileSync(historyFile(dir, board), "utf8").split("\n").filter(Boolean)) { try { const e = JSON.parse(l); if (e.at <= at) found = e } catch {} }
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

/** A stored state in the export format "copy my answers" produces, built from the compiled board's cards, so words can be recovered without the browser. */
export function exportState(html: string, snap: Snapshot): string {
  const st = snap.state, flat = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim()
  const taken = (st.taken ?? {}) as Record<string, string>
  const out = [`## My answers (recovered from the server copy of ${snap.at})`, ""]
  const open: string[] = []
  for (const c of cards(html)) {
    const d = st.dec?.[c.id] ?? {}, note = flat(d.note)
    if (!d.pick && !note) { open.push(c.id); continue }
    out.push(`- **${c.id}. ${c.q}** ${d.pick || "(no pick)"}${note ? `\n  - Note (refines or overrides the pick): ${note}${taken[`d:${c.q}`] === note ? " (marked taken)" : ""}` : ""}`)
  }
  if (open.length) out.push(`- Left open: ${open.join(", ")}`)
  const added = Object.values(st.added ?? {}).flat().map((i: any) => flat(i.md ?? String(i.html ?? "").replace(/<[^>]+>/g, " "))).filter(Boolean)
  if (added.length) { out.push("", "### Stickies I added"); added.forEach((t) => out.push(`- ${t}`)) }
  for (const [k, sc] of Object.entries((st.scenes ?? {}) as Record<string, any>)) {
    const base = (st.base?.[k] ?? {}) as Record<string, string>
    const texts = ((sc?.elements ?? []) as any[]).filter((e) => e?.text && base[e.id] !== e.text).map((e) => flat(e.text))
    if (texts.length) { out.push("", `### What I sketched on ${k}`); texts.forEach((t) => out.push(`- ${t}`)) }
  }
  if (st.pins?.length) {
    out.push("", "### Comments I pinned on the board")
    st.pins.forEach((p: any, i: number) => out.push(`- ${i + 1}. [${p.id}] On **${p.where ?? ""}**${p.label ? `, “${p.label}”` : ""}: ${String(p.text).replace(/\n/g, "\n  ")}${taken[`p:${p.id}`] === p.text ? " (marked taken)" : ""}`))
  }
  if (st.orphans?.length) {
    out.push("", "### Cards whose question or answer changed")
    st.orphans.forEach((o: any) => out.push(`- **${o.q}**${o.pick ? ` I had picked: ${o.pick}` : ""}${o.why === "option" ? " (that option no longer exists)" : " (the question changed or is gone)"}${flat(o.note) ? `\n  - Note: ${flat(o.note)}` : ""}`))
  }
  for (const [k, t] of Object.entries((st.reply ?? {}) as Record<string, string>)) if (String(t).trim()) out.push("", `### My reply (${k})`, "", String(t).replace(/\s+$/, ""))
  if (flat(st.comment)) out.push("", "### General comments", "", String(st.comment).trim())
  return out.join("\n")
}

/** The skills a chat message can name: name and a one-line description from each SKILL.md frontmatter, nothing else. The folder is the skills folder of the Claude Code home, or NICEBOARD_SKILLS_DIR. */
export type Skill = { name: string; description: string }
let skillCache: { dir: string; mtime: number; at: number; list: Skill[] } | null = null
export function skills(): Skill[] {
  const dir = resolve(process.env.NICEBOARD_SKILLS_DIR || join(homedir(), ".claude", "skills"))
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

/**
 * The /live endpoints of one folder of boards, for any server: `serve` here, the dashboard's boards
 * host there. `path` is the request path with its prefix already reduced to "/live/<endpoint>";
 * null when the path is not a /live one. The caller owns the Host and Origin guards.
 */
export async function liveResponse(dir: string, req: Request, path: string, lastSent: Map<string, { text: string; at: string; t: number }>): Promise<Response | null> {
  const url = new URL(req.url)
  const nostore = { "cache-control": "no-store" }
  if (path === "/live/ping") return new Response("ok", { headers: nostore })
  if (path === "/live/listeners") {
    const f = url.searchParams.get("f")
    return Response.json({ listeners: listeners(dir, Date.now(), f ? boardName(f) : undefined), staleMs: STALE_MS }, { headers: nostore })
  }
  if (path === "/live/skills") return Response.json({ skills: skills() }, { headers: nostore })
  if (path.startsWith("/live/")) {
    const file = boardFile(dir, url.searchParams.get("f"))
    if (!file) return new Response("no such board", { status: 404 })
    // a PR board's Viewed tick, mirrored on GitHub; the file must be one of the PR's changed files
    if (path === "/live/pr/viewed" && req.method === "POST") {
      try {
        const data = JSON.parse(readFileSync(join(dir, `${stem(file)}.pr.json`), "utf8")) as { repo: string; number: number; files: { path: string }[] }
        const p = url.searchParams.get("path") ?? "", on = url.searchParams.get("viewed") === "1"
        if (!data.files.some((f) => f.path === p)) return Response.json({ ok: false, error: "not a changed file of this PR" }, { status: 400, headers: nostore })
        const { setViewed } = await import("./pr/Forge.ts")
        return Response.json({ ok: await setViewed(data.repo, data.number, p, on) }, { headers: nostore })
      } catch (e) { return Response.json({ ok: false, error: (e as Error).message }, { status: 500, headers: nostore }) }
    }
    if (path === "/live/version") return new Response(String(statSync(file).mtimeMs), { headers: nostore })
    if (path === "/live/replies") {
      const p = join(dir, `${stem(file)}.replies.jsonl`)
      // a half-written or damaged line is skipped, never an error for the whole conversation
      const list: unknown[] = []
      if (existsSync(p)) for (const l of readFileSync(p, "utf8").split("\n").filter(Boolean)) { try { list.push(JSON.parse(l)) } catch {} }
      return Response.json(list, { headers: nostore })
    }
    if (path === "/live/state") {
      if (req.method === "POST") {
        const text = await req.text()
        if (text.length > STATE_MAX) return new Response("state too large", { status: 413 })
        return saveState(dir, basename(file), text) ? Response.json({ ok: true }, { headers: nostore }) : new Response("not a board state", { status: 400 })
      }
      return Response.json(stateOf(dir, basename(file)) ?? {}, { headers: nostore })
    }
    if (path === "/live/taken") return Response.json(takenOf(dir, basename(file)), { headers: nostore })
    if (path === "/live/received") return Response.json({ at: receivedAt(dir, basename(file)) }, { headers: nostore })
    if (path === "/live/status") {
      let st: unknown = {}
      try { st = JSON.parse(readFileSync(join(dir, `${stem(file)}.status.json`), "utf8")) } catch {}
      return Response.json(st, { headers: nostore })
    }
    if (path === "/live/send" && req.method === "POST") {
      const text = (await req.text()).slice(0, 200_000)
      const chat = url.searchParams.get("kind") === "chat"
      const s = stem(file), seenKey = `${chat ? "CHAT" : "SEND"} ${s}`, last = lastSent.get(seenKey)
      // One press, one send: the same text again within DEDUPE_MS is the same send (a held key, a double click).
      if (last && last.text === text && Date.now() - last.t < DEDUPE_MS) return Response.json({ at: last.at, duplicate: true })
      const at = new Date().toISOString()
      lastSent.set(seenKey, { text, at, t: Date.now() })
      if (chat) {
        appendFileSync(join(dir, `${s}.replies.jsonl`), JSON.stringify({ at, time: now(), who: "you", text }) + "\n")
        // a message that names /<Name> of an installed skill, at its start or later, is marked, so the session knows to run it
        // the first /<Name> that starts a word anywhere in it and names an installed skill
        const installed = new Set(skills().map((x) => x.name))
        const named = [...text.matchAll(/(?:^|\s)\/([A-Za-z0-9][A-Za-z0-9_:.-]*)(?=[\s,;!?)]|$)/g)].map((m) => m[1]!.replace(/[.:]+$/, "")).find((n) => installed.has(n))
        event(dir, { kind: "CHAT", board: basename(file), text, sent: at, ...(named ? { skill: named } : {}) })
      } else {
        writeFileSync(join(dir, `${s}.answers.md`), text)
        appendFileSync(join(dir, `${s}.answers-log.md`), `\n\n<!-- sent ${at} -->\n${text}\n`)
        event(dir, { kind: "SEND", board: basename(file), answers: `${s}.answers.md`, text, sent: at })
      }
      return Response.json({ at })
    }
    return new Response("not found", { status: 404 })
  }
  return null
}

export function serve(dir: string, port = DEFAULT_PORT) {
  const lastSent = new Map<string, { text: string; at: string; t: number }>()
  const server = Bun.serve({
    port, hostname: "127.0.0.1", maxRequestBodySize: 2 * 1024 * 1024,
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
      const live = await liveResponse(dir, req, path, lastSent)
      if (live) return live
      if (path === "/") return new Response(index(dir), { headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      const p = inside(dir, path)
      if (!p || p.startsWith(liveDir(dir))) return new Response("forbidden", { status: 403 })
      if (!existsSync(p) || !statSync(p).isFile()) return new Response("not found", { status: 404 })
      if (!realInside(dir, p)) return new Response("forbidden", { status: 403 })
      if (p.endsWith(".html")) {
        const html = readFileSync(p, "utf8")
        return new Response(inject(html, p, String(statSync(p).mtimeMs)), { headers: { "content-type": "text/html; charset=utf-8", ...nostore } })
      }
      return new Response(Bun.file(p))
    },
  })
  mkdirSync(liveDir(dir), { recursive: true })
  writeFileSync(serverFile(dir), JSON.stringify({ port: server.port, pid: process.pid, dir }))
  return server
}

/** Who is draining: a named tail keeps its own mark, in .live/marks/<id>.mark, and may be bound to boards. No id is the old shared mark. */
export type Watch = { id?: string; boards?: string[] }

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
  const out: string[] = [], got: Record<string, string> = {}, taken = isNew ? receipts(dir) : {}
  for (const line of all.slice(start, end).split("\n").filter(Boolean)) {
    let e: any
    try { e = JSON.parse(line) } catch { continue }
    if (w.boards?.length && e.board && !w.boards.includes(e.board)) continue
    // a new tail starts with what is still waiting: a send some tail already took is not told again
    // events written without a `sent` (older logs) are dated by `at`
    const when: string | undefined = e.sent ?? e.at
    if (isNew && e.board && when && taken[e.board] && when <= taken[e.board]!) continue
    if (e.kind === "SEND" || e.kind === "CHAT") {
      const body = String(e.text ?? "").split("\n")
      out.push(`${e.kind} ${e.time} ${e.board} ${body.length} lines${e.kind === "CHAT" && typeof e.skill === "string" && /^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(e.skill) ? ` skill=${e.skill}` : ""}`, ...body.map((l: string) => `MORE ${l}`))
      if (e.board && when && when > (got[e.board] ?? "")) got[e.board] = when
    } else out.push(`${e.kind} ${e.time} ${e.board ?? ""}`.trim())
  }
  // The receipt: the page polls it and says received once a tail has taken its send. The newest per board wins.
  for (const [bd, at] of Object.entries(got)) {
    if (at <= receivedAt(dir, bd)) continue
    mkdirSync(join(liveDir(dir), "received"), { recursive: true })
    const f = receiptFile(dir, bd), tmp = `${f}.${process.pid}.tmp`
    writeFileSync(tmp, at)
    renameSync(tmp, f)
  }
  setMark(end)
  return out
}

/** The server recorded for dir, if it still answers; a record left by a dead server is removed. */
export async function running(dir: string): Promise<{ port: number } | null> {
  let s: { port: number }
  try { s = JSON.parse(readFileSync(serverFile(dir), "utf8")) } catch { return null }
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/live/ping`, { signal: AbortSignal.timeout(1000) })
    if (r.ok && (await r.text()) === "ok") return s
  } catch {}
  rmSync(serverFile(dir), { force: true })
  return null
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2)
  // --as, --board and --id take the next word as their value; every other flag is --name=value
  const flags = rest.filter((a) => a.startsWith("--")), args = rest.filter((a, i) => !a.startsWith("--") && !["--as", "--board", "--id", "--at"].includes(rest[i - 1] ?? ""))
  if (cmd === "serve") {
    const dir = boardDir(args[0]), port = Number(flags.find((f) => f.startsWith("--port="))?.split("=")[1] ?? DEFAULT_PORT)
    let s: ReturnType<typeof serve>
    try { s = serve(dir, port) } catch (e) {
      if ((e as { code?: string }).code !== "EADDRINUSE") throw e
      console.error(`port ${port} is taken: pick another with --port=<n>, or bun Live.ts url ${dir} if it is already serving this folder`)
      process.exit(1)
    }
    console.log(`Live boards: http://127.0.0.1:${s.port}/  (serving ${dir})`)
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
    const watch: Watch = { id: watchId(boards, me.label, val("--id").at(-1)), boards }
    if (!as && !val("--id").length && !session) console.error(`warning: no --as, no --id and no CLAUDE_CODE_SESSION_ID: this tail's identity is "${watch.id}", shared by any other session started the same way, and they would consume each other's events. Pass --as or --id.`)
    for (const b of boards) if (!existsSync(join(dir, b))) console.error(`warning: ${b} is not in ${dir}; this tail will hear nothing until that board exists`)
    prune(dir)
    beat(dir, me)
    let n = 0
    setInterval(() => {
      try {
        // the fill moves once a turn, so it is reread every fifth beat
        if (n++ % 5 === 0) { transcript ??= transcriptOf(sessionId); const c = transcript && contextOf(transcript, window); if (c) me.context = c }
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
    const [board, ...words] = args
    const text = words.join(" ").trim()
    if (!board || !text) { console.error('usage: bun Live.ts say <board> "<text>"'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir()
    appendFileSync(join(dir, `${stem(board)}.replies.jsonl`), JSON.stringify({ at: new Date().toISOString(), time: now(), who: "Claude", text }) + "\n")
    rmSync(join(dir, `${stem(board)}.status.json`), { force: true })
    console.log(`said on ${stem(board)}`)
  } else if (cmd === "status") {
    // What I am doing right now, shown on the board until my next say (or 3 minutes, the page's FRESH); "status <board>" alone clears it.
    const [board, ...words] = args
    if (!board) { console.error('usage: bun Live.ts status <board> "<what I am doing>"'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir(), text = words.join(" ").trim(), f = join(dir, `${stem(board)}.status.json`)
    if (text) writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), text }))
    else rmSync(f, { force: true })
    console.log(text ? `status on ${stem(board)}: ${text}` : `status cleared on ${stem(board)}`)
  } else if (cmd === "taken") {
    // What I did with a pin or a card note they sent: the page marks it "taken: <done>". No text clears the mark's wording back to "not yet answered".
    const [board, id, ...words] = args
    if (!board || !id) { console.error('usage: bun Live.ts taken <board> <p...|d<N>> "<what I did>"'); process.exit(2) }
    const bad = boardArgError(board, words); if (bad) { console.error(bad); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir(), text = words.join(" ").trim()
    try { console.log(`taken ${markTaken(dir, board, id, text)} on ${stem(board)}${text ? `: ${text}` : " (cleared)"}`) } catch (e) { console.error((e as Error).message); process.exit(2) }
  } else if (cmd === "state") {
    // Their words as the server kept them, for when the browser lost its own copy.
    const [board] = args
    if (!board) { console.error("usage: bun Live.ts state <dir>/<board>.html [--at <iso>]"); process.exit(2) }
    const dir = board.includes("/") ? resolve(board, "..") : boardDir(), at = rest.find((a, i) => rest[i - 1] === "--at") ?? rest.find((a) => a.startsWith("--at="))?.slice(5)
    const snap = stateOf(dir, board, at), file = join(dir, `${stem(board)}.html`)
    if (!snap) { console.error(`no stored state for ${stem(board)}${at ? ` at or before ${at}` : ""}`); process.exit(1) }
    if (!existsSync(file)) { console.error(`${file} not found: the board's cards are needed to name its questions`); process.exit(1) }
    console.log(exportState(readFileSync(file, "utf8"), snap))
  } else if (cmd === "url") {
    const dir = boardDir(args[0] && !args[0].endsWith(".html") ? args[0] : undefined), s = await running(dir)
    const board = args.find((a) => a.endsWith(".html"))
    if (!s) { console.error(`live server not running for ${dir}: bun Live.ts serve ${dir}`); process.exit(1) }
    console.log(`http://127.0.0.1:${s.port}/${board ? encodeURIComponent(basename(board)) : ""}`)
  } else {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 8).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"))
  }
}
