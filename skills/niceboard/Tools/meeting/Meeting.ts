/**
 * meeting/Meeting.ts: the Meeting Niceboard template. A meeting journal, compiled into a page
 * that reads like the journal (one column, a contents rail, a timeline of the meeting) with the
 * interaction around it: a comment under any paragraph, agree or question on each decision, a note
 * and "settle" on each open question, actions ticked by owner, and "copy my answers" (or Live's
 * Send) carrying only what the reader changed.
 *
 * Board.ts calls it when the source's frontmatter says `template: meeting` (or `--template
 * meeting`); the journal is the source, so the plain page and the board cannot drift.
 */
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, relative, resolve } from "node:path"
import { COPY_SCRIPT, escapeHtml } from "../render/RenderMarkdown.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { pinsMarkup, pinsOn } from "../shared/pinkeys.ts"
import { MOTION_CSS } from "../shared/motion.ts"
import { type Block, type Lang, type Meeting, type Span, parseMeeting, plain } from "./parse.ts"

const HERE = import.meta.dir

export type MeetingOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }

export const LABELS: Record<Lang, Record<string, string>> = {
  en: {
    kicker: "Meeting", figure: "Figure", attendees: "Attendees", comment: "comment", agree: "agree", question: "question", settle: "settle", settled: "settled",
    questionPh: "What's the question?", openPh: "Your view, or what it would take to decide…", notePh: "Your comment on this paragraph…", actPh: "note",
    everyone: "everyone", actionsDone: "Actions done", openSettled: "Open questions settled", readingAs: "reading as", choose: "choose…", reset: "reset",
    copy: "copy my answers", anything: "Anything else", anythingPh: "General comments on the meeting or this resume…", minutes: "minutes",
    jump: "click a block to jump to it", brk: "break", recording: "recording", chipsPlay: "a minute chip plays from that minute",
    hint: "What you tick and write stays in this browser. copy my answers (Ctrl+Shift+Enter) puts only your changes on the clipboard.",
    decisions: "Decisions", open: "Still open", comments: "Comments", actions: "Actions", answersOn: "Answers on", from: "from", noteWord: "note",
    saved: "kept in this browser", notSaved: "not kept: storage blocked", nothing: "Nothing changed yet", copied: "Answers copied", blocked: "The browser blocked the clipboard",
    source: "Source", theme: "theme", recorded: "Done on the record (ticked in the journal)",
  },
  fr: {
    kicker: "Rencontre", figure: "Figure", attendees: "Participants", comment: "commenter", agree: "d'accord", question: "question", settle: "tranché ?", settled: "tranché",
    questionPh: "Quelle est la question ?", openPh: "Ton avis, ou ce qu'il faudrait pour trancher…", notePh: "Ton commentaire sur ce paragraphe…", actPh: "note",
    everyone: "tout le monde", actionsDone: "Actions faites", openSettled: "Questions tranchées", readingAs: "je lis en tant que", choose: "choisir…", reset: "effacer",
    copy: "copier mes réponses", anything: "Autre chose", anythingPh: "Commentaires généraux sur la rencontre ou ce résumé…", minutes: "minutes",
    jump: "clique un bloc pour y aller", brk: "pause", recording: "enregistrement", chipsPlay: "une pastille de minute lance l'audio à cette minute",
    hint: "Ce que tu coches et écris reste dans ce navigateur. copier mes réponses (Ctrl+Maj+Entrée) met seulement tes changements dans le presse-papiers.",
    decisions: "Décisions", open: "Non tranché", comments: "Commentaires", actions: "Actions", answersOn: "Réponses sur", from: "de", noteWord: "note",
    saved: "gardé dans ce navigateur", notSaved: "non gardé : stockage bloqué", nothing: "Rien de changé pour l'instant", copied: "Réponses copiées", blocked: "Le navigateur a bloqué le presse-papiers",
    source: "Source", theme: "thème", recorded: "Fait, consigné dans le journal",
  },
}

