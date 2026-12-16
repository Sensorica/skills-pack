/**
 * prototype/Prototype.ts: the Prototype board (`template: prototype`), the optional stage of the lifecycle between
 * requirements and architecture. The page IS the running prototype: the app fills the main area in an iframe, so the
 * prototype that grows with the brainstorm and the requirements is watched evolving, live (Vite's own HMR reloads it
 * inside the frame), beside what the design system declares it can do and the screens the source names.
 *
 *   ---
 *   template: prototype
 *   lifecycle: prototype
 *   lifecycle-requirements: .local/requirements/x-requirements.md
 *   app: http://127.0.0.1:5173/                  a loopback http URL, refused otherwise
 *   designsystem: design/SKILL.md                repo-relative path to the DesignSystem manifest (`designsystem:` block)
 *   ---
 *   # Title, then prose
 *
 *   ```board-screens
 *   - route: /app/offers
 *     title: Offers list
 *     implements: [req-offers, dec-layout]       requirement or decision ids (a single id may be written bare)
 *   ```
 *
 * The manifest must declare the `prototype-app` capability; its capabilities are listed beside the app. Each screen is a
 * link that loads its route in the frame. The frame is emitted with no src and the narrowest sandbox: prototype.js settles the
 * sandbox, then sets src, because a sandbox change only applies to the next navigation. Live mode, Send and the drawer work as on any board: the answers carry the
 * screen last opened and the general comment. Nothing here starts the app; it only shows it.
 *
 * CLI: `bun prototype/Prototype.ts <source.md> [--out <html>]`, or through Board.ts.
 */
import { chantierMeta } from "../chantier.ts"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { parse as parseYaml } from "yaml"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, MDCLIENT_TAG, SHARED_JS } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { checkoutRoots, lifecycleHtml, lifecycleOf, LifecycleError } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"

const HERE = import.meta.dir
export class PrototypeError extends Error {}
export type Screen = { route: string; title: string; implements: string[] }
export type PrototypeOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }
export type PrototypeDoc = { frontmatter: Record<string, string>; title: string; intro: string; app: URL; designsystem: string; screens: Screen[] }
export type Manifest = { name: string; capabilities: Record<string, Record<string, unknown>> }

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
const SCREENS = /^```board-screens[^\n]*\n([\s\S]*?)\n```[ \t]*$/m

/** The `app:` key: the running prototype, a loopback http URL and nothing else. */
export function appUrl(v: string | undefined): URL {
  const raw = v?.trim()
  if (!raw) throw new PrototypeError("frontmatter: app is required, the loopback http URL of the running prototype")
  let u: URL | null = null
  try { u = new URL(raw) } catch {}
  if (!u || u.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(u.hostname) || u.username || u.password) throw new PrototypeError(`app: ${raw} must be a loopback http URL (http://127.0.0.1:<port>/ or http://localhost:<port>/)`)
  return u
}

/** The `board-screens` block: a list of routes of the app, each with a title and the ids it implements. */
export function parseScreens(body: string, app: URL): Screen[] {
  const m = SCREENS.exec(body)
  if (!m) return []
  let list: unknown
  try { list = parseYaml(m[1]!) } catch (e) { throw new PrototypeError(`board-screens: not valid YAML (${(e as Error).message})`) }
  if (!Array.isArray(list)) throw new PrototypeError("board-screens: expected a list of { route, title, implements }")
  const seen = new Set<string>()
  return list.map((x, i) => {
    const n = `board-screens: item ${i + 1}`
    if (!x || typeof x !== "object") throw new PrototypeError(`${n} must be a mapping with route and title`)
    const { route, title, implements: impl } = x as Record<string, unknown>
    if (typeof route !== "string" || !route.startsWith("/") || route.startsWith("//")) throw new PrototypeError(`${n}: route must be a path of the app starting with a single / (got ${JSON.stringify(route)})`)
    if (new URL(route, app).origin !== app.origin) throw new PrototypeError(`${n}: route ${route} leaves the app's origin`)
    if (typeof title !== "string" || !title.trim()) throw new PrototypeError(`${n} (${route}): title is required`)
    if (seen.has(route)) throw new PrototypeError(`${n}: route ${route} appears twice`)
    seen.add(route)
    const ids = impl === undefined ? [] : (Array.isArray(impl) ? impl : [impl]).map(String)
    return { route, title: title.trim(), implements: ids }
  })
}

