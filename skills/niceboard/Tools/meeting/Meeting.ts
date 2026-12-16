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
import { chantierMeta } from "../chantier.ts"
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
import { type Block, type Lang, type Meeting, type Part, type Span, parseMeeting, plain } from "./parse.ts"
import { I18N_JS, langOf } from "../shared/chrome.ts"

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

/** UI strings a meeting in parts adds; kept out of LABELS so a journal with one recording builds exactly as before. */
export const PART_LABELS: Record<Lang, Record<string, string>> = {
  en: { missing: "This recording is not on this machine", gap: "between recordings", part: "part" },
  fr: { missing: "Cet enregistrement n'est pas sur cette machine", gap: "entre deux enregistrements", part: "partie" },
}

const fmtSpans = (spans: Span[]) => spans.map(([a, b, p]) => (p ? `P${p} ` : "") + (a === b ? `${a}m` : `${a}–${b}m`))
/**
 * A part's span is written so meeting.js's export reads it as the journal does: `P2 34-36` for a
 * range and `P2 5-P2 5` for one minute (its two halves equal, so the export prints `P2 5`).
 */
const spanAttr = (spans: Span[]) =>
  spans.length ? ` data-span="${spans.map(([a, b, p]) => (p ? (a === b ? `P${p} ${a}-P${p} ${a}` : `P${p} ${a}-${b}`) : `${a}-${b}`)).join(",")}"` : ""
const chips = (spans: Span[]) => fmtSpans(spans).map((c, i) => `<button class="chip" type="button" data-t="${spans[i]![0]}"${spans[i]![2] ? ` data-p="${spans[i]![2]}"` : ""}>${c}</button>`).join("")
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

/** A recording's path (`~/` allowed, else relative to the journal) as a URL relative to the page, when the file is on this machine. */
function audioSrc(r: string, opts: MeetingOptions): string | null {
  const abs = r.startsWith("~/") ? resolve(homedir(), r.slice(2)) : isAbsolute(r) ? r : resolve(dirname(opts.sourcePath ?? opts.out), r)
  if (!existsSync(abs)) return null
  return relative(dirname(resolve(opts.out)), abs).split("/").map(encodeURIComponent).join("/")
}

/** The recording, when the frontmatter names one that is on this machine. Never on a public build. */
export function recordingSrc(m: Meeting, opts: MeetingOptions): string | null {
  const r = m.frontmatter.recording
  if (!r || opts.public) return null
  return audioSrc(r, opts)
}

/** Each part of a meeting in parts with its file's URL, null for a file not on this machine. Never on a public build. */
export function partSources(m: Meeting, opts: MeetingOptions): { part: Part; src: string | null }[] {
  if (opts.public || !m.parts.length) return []
  const all = m.parts.map((part) => ({ part, src: audioSrc(part.path, opts) }))
  return all.some((x) => x.src) ? all : []
}

const clock = (min: number) => `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, "0")}`

/**
 * Where each part sits on the meeting's timeline, in minutes from the start of the first: by its
 * clock `start` when every part has one (so the gap between two recordings shows), else end to end.
 * A part's length is its `length:`, else up to the next part's start, else its last chip's minute.
 * By clock, a `length:` that runs past the next part's start is clamped to the gap, so two parts never overlap.
 */
