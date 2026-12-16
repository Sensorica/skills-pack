/**
 * proofs/Proofs.ts: the Proofs board (`template: proofs`), where a release's gates stand before its tag. Generic: the
 * gates are data, a JSON the repo's own readiness check writes, so any repo plugs in its own gates and the board only
 * renders them and answers one question, is the release ready.
 *
 *   ---
 *   template: proofs
 *   gates: <release>.gates.json     { release, measuredAt, gates: [{ id, title, state, optional?, detail?, evidence?: [{ label, url, at?, verdict? }] }] }
 *   ---
 *   # Title, then prose
 *
 * A gate's state is pass, fail, pending or deferred. Ready means every gate passed, or was deferred with a reason in
 * its detail; anything else blocks, and the answer names it. An optional gate shows, counts in the tally and is named
 * when it has not passed, but never blocks: the verdict belongs to the required gates, and at least one must exist. Evidence
 * with a date is a proof gathered along the way (a proofs ledger the check folds in): it reads as the gate's trail, newest
 * first, while undated evidence stays the measured link row. Notes per gate leave through copy my answers or Live's
 * Send. Read-only: nothing is run from the page.
 *
 * CLI: `bun proofs/Proofs.ts <source.md> [--out <html>]`, or through Board.ts.
 */
import { chantierMeta } from "../chantier.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, MDCLIENT_TAG, SHARED_JS } from "../Board.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { lifecycleHtml, lifecycleOf, LifecycleError } from "../shared/lifecycle.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { measuredLocal } from "../shared/measured.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"
import { langOf } from "../shared/chrome.ts"

const HERE = import.meta.dir
export class ProofsError extends Error {}
export const STATES = ["pass", "fail", "pending", "deferred"] as const
export type GateState = (typeof STATES)[number]
export type Evidence = { label: string; url: string; at?: string; verdict?: "pass" | "fail" }
export type Gate = { id: string; title: string; state: GateState; optional?: boolean; detail?: string; evidence?: Evidence[] }
export type Gates = { release: string; measuredAt: string; gates: Gate[] }
export type ProofsOptions = { kind?: Kind; out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }
export type ProofsDoc = { frontmatter: Record<string, string>; title: string; intro: string; gates: string; kind: Kind }

/** The two boards on this renderer: the release gates before the tag, and the release's own steps after it. */
export type Kind = "proofs" | "deployments"
const KIND: Record<Kind, { key: string; kicker: string; yes: string; no: string; ready: string; comment: string }> = {
  proofs: { key: "gates", kicker: "Proofs", yes: "Ready", no: "Not ready", ready: "every gate passed or was deferred with a reason", comment: "General comments on this release…" },
  deployments: { key: "steps", kicker: "Deployments", yes: "Shipped", no: "Not shipped yet", ready: "every step is done", comment: "General comments on this deployment…" },
}