export function parsePrototype(src: string): PrototypeDoc {
  const frontmatter: Record<string, string> = {}
  let body = src
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (fm) {
    for (const l of fm[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) frontmatter[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(fm[0].length)
  }
  const app = appUrl(frontmatter.app)
  const designsystem = frontmatter.designsystem?.trim()
  if (!designsystem) throw new PrototypeError("frontmatter: designsystem is required, the repo-relative path to the DesignSystem manifest (a SKILL.md with a designsystem: block)")
  const lines = body.split("\n"), t = lines.findIndex((l) => /^# /.test(l))
  if (t < 0) throw new PrototypeError("the source needs a # title")
  const screens = parseScreens(body, app)
  const intro = lines.filter((_, k) => k !== t).join("\n").replace(SCREENS, "").trim()
  return { frontmatter, title: lines[t]!.slice(2).trim(), intro, app, designsystem, screens }
}

/** The design system's manifest: found in the checkout holding the source (then the main checkout), refused unless it declares `prototype-app`. */
export function readManifest(path: string, sourceDir: string): Manifest {
  if (isAbsolute(path) || path.split("/").includes("..") || !path.endsWith(".md")) throw new PrototypeError(`designsystem: ${path} must be a repo-relative path to a .md manifest`)
  const roots = checkoutRoots(sourceDir)
  const file = (roots.length ? roots : [sourceDir]).map((r) => join(r, path)).find(existsSync)
  if (!file) throw new PrototypeError(`designsystem: ${path} not found in this checkout`)
  const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, "utf8"))
  let data: any = null
  try { data = fm ? parseYaml(fm[1]!) : null } catch (e) { throw new PrototypeError(`designsystem: ${path} frontmatter is not valid YAML (${(e as Error).message})`) }
  const ds = data?.designsystem
  if (!ds || typeof ds !== "object") throw new PrototypeError(`designsystem: ${path} has no designsystem: block in its frontmatter`)
  const caps = ds.capabilities && typeof ds.capabilities === "object" ? (ds.capabilities as Record<string, Record<string, unknown>>) : {}
  if (!("prototype-app" in caps)) throw new PrototypeError(`designsystem: ${path} declares no prototype-app capability, so there is no prototype to show (capabilities: ${Object.keys(caps).join(", ") || "none"})`)
  return { name: typeof data.name === "string" ? data.name : basename(dirname(file)), capabilities: caps }
}

/** One capability's keys on a line: scalars and lists of scalars, in the manifest's order. */
const summary = (v: unknown): string => !v || typeof v !== "object" ? "" : Object.entries(v as Record<string, unknown>).filter(([, x]) => x === null || typeof x !== "object" || Array.isArray(x)).map(([k, x]) => `${k} ${Array.isArray(x) ? x.join(", ") : String(x)}`).join(" · ")

export function buildPrototype(src: string, opts: PrototypeOptions): string {
  const doc = parsePrototype(src)
  const sourceDir = dirname(resolve(opts.sourcePath ?? opts.out))
  const ds = readManifest(doc.designsystem, sourceDir)
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: "en" })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const title = doc.title.replace(/[*_`]/g, "")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  const href = (route: string) => new URL(route, doc.app).href
  const caps = Object.entries(ds.capabilities).map(([name, v]) => `<li data-capability="${escapeHtml(name)}"${name === "prototype-app" ? ` class="main"` : ""}><b>${escapeHtml(name)}</b>${summary(v) ? `<span>${escapeHtml(summary(v))}</span>` : ""}</li>`).join("")
  const screens = doc.screens.length
    ? `<ul class="screens">${doc.screens.map((s, i) => `<li><a href="${escapeHtml(href(s.route))}" target="appFrame" data-screen="${i}" data-route="${escapeHtml(s.route)}"><b>${escapeHtml(s.title)}</b><code>${escapeHtml(s.route)}</code></a>${s.implements.length ? `<span class="impl" title="requirements and decisions this screen implements">${s.implements.map((id) => `<code>${escapeHtml(id)}</code>`).join(" ")}</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="none">No screens listed. Add a <code>board-screens</code> block to the source to jump to a route.</p>`
  const model = { title, app: doc.app.href, screens: doc.screens }
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), read("../shared/lifecycle.css"), read("prototype.css")].join("")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: prototype · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${VIEWER_CSS}
</style>
</head>
<body class="prototype">
<nav class="bar"><a class="name" href="#top">${escapeHtml(title)}</a><span class="sp"></span><span id="saved"></span><button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">Prototype</div><h1>${inline(doc.title)}</h1><p class="target"><a href="${escapeHtml(doc.app.href)}" target="_blank" rel="noopener">${escapeHtml(doc.app.href)}</a> · design system <b>${escapeHtml(ds.name)}</b></p>${doc.intro ? `<div class="prose">${render(doc.intro)}</div>` : ""}</header>
<div class="stage">
<section class="appwrap" aria-label="the running prototype"><iframe id="appFrame" name="appFrame" title="${escapeHtml(title)}" data-src="${escapeHtml(doc.app.href)}" sandbox="allow-scripts allow-forms"></iframe></section>
<aside class="side">
<h2>Screens</h2>
${screens}
<h2>Design system capabilities</h2>
<ul class="caps">${caps}</ul>
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this prototype…"></textarea>
</aside>
</div>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · designsystem: <code>${escapeHtml(doc.designsystem)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
<div class="toast" id="toast"></div>
${viewerHtml()}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(`brainstorm:${basename(opts.out)}`)};window.PROTOTYPE_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${nb("../shared/lifecycle.js")}
</script>
<script>
${nb("prototype.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

export const isPrototypeSource = (src: string) => /^---\n[\s\S]*?^template:\s*prototype\s*$[\s\S]*?\n---/m.test(src)

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && !["--out", "--theme", "--icon"].includes(argv[n - 1]!))
  if (!src) { console.error("usage: bun prototype/Prototype.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeBoardFile(out, buildPrototype(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }), previewFlags(argv))
    console.log(out)
  } catch (e) {
    console.error(e instanceof PrototypeError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