export function partLayout(m: Meeting): { part: Part; at: number; length: number }[] {
  const lastChip = (n: number) =>
    Math.max(0, ...m.sections.flatMap((s) => s.blocks.flatMap((b) => (b.type === "sub" ? [] : b.spans))).concat(m.actions.flatMap((a) => a.spans)).filter((s) => s[2] === n).map((s) => s[1] + 1))
  const clocked = m.parts.every((p) => p.start !== null)
  const since = (p: Part) => ((p.start! - m.parts[0]!.start! + 1440) % 1440)
  const out: { part: Part; at: number; length: number }[] = []
  m.parts.forEach((part, i) => {
    const next = m.parts[i + 1]
    const at = clocked ? since(part) : out.length ? out[out.length - 1]!.at + out[out.length - 1]!.length : 0
    const gap = clocked && next ? since(next) - at : null
    let length = part.length ?? ((gap ?? 0) || lastChip(part.n) || 1)
    if (gap !== null && gap > 0 && length > gap) length = gap
    out.push({ part, at, length })
  })
  return out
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
  if (m.parts.length) return partsTimeline(m, L)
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

/** The timeline of a meeting in parts: the parts one after the other, each block placed in its part, the gaps between recordings hatched. */
function partsTimeline(m: Meeting, L: Record<string, string>): string {
  const P = PART_LABELS[m.lang]
  const lay = partLayout(m)
  const prose = m.sections.filter((s) => s.kind === "prose")
  const segs = prose.flatMap((s, si) => s.blocks.flatMap((b) => (b.type !== "sub" && b.spans.length ? [{ id: b.id, lead: b.lead, span: b.spans[0]!, tone: si % 5 }] : [])))
  if (!segs.length) return ""
  const last = lay[lay.length - 1]!
  const length = Math.max(1, last.at + last.length)
  const pct = (min: number) => `${((min / length) * 100).toFixed(2)}%`
  const at = (p: number) => lay[p - 1]!.at
  const step = length > 120 ? 30 : length > 50 ? 15 : 10
  const gaps = lay.slice(1).flatMap((x, i) => {
    const end = lay[i]!.at + lay[i]!.length
    return x.at > end ? [{ a: end, b: x.at, from: lay[i]!, to: x }] : []
  })
  const gapTitle = (g: (typeof gaps)[number]) =>
    `${P.gap}${g.from.part.start !== null && g.to.part.start !== null ? `, ${clock(g.from.part.start + g.from.length)}–${clock(g.to.part.start)}` : ""}`
  // each part keeps its own clock on the ticks, as its chips do; a tick too close to the one before is left out
  const ticks: { pos: number; text: string }[] = []
  for (const x of lay)
    for (let t = 0; t <= x.length; t += step) {
      const pos = x.at + t
      if (ticks.length && pos - ticks[ticks.length - 1]!.pos < length * 0.04) continue
      ticks.push({ pos, text: `${t}m` })
    }
  const used = new Set(segs.map((s) => s.tone))
  const partRow = lay.map((x) => `<span style="left:${pct(x.at)};width:${pct(x.length)}" title="${escapeHtml(x.part.label)}${x.part.start !== null ? ` · ${clock(x.part.start)}` : ""} · ${x.length}m">${escapeHtml(x.part.label)}${x.part.start !== null ? ` · ${clock(x.part.start)}` : ""}</span>`).join("")
  return `<div class="timeline" aria-label="${L.minutes}"><div class="mparts">${partRow}</div><div class="track">${gaps.map((g) => `<span class="seg gap" style="left:${pct(g.a)};width:${pct(g.b - g.a)}" title="${gapTitle(g)}"></span>`).join("")}${lay.slice(1).map((x) => `<span class="cut" style="left:${pct(x.at)}"></span>`).join("")}${segs.map((s) => `<a class="seg tone-${s.tone}" href="#${s.id}" style="left:${pct(at(s.span[2]!) + s.span[0])};width:${pct(s.span[1] - s.span[0] + 1)}" title="${escapeHtml(s.lead)} · P${s.span[2]} ${s.span[0]}–${s.span[1]}m" aria-label="${escapeHtml(s.lead || s.id)}"></a>`).join("")}</div><div class="ticks">${ticks.map((t) => `<span style="left:${pct(t.pos)}">${t.text}</span>`).join("")}</div><div class="legend">${prose.map((s, si) => (used.has(si % 5) ? `<span><i class="tone-${si % 5}"></i>${escapeHtml(s.title)}</span>` : "")).join("")}${gaps.length ? `<span><i class="gap"></i>${P.gap}</span>` : ""}<span>${L.jump}</span></div></div>`
}

/** The player of a meeting in parts: one button per recording beside one audio element, which meeting.parts.js loads part by part. */
function partsPlayer(srcs: { part: Part; src: string | null }[], m: Meeting, L: Record<string, string>): string {
  const P = PART_LABELS[m.lang]
  const first = srcs.find((x) => x.src)!
  const buttons = srcs.map(({ part, src }) => `<button type="button" class="rec-part" data-p="${part.n}"${src ? ` data-src="${escapeHtml(src)}"` : ` disabled title="${P.missing}"`}>${escapeHtml(part.label)}</button>`).join("")
  return `<div class="rec"><span>${L.recording}</span><span class="rec-parts">${buttons}</span><audio id="recp" controls preload="metadata" data-p="${first.part.n}" src="${escapeHtml(first.src!)}"></audio></div><p class="hint dim">${L.chipsPlay}</p>`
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
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: m.lang })
  const theme = opts.public && isAbsolute(t.source) ? { ...t, source: basename(t.source) } : t
  const rec = recordingSrc(m, opts)
  const parts = partSources(m, opts)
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
  const css = readFileSync(`${HERE}/meeting.css`, "utf8") + readFileSync(`${HERE}/../shared/tokens.css`, "utf8") + pins.css + (m.parts.length ? readFileSync(`${HERE}/meeting.parts.css`, "utf8") : "")
  const hasFig = m.sections.some((s) => s.blocks.some((b) => b.type === "figure"))
  const js = readFileSync(`${HERE}/meeting.js`, "utf8")
  const title = plain(m.title)
  return `<!doctype html>
<html lang="${m.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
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
<body data-lang="${m.lang}" class="meeting${rec || parts.length ? " has-rec" : ""}">
<nav class="bar"><button type="button" class="name" data-top title="back to the top">${escapeHtml(title)}</button><span class="sp"></span><span id="saved"></span>${readers.length ? `<label>${L.readingAs} <select id="reader"><option value="">${L.choose}</option>${readers.map((r) => `<option>${escapeHtml(r)}</option>`).join("")}</select></label>` : ""}${pins.button}<button class="btn" id="reset" type="button">${L.reset}</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">${L.copy}</button></nav>
<div class="mwrap">
<aside class="rail"><nav>${toc.map((x) => `<a href="#${x.id}">${escapeHtml(x.label)}</a>`).join("")}</nav><div class="stats">${m.actions.length ? `<div id="nDone">${L.actionsDone} <b>0</b>/${m.actions.length}</div><div class="meter"><i></i></div>` : ""}${openCount ? `<div id="nSettled">${L.openSettled} <b>0</b>/${openCount}</div><div class="meter"><i></i></div>` : ""}<p class="hint">${L.hint}</p></div></aside>
<main>
<header><div class="kicker">${escapeHtml(m.frontmatter.kicker || L.kicker)}</div><h1>${escapeHtml(title)}</h1><div class="meta">${escapeHtml(m.dateLine)}</div>${m.attendees ? `<p class="attendees"><strong>${L.attendees}.</strong> ${m.attendees}</p>` : ""}${m.context ? `<p class="context">${m.context}</p>` : ""}${m.intro.map((p) => `<p class="context">${p}</p>`).join("")}${rec ? `<div class="rec"><span>${L.recording}</span><audio id="rec" controls preload="metadata" src="${escapeHtml(rec)}"></audio></div><p class="hint dim">${L.chipsPlay}</p>` : ""}${parts.length ? partsPlayer(parts, m, L) : ""}${timeline(m, L)}</header>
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
${I18N_JS}
</script>
<script>
${pins.js}
</script>
<script>
${js.replaceAll("</script", "\\x3C/script")}
</script>
${m.parts.length ? `<script>window.MEETING_PARTS_L=${scriptJson(PART_LABELS[m.lang])};\n${readFileSync(`${HERE}/meeting.parts.js`, "utf8").replaceAll("</script", "\\x3C/script")}\n</script>\n` : ""}${hasFig ? `<script>\n${VIEWER_SCRIPT}\n</script>` : ""}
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