export function parseProofs(src: string, forced?: Kind): ProofsDoc {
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
  const kind: Kind = forced ?? (frontmatter.template?.trim() === "deployments" ? "deployments" : "proofs")
  const key = KIND[kind].key
  if (!frontmatter[key]) throw new ProofsError(`frontmatter: ${key} is required, the JSON the repo's check writes, relative to the source`)
  const lines = body.split("\n"), t = lines.findIndex((l) => /^# /.test(l))
  if (t < 0) throw new ProofsError("the source needs a # title")
  return { frontmatter, title: lines[t]!.slice(2).trim(), intro: lines.filter((_, k) => k !== t).join("\n").trim(), gates: frontmatter[key]!, kind }
}

/** A gate that does not stand yet: neither passed nor deferred with a reason. */
const unsettled = (x: Gate, kind: Kind) => !(x.state === "pass" || (kind === "proofs" && x.state === "deferred" && (x.detail ?? "").trim()))

/** Ready when every required gate passed, or was deferred with a reason; the gates that block, in order, otherwise. An optional gate counts in the tally and never blocks. */
export function readinessOf(g: Gates, kind: Kind = "proofs"): { ready: boolean; blocking: string[]; counts: Record<GateState, number> } {
  const counts = Object.fromEntries(STATES.map((s) => [s, g.gates.filter((x) => x.state === s).length])) as Record<GateState, number>
  const required = g.gates.filter((x) => !x.optional)
  const blocking = required.filter((x) => unsettled(x, kind)).map((x) => x.id)
  // no required gate is never ready: a readiness check that crashed or filtered everything out measured nothing
  return { ready: required.length > 0 && !blocking.length, blocking, counts }
}

function readGates(path: string, name: string, key = "gates"): Gates {
  const one = key === "steps" ? "step" : "gate"
  if (!existsSync(path)) throw new ProofsError(`${key}: ${name} not found (run the repo's check first)`)
  let g: Gates
  try { g = JSON.parse(readFileSync(path, "utf8")) } catch (e) { throw new ProofsError(`${key}: ${name} is not valid JSON (${(e as Error).message})`) }
  if (!Array.isArray(g?.gates)) throw new ProofsError(`${key}: ${name} has no ${key} list`)
  if (!g.gates.length) throw new ProofsError(`${key}: ${name} has no ${key}: a readiness check that measured nothing cannot say ready`)
  if (typeof g.measuredAt !== "string" || !g.measuredAt) throw new ProofsError(`${key}: ${name}: measuredAt is required, the time the check ran`)
  const seen = new Set<string>()
  for (const x of g.gates) {
    if (!x?.id || !x.title) throw new ProofsError(`${key}: ${name}: every ${one} needs an id and a title`)
    if (seen.has(x.id)) throw new ProofsError(`${key}: ${name}: ${one} ${x.id} appears twice`)
    seen.add(x.id)
    if (!(STATES as readonly string[]).includes(x.state)) throw new ProofsError(`${key}: ${name}: ${x.id}: state must be one of ${STATES.join(", ")} (got ${x.state})`)
    if (x.optional !== undefined && typeof x.optional !== "boolean") throw new ProofsError(`${key}: ${name}: ${x.id}: optional must be true or false (got ${JSON.stringify(x.optional)})`)
    for (const e of x.evidence ?? []) {
      // a screenshot may sit beside the gates file: a relative path is accepted for an image only
      if (!/^https?:\/\//.test(e?.url ?? "") && !(isImage(e?.url ?? "") && RELATIVE.test(e!.url))) throw new ProofsError(`${key}: ${name}: ${x.id}: evidence must be an http(s) link, or a relative path to an image (got ${e?.url})`)
      // a relative image is read from the gates file's folder, and never from outside it
      if (!/^https?:\/\//.test(e.url)) {
        const dir = dirname(path), at = resolve(dir, e.url.replace(/[?#].*$/, ""))
        if (!at.startsWith(dir + sep)) throw new ProofsError(`${key}: ${name}: ${x.id}: evidence ${e.url} escapes the gates file's folder`)
      }
      if (e.at !== undefined && (typeof e.at !== "string" || !/^\d{4}-\d\d-\d\dT/.test(e.at) || Number.isNaN(Date.parse(e.at)))) throw new ProofsError(`${key}: ${name}: ${x.id}: evidence at must be an ISO date with its time (got ${JSON.stringify(e.at)})`)
      if (e.verdict !== undefined && e.verdict !== "pass" && e.verdict !== "fail") throw new ProofsError(`${key}: ${name}: ${x.id}: evidence verdict must be pass or fail (got ${JSON.stringify(e.verdict)})`)
    }
  }
  return g
}

/** Evidence that is a picture: shown as a thumbnail rather than a link (png, jpg, jpeg, webp, gif, before any query). */
export const isImage = (url: string) => /\.(png|jpe?g|webp|gif)(?:[?#].*)?$/i.test(url)
/** A relative path: no scheme, not absolute, so it resolves beside the page. */
const RELATIVE = /^(?![a-z][a-z0-9+.-]*:)(?!\/)[^\s]+$/i
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")
const WORDS: Record<GateState, string> = { pass: "pass", fail: "fail", pending: "pending", deferred: "deferred" }

export function buildProofs(src: string, opts: ProofsOptions): string {
  const doc = parseProofs(src, opts.kind)
  const k = KIND[doc.kind]
  const gatesPath = resolve(dirname(resolve(opts.sourcePath ?? opts.out)), doc.gates)
  const g = readGates(gatesPath, doc.gates, k.key)
  // a relative image, written relative to the gates file, as the page that shows it reaches it
  const shotSrc = (url: string) => /^https?:\/\//.test(url) ? url : relative(dirname(resolve(opts.out)), resolve(dirname(gatesPath), url)).split(sep).join("/")
  const r = readinessOf(g, doc.kind)
  const byId = new Map(g.gates.map((x) => [x.id, x]))
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: doc.frontmatter.lang })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const title = doc.title.replace(/[*_`]/g, "")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  const link = (x: Gate) => `<a href="#gate-${escapeHtml(x.id)}">${escapeHtml(x.title)}</a> (${WORDS[x.state]})`
  const optional = g.gates.filter((x) => x.optional)
  const advisory = optional.filter((x) => unsettled(x, doc.kind))
  // an optional gate is named when it has not passed, and the rule is said once, so a red card never reads as a block
  const opt = optional.length ? `<p class="advisory">${advisory.length ? `Optional, not blocking: ${advisory.map(link).join(", ")}. ` : ""}An optional gate shows here and in the tally, and never blocks the verdict.</p>` : ""
  const answer = r.ready
    ? `<section id="answer" class="ready"><b>${k.yes}</b>: ${escapeHtml(g.release)}, ${optional.length ? k.ready.replace(/^every (gate|step)/, "every required $1") : k.ready}.${opt}</section>`
    : `<section id="answer" class="blocked"><b>${k.no}</b>: ${r.blocking.length ? r.blocking.map((id) => link(byId.get(id)!)).join(", ") : "no required gate was measured"}.${opt}</section>`
  // a dated proof is shown as written, in the hours of whoever recorded it: the ledger stores local time with its offset
  const when = (at: string) => at.slice(0, 16).replace("T", " ")
  const trail = (x: Gate) => {
    const t = (x.evidence ?? []).filter((e) => e.at && !isImage(e.url)).sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!))
    if (!t.length) return ""
    return `<div class="trail"><div class="th">${t.length} proof${t.length === 1 ? "" : "s"} gathered${t.length > 1 ? ", newest first" : ""}</div><ol>${t.map((e) => `<li><time datetime="${escapeHtml(e.at!)}">${escapeHtml(when(e.at!))}</time>${e.verdict ? `<span class="state s-${e.verdict}">${e.verdict}</span>` : ""}<a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">${escapeHtml(e.label)}</a></li>`).join("")}</ol></div>`
  }
  const measured = (x: Gate) => (x.evidence ?? []).filter((e) => !e.at && !isImage(e.url))
  // the screenshots, as the Dogfooding board shows its shots: a strip of figures opening in the shared zoom viewer
  const shots = (x: Gate) => {
    const im = (x.evidence ?? []).filter((e) => isImage(e.url))
    if (!im.length) return ""
    return `<div class="shots">${im.map((e) => `<figure class="shot"><div class="fig" data-zoom data-zoom-html aria-label="zoom ${escapeHtml(e.label)}"><img src="${escapeHtml(shotSrc(e.url))}" alt="${escapeHtml(e.label)}" loading="lazy"></div><figcaption>${escapeHtml(e.label)}${e.at ? ` · <time datetime="${escapeHtml(e.at)}">${escapeHtml(when(e.at))}</time>` : ""}${e.verdict ? ` <span class="state s-${e.verdict}">${e.verdict}</span>` : ""}</figcaption></figure>`).join("")}</div>`
  }
  const card = (x: Gate) => `<div class="gate" id="gate-${escapeHtml(x.id)}" data-gate="${escapeHtml(x.id)}" data-state="${x.state}"${x.optional ? ` data-optional="true"` : ""}>
<div class="gtop"><span class="state s-${x.state}">${WORDS[x.state]}</span><b>${escapeHtml(x.title)}</b>${x.optional ? `<span class="opt" title="shown and counted, never blocks the verdict">optional</span>` : ""}<code class="gid">${escapeHtml(x.id)}</code></div>
${x.detail ? `<p class="detail">${escapeHtml(x.detail)}</p>` : ""}${measured(x).length ? `<p class="ev">${measured(x).map((e) => `<a href="${escapeHtml(e.url)}" target="_blank" rel="noopener">${escapeHtml(e.label)}</a>`).join(" · ")}</p>` : ""}${shots(x)}${trail(x)}<textarea data-note="${escapeHtml(x.id)}" data-md rows="1" placeholder="A note on ${escapeHtml(x.title)}…"></textarea>
</div>`
  const tally = STATES.map((s) => `<span class="state s-${s}">${r.counts[s]} ${WORDS[s]}</span>`).join(" ") + (optional.length ? ` <span class="opt">${optional.length} optional</span>` : "")
  const model = { title, key: k.key, gates: g.gates.map((x) => ({ id: x.id, title: x.title, state: x.state, optional: !!x.optional })) }
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), read("../shared/lifecycle.css"), read("proofs.css")].join("")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")
  return `<!doctype html>
<html lang="${langOf(doc.frontmatter.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: ${doc.kind} · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${VIEWER_CSS}
</style>
</head>
<body class="proofs" data-lang="${langOf(doc.frontmatter.lang)}">
<nav class="bar"><a class="name" href="#top">${escapeHtml(title)}</a><span class="sp"></span><span id="saved"></span><button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">${k.kicker}</div><h1>${inline(doc.title)}</h1><p class="target">${escapeHtml(g.release)} · measured ${escapeHtml(measuredLocal(g.measuredAt))} · ${tally}</p>${doc.intro ? `<div class="prose">${render(doc.intro)}</div>` : ""}</header>
${answer}
<section id="gates">${g.gates.map(card).join("\n")}</section>
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="${k.comment}"></textarea>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · ${k.key}: <code>${escapeHtml(doc.gates)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
<div class="toast" id="toast"></div>
${viewerHtml()}
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(`brainstorm:${basename(opts.out)}`)};window.PROOFS_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${nb("../shared/lifecycle.js")}
</script>
<script>
${nb("proofs.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

export const isProofsSource = (src: string) => /^---\n[\s\S]*?^template:\s*proofs\s*$[\s\S]*?\n---/m.test(src)
export const isDeploymentsSource = (src: string) => /^---\n[\s\S]*?^template:\s*deployments\s*$[\s\S]*?\n---/m.test(src)

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && !["--out", "--theme", "--icon"].includes(argv[n - 1]!))
  if (!src) { console.error("usage: bun proofs/Proofs.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeBoardFile(out, buildProofs(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }), previewFlags(argv))
    console.log(out)
  } catch (e) {
    console.error(e instanceof ProofsError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