const fmtSpans = (spans: Span[]) => spans.map(([a, b]) => (a === b ? `${a}m` : `${a}–${b}m`))
const spanAttr = (spans: Span[]) => (spans.length ? ` data-span="${spans.map(([a, b]) => `${a}-${b}`).join(",")}"` : "")
const chips = (spans: Span[]) => fmtSpans(spans).map((c, i) => `<button class="chip" type="button" data-t="${spans[i]![0]}">${c}</button>`).join("")
const words = (html: string, n: number) => {
  const w = html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").split(/\s+/).filter(Boolean)
  return w.slice(0, n).join(" ") + (w.length > n ? "…" : "")
}
/**
 * The label a block is exported under, so a pasted answer says what it is about: a lead of a few
 * words (an owner, `the user`) gets the sentence's first words after it; no lead, a bold opening
 * phrase stands for it; else the first words.
 */
export const labelOf = (b: { lead: string; html: string }) => {
  if (b.lead) return escapeHtml(b.lead.split(/\s+/).length < 3 ? `${b.lead}: ${words(b.html, 8)}` : b.lead)
  const bold = /^<strong>([\s\S]+?)<\/strong>/.exec(b.html)
  return escapeHtml(bold ? words(bold[1]!, 16) : words(b.html, 12))
}

/** The recording, when the frontmatter names one that is on this machine. Never on a public build. */
export function recordingSrc(m: Meeting, opts: MeetingOptions): string | null {
  const r = m.frontmatter.recording
  if (!r || opts.public) return null
  const abs = r.startsWith("~/") ? resolve(homedir(), r.slice(2)) : isAbsolute(r) ? r : resolve(dirname(opts.sourcePath ?? opts.out), r)
  if (!existsSync(abs)) return null
  return relative(dirname(resolve(opts.out)), abs).split("/").map(encodeURIComponent).join("/")
}

function blockHtml(b: Exclude<Block, { type: "sub" }>, kind: string, L: Record<string, string>): string {
  const head = b.leadHtml ? `<strong>${b.leadHtml}</strong> ` : ""
  const common = `id="${b.id}" data-id="${b.id}" data-label="${labelOf(b)}"${spanAttr(b.spans)}`
  const recorded = b.type === "item" && b.recorded
  // A figure is the diagram itself, numbered and captioned, opening in the shared zoom viewer.
  if (b.type === "code") return `<div class="mcode" id="${b.id}" data-id="${b.id}" data-label="${labelOf({ lead: "", html: b.html.replace(/<button[\s\S]*?<\/button>/, "") })}" data-kind="code">${b.html}</div>`
  if (b.type === "figure")
    return `<div class="mfig" ${common} data-kind="figure">${b.html}<p class="mfig-cap"><b>${L.figure} ${b.n}.</b> ${b.leadHtml}</p></div>`
  if (kind === "prose")
    return `<article class="entry" ${common} data-kind="entry"><div class="entry-head">${b.leadHtml ? `<h3>${b.leadHtml}</h3>` : "<span></span>"}<span class="chips">${chips(b.spans)}</span></div><p>${b.html}</p><button class="cm" type="button" data-cm>💬 ${L.comment}</button><textarea class="note" rows="1" hidden data-id="${b.id}" placeholder="${L.notePh}"></textarea></article>`
  if (kind === "decisions")
    return `<div class="card ok" ${common} data-kind="decision"><div class="card-body">${head}${b.html} ${chips(b.spans)}</div><div class="react"><button type="button" class="agree" data-react="agree">✓ ${L.agree}</button><button type="button" class="question" data-react="question">? ${L.question}</button><button class="cm" type="button" data-cm title="${L.comment}">💬</button></div><textarea class="note" rows="1" hidden data-id="${b.id}" placeholder="${L.questionPh}"></textarea></div>`
  if (kind === "open")
    return `<div class="card warn" ${common} data-kind="open"${recorded ? ` data-recorded="1" title="${L.recorded}"` : ""}><div class="card-body">${head}${b.html} ${chips(b.spans)}</div><div class="react"><button type="button" class="settle" data-settle${recorded ? " disabled" : ""}>${L.settle}</button></div><textarea class="note" rows="1" data-id="${b.id}" placeholder="${L.openPh}"></textarea></div>`
  const tone = kind === "corrections" ? "bad" : kind === "outstanding" ? "warn" : "plain"
  return `<div class="card ${tone}" ${common} data-kind="note"><div class="card-body">${head}${b.html} ${chips(b.spans)}</div><div class="react"><button class="cm" type="button" data-cm title="${L.comment}">💬</button></div><textarea class="note" rows="1" hidden data-id="${b.id}" placeholder="${L.notePh}"></textarea></div>`
}

