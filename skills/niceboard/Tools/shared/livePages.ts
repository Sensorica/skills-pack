// The pages a live server shows when it has no board to show: the folder index, a board not found, a path refused.
// Why: a bare "not found" said nothing on 2026-11-23, when port 4390 answered for another folder and the board
// lived on a server nobody had pointed at. Each page now names the folder this server serves, the boards it has,
// the closest names, and every other live server on this machine that holds the board asked for.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join } from "node:path"

/** Where every live server of this user says it runs, one `<port>.json` per server, outside every repository. */
export function registryDir(): string {
  return process.env.NICEBOARD_LIVE_REGISTRY ?? join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "niceboard", "live-servers")
}

export type LiveServer = { port: number; pid: number; dir: string }

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as { code?: string }).code === "EPERM" } }

/** Record a running server; the record is removed when the process exits, and ignored once its pid is gone. */
export function registerServer(s: LiveServer): void {
  // a test run starts hundreds of throwaway servers: they stay out of the real registry unless the test names one
  if (process.env.NODE_ENV === "test" && !process.env.NICEBOARD_LIVE_REGISTRY) return
  const d = registryDir(), f = join(d, `${s.port}.json`)
  mkdirSync(d, { recursive: true })
  writeFileSync(f, JSON.stringify(s))
  process.once("exit", () => {
    try { if (JSON.parse(readFileSync(f, "utf8")).pid === s.pid) rmSync(f, { force: true }) } catch {}
  })
}