function timeline(m: Meeting, L: Record<string, string>): string {
  const prose = m.sections.filter((s) => s.kind === "prose")
  const segs = prose.flatMap((s, si) => s.blocks.flatMap((b) => (b.type !== "sub" && b.spans.length ? [{ id: b.id, lead: b.lead, span: b.spans[0]!, tone: si % 5 }] : [])))
  if (!segs.length) return ""
  const length = m.durationMin ?? Math.max(1, ...segs.map((s) => s.span[1]), ...m.breaks.map((b) => b[1]))
  const pct = (min: number) => `${((min / length) * 100).toFixed(2)}%`
  const step = length > 120 ? 30 : length > 50 ? 15 : 10
  const ticks = Array.from({ length: Math.floor(length / step) + 1 }, (_, i) => i * step)
  const used = new Set(segs.map((s) => s.tone))
  return `<div class="timeline" aria-label="${L.minutes}"><div class="track">${m.breaks.map(([a, b]) => `<span class="seg brk" style="left:${pct(a)};width:${pct(b - a)}" title="${L.brk}, ${a}–${b}m"></span>`).join("")}${segs.map((s) => `<a class="seg tone-${s.tone}" href="#${s.id}" style="left:${pct(s.span[0])};width:${pct(s.span[1] - s.span[0] + 1)}" title="${escapeHtml(s.lead)} · ${s.span[0]}–${s.span[1]}m" aria-label="${escapeHtml(s.lead || s.id)}"></a>`).join("")}</div><div class="ticks">${ticks.map((t) => `<span style="left:${pct(t)}">${t}m</span>`).join("")}</div><div class="legend">${prose.map((s, si) => (used.has(si % 5) ? `<span><i class="tone-${si % 5}"></i>${escapeHtml(s.title)}</span>` : "")).join("")}${m.breaks.length ? `<span><i class="brk"></i>${L.brk}</span>` : ""}<span>${L.jump}</span></div></div>`
}

function actionsHtml(m: Meeting, sectionId: string, L: Record<string, string>): string {
  const acts = m.actions.filter((a) => a.section === sectionId)
  const owners = [...new Set(acts.map((a) => a.owner))]
  const filter = owners.length > 1 ? `<div class="filter"><button type="button" class="on" data-owner="">${L.everyone}</button>${owners.map((o) => `<button type="button" data-owner="${escapeHtml(o)}">${escapeHtml(o)}</button>`).join("")}</div>` : ""
  const groups = owners.map((o) => {
    const mine = acts.filter((a) => a.owner === o)
    return `<section class="owner" data-owner="${escapeHtml(o)}"><h3>${escapeHtml(o)} <span class="dim n"></span></h3>${mine.map((a) => `<div class="act" id="${a.id}" data-id="${a.id}" data-owner="${escapeHtml(o)}" data-label="${escapeHtml(a.text)}"${spanAttr(a.spans)}${a.recorded ? ` data-recorded="1" title="${L.recorded}"` : ""}><label><input type="checkbox"${a.recorded ? " checked disabled" : ""}><span>${a.html}</span></label> ${chips(a.spans)}<input class="act-note" data-id="${a.id}" placeholder="${L.actPh}"></div>`).join("")}</section>`
  })
  return `${filter}<div class="owners" data-section="${sectionId}">${groups.join("")}</div>`
}

/** JSON inside an inline script: `<` escaped, so no string from the journal can close the script. */
const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")

export function buildMeeting(src: string, opts: MeetingOptions): string {
  const m = parseMeeting(src)
  const L = LABELS[m.lang]
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const rec = recordingSrc(m, opts)
  const body = m.sections.filter((s) => s.kind !== "tldr")
  const toc = [...(m.tldr ? [{ id: "tldr", label: "TL;DR" }] : []), ...body.map((s) => ({ id: s.id, label: s.title })), { id: "anything-else", label: L.anything }]
  const openCount = body.filter((s) => s.kind === "open").reduce((n, s) => n + s.blocks.filter((b) => b.type !== "sub" && b.type !== "code").length, 0)
  const sections = body.map((s) => {
    const inner = s.kind === "actions" ? actionsHtml(m, s.id, L) + s.blocks.map((b) => (b.type === "sub" ? "" : blockHtml(b, "prose", L))).join("\n") : s.blocks.map((b) => (b.type === "sub" ? `<h3 class="sub" id="${b.id}">${escapeHtml(b.title)}</h3>` : blockHtml(b, s.kind, L))).join("\n")
    return `<h2 id="${s.id}">${escapeHtml(s.title)}</h2>\n${s.lede ? `<div class="lede">${s.lede}</div>` : ""}\n${inner}`
  })
  const readers = [...new Set([...m.owners.filter((o) => !/\b(and|et)\b/.test(o) && o !== "Team" && o !== "Équipe"), ...(m.frontmatter.readers ?? "").split(",").map((r) => r.trim()).filter(Boolean)])]
  const key = `brainstorm:${basename(opts.out)}`
  // comments pinned on any part of the page, on by default (#232; `pins: off` in the frontmatter turns them off)
  const pins = pinsMarkup(pinsOn(m.frontmatter))
  const css = readFileSync(`${HERE}/meeting.css`, "utf8") + pins.css
  const hasFig = m.sections.some((s) => s.blocks.some((b) => b.type === "figure"))
  const js = readFileSync(`${HERE}/meeting.js`, "utf8")
  const title = plain(m.title)
  return `<!doctype html>
<html lang="${m.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<!-- template: meeting · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${MOTION_CSS}
${css}
${hasFig ? VIEWER_CSS : ""}
</style>
</head>
<body class="meeting${rec ? " has-rec" : ""}">
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><span class="sp"></span><span id="saved"></span>${readers.length ? `<label>${L.readingAs} <select id="reader"><option value="">${L.choose}</option>${readers.map((r) => `<option>${escapeHtml(r)}</option>`).join("")}</select></label>` : ""}${pins.button}<button class="btn" id="reset" type="button">${L.reset}</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">${L.copy}</button></nav>
<div class="mwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}">${escapeHtml(x.label)}</a>`).join("")}</nav><div class="stats">${m.actions.length ? `<div id="nDone">${L.actionsDone} <b>0</b>/${m.actions.length}</div><div class="meter"><i></i></div>` : ""}${openCount ? `<div id="nSettled">${L.openSettled} <b>0</b>/${openCount}</div><div class="meter"><i></i></div>` : ""}<p class="hint">${L.hint}</p></div></aside>
<main>
<header><div class="kicker">${escapeHtml(m.frontmatter.kicker || L.kicker)}</div><h1>${escapeHtml(title)}</h1><div class="meta">${escapeHtml(m.dateLine)}</div>${m.attendees ? `<p class="attendees"><strong>${L.attendees}.</strong> ${m.attendees}</p>` : ""}${m.context ? `<p class="context">${m.context}</p>` : ""}${m.intro.map((p) => `<p class="context">${p}</p>`).join("")}${rec ? `<div class="rec"><span>${L.recording}</span><audio id="rec" controls preload="metadata" src="${escapeHtml(rec)}"></audio></div><p class="hint dim">${L.chipsPlay}</p>` : ""}${timeline(m, L)}</header>
${m.tldr ? `<h2 id="tldr">TL;DR</h2>\n<div class="tldr">${m.tldr}</div>` : ""}
${sections.join("\n")}
<h2 id="anything-else">${L.anything}</h2>
<textarea id="comment" rows="3" placeholder="${L.anythingPh}"></textarea>
<p class="src">${L.source}: <code>${escapeHtml(opts.source)}</code> · ${L.theme}: ${escapeHtml(theme.source)}</p>
</main>
</div>
${hasFig ? viewerHtml() : ""}
${pins.body}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.MEETING_TITLE=${scriptJson(title)};window.MEETING_L=${scriptJson(L)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
<script>
${readFileSync(new URL("../shared/page.js", import.meta.url), "utf8").replaceAll("</script", "\\x3C/script")}
</script>
<script>
${pins.js}
</script>
<script>
${js.replaceAll("</script", "\\x3C/script")}
</script>
${hasFig ? `<script>\n${VIEWER_SCRIPT}\n</script>` : ""}
${m.sections.some((s) => s.blocks.some((b) => b.type === "code")) ? COPY_SCRIPT : ""}
</body>
</html>
`
}

/** Whether a source asks for the meeting template: `template: meeting` in its frontmatter. */
export function isMeetingSource(src: string): boolean {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  return !!fm && /^template:\s*"?meeting"?\s*$/m.test(fm[1]!)
}