/** Every live server on this machine whose process still runs; a record left by a dead one is removed. */
export function liveServers(): LiveServer[] {
  const d = registryDir(), out: LiveServer[] = []
  let names: string[] = []
  try { names = readdirSync(d).filter((n) => n.endsWith(".json")) } catch { return out }
  for (const n of names) {
    try {
      const s = JSON.parse(readFileSync(join(d, n), "utf8")) as LiveServer
      if (typeof s.port === "number" && typeof s.pid === "number" && typeof s.dir === "string" && alive(s.pid)) out.push(s)
      else rmSync(join(d, n), { force: true })
    } catch { rmSync(join(d, n), { force: true }) }
  }
  return out.sort((a, b) => a.port - b.port)
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const href = (f: string) => "/" + f.split("/").map(encodeURIComponent).join("/")
// "board" and the digits of a date are in nearly every name, so they say nothing about which board was meant
const words = (s: string) => new Set(basename(s).replace(/(?:\.board)?\.html$/, "").toLowerCase().split(/[^a-z0-9à-ÿ]+/).filter((w) => w.length > 1 && w !== "board" && !/^\d+$/.test(w)))

/** The boards whose names share the most words with the one asked for, best first. */
export function nearest(asked: string, boards: string[], max = 5): string[] {
  const a = words(asked)
  if (!a.size) return []
  return boards
    .map((b) => ({ b, n: [...words(b)].filter((w) => a.has(w)).length }))
    .filter((x) => x.n >= Math.min(2, a.size))
    .sort((x, y) => y.n - x.n || x.b.localeCompare(y.b))
    .slice(0, max)
    .map((x) => x.b)
}

const CSS = `
:root{color-scheme:dark light;--bg:#0f1115;--card:#171a21;--line:#262b36;--ink:#e6e8ee;--mute:#8b93a7;--accent:#c9a227;--accent-ink:#111;--code:#1f2430}
@media (prefers-color-scheme:light){:root{--bg:#f6f7f9;--card:#fff;--line:#e3e6ec;--ink:#1b1f29;--mute:#5d6577;--accent:#8a6d0f;--accent-ink:#fff;--code:#f0f2f5}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;padding:32px 16px}
main{width:min(720px,100%);background:var(--card);border:1px solid var(--line);border-radius:14px;padding:32px 36px;box-shadow:0 10px 40px rgb(0 0 0 / .18)}
.code{font:700 13px/1 ui-monospace,monospace;letter-spacing:.12em;color:var(--accent);text-transform:uppercase}
h1{font-size:26px;line-height:1.25;margin:10px 0 8px}
p{margin:8px 0;color:var(--mute)}
p strong,p code{color:var(--ink)}
code{font:13px/1.4 ui-monospace,monospace;background:var(--code);padding:2px 6px;border-radius:5px;word-break:break-all}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--mute);margin:26px 0 8px;font-weight:600}
ul{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden}
li+li{border-top:1px solid var(--line)}
li a{display:block;padding:10px 14px;color:var(--ink);text-decoration:none;word-break:break-all}
li a:hover,li a:focus-visible{background:var(--code);color:var(--accent);outline:none}
li small{display:block;color:var(--mute);font-size:12px;margin-top:2px}
.go{display:inline-block;margin-top:14px;padding:10px 16px;border-radius:8px;background:var(--accent);color:var(--accent-ink);font-weight:600;text-decoration:none}
.go:hover{filter:brightness(1.08)}
.empty{padding:10px 14px;color:var(--mute)}
footer{margin-top:24px;font-size:12px;color:var(--mute)}
`

export function page(title: string, body: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`
}

const list = (items: string[], empty: string, sub?: (f: string) => string) =>
  items.length ? `<ul>${items.map((f) => `<li><a href="${esc(href(f))}">${esc(f)}${sub ? `<small>${esc(sub(f))}</small>` : ""}</a></li>`).join("")}</ul>` : `<div class="empty">${esc(empty)}</div>`

/** The folder index, at `/`. */
export function indexPage(dir: string, port: number, boards: string[]): string {
  return page(`Boards de ${basename(dir)}`, `<div class="code">Serveur live · port ${port}</div><h1>Boards de ${esc(basename(dir))}</h1><p>Ce serveur sert <code>${esc(dir)}</code>.</p><h2>${boards.length} board${boards.length > 1 ? "s" : ""}</h2>${list(boards, "Aucun board dans ce dossier pour l'instant.")}<footer>Niceboard Live</footer>`)
}

/** A board not found here: where else it is served, the closest names here, and every board of this folder. */
export function notFoundPage(o: { asked: string; dir: string; port: number; boards: string[]; elsewhere: { url: string; dir: string }[] }): string {
  const name = basename(o.asked) || o.asked
  const elsewhere = o.elsewhere.length
    ? `<h2>Servi ailleurs sur cette machine</h2><ul>${o.elsewhere.map((e) => `<li><a href="${esc(e.url)}">${esc(e.url)}<small>${esc(e.dir)}</small></a></li>`).join("")}</ul>${o.elsewhere.length === 1 ? `<a class="go" href="${esc(o.elsewhere[0]!.url)}">Ouvrir ce board</a>` : ""}`
    : ""
  const near = nearest(name, o.boards)
  return page(`Introuvable : ${name}`, `<div class="code">404 · port ${o.port}</div><h1>Ce board n'est pas servi ici</h1><p><code>${esc(o.asked)}</code> n'est pas dans le dossier que sert ce serveur : <code>${esc(o.dir)}</code>.</p>${o.elsewhere.length ? "" : `<p>Aucun autre serveur live de cette machine ne l'a. Pour le servir : <code>bun ../../Tools/Live.ts serve &lt;son dossier&gt; --port=&lt;libre&gt;</code></p>`}${elsewhere}${near.length ? `<h2>Noms proches ici</h2>${list(near, "")}` : ""}<h2>Tous les boards de ${esc(basename(o.dir))}</h2>${list(o.boards, "Aucun board dans ce dossier.")}<footer>Niceboard Live · <a href="/" style="color:inherit">index du dossier</a></footer>`)
}

/** A path this server refuses to serve (outside its folder, or its own .live state). */
export function forbiddenPage(dir: string, port: number): string {
  return page("Refusé", `<div class="code">403 · port ${port}</div><h1>Ce chemin n'est pas servi</h1><p>Ce serveur ne sert que les boards de <code>${esc(dir)}</code>, et jamais son état interne <code>.live/</code>.</p><a class="go" href="/">Voir les boards du dossier</a>`)
}

/** Where the board named `name` is served by another live server, as full addresses. */
export function servedElsewhere(name: string, selfPort: number, find: (dir: string, f: string) => string | null, rel: (dir: string, p: string) => string): { url: string; dir: string }[] {
  if (!name.endsWith(".html")) return []
  const out: { url: string; dir: string }[] = []
  for (const s of liveServers()) {
    if (s.port === selfPort || !existsSync(s.dir)) continue
    const p = find(s.dir, name)
    if (p) out.push({ url: `http://127.0.0.1:${s.port}${href(rel(s.dir, p))}`, dir: s.dir })
  }
  return out
}
