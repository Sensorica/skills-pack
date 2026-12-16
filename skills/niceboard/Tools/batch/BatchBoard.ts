/**
 * batch/BatchBoard.ts: the batch board (`template: batch`), the first stage of the batch review flow. Owned by
 * the Git skill (Workflows/BatchBoard.md); the code sits beside the gatherer it reads.
 *
 *   ---
 *   template: batch
 *   batch: <repo>-<milestone>.batch.json     the gatherer's output (Batch.ts), relative to the source
 *   log: <repo>-<milestone>.log.jsonl        optional: the progress log, one JSON line per event, shown newest first
 *   ---
 *   # Title, then prose
 *   ```board-order        optional: a hand order inside a lane, a reason per PR; the rest keep the computed order
 *   ```board-membership   optional: one bulk card proposing the milestone for PRs reviewed with the release
 *
 * Lane is a fact and order is a judgment: the lanes come from the batch JSON, the order inside one is computed
 * (stack parent before child, then number) unless the source sets it. Each row links its PR board when one is
 * built in the forge folder beside the queue. It speaks the Live contract of every board (`.bar`, `#copyAll`,
 * `#saved`, BRAINSTORM_KEY, brainstormAnswers).
 *
 * CLI: `bun batch/BatchBoard.ts <source.md> [--out <html>]`, or through Board.ts.
 */
import { chantierMeta } from "../chantier.ts"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { escapeHtml, inline, render } from "../render/RenderMarkdown.ts"
import { resolveTheme } from "../render/projectTheme.ts"
import { iconLink, resolveIcon } from "../projectIcon.ts"
import { BoardError, MDCLIENT_TAG, SHARED_JS, parseYaml } from "../Board.ts"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "../render/DiagramViewer.ts"
import { ERRS_HTML, ERRS_SCRIPT } from "../render/ErrorBanner.ts"
import { lifecycleHtml, lifecycleOf, LifecycleError } from "../shared/lifecycle.ts"
import { LANES, type Batch, type BatchIssue, type BatchPR, type Lane } from "./Batch.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"

const HERE = import.meta.dir

export class BatchBoardError extends Error {}
export type BatchBoardOptions = { out: string; source: string; sourcePath?: string; themeFile?: string; iconFile?: string; public?: boolean; drawer?: boolean }
export type OrderItem = { pr: number; why: string }
export type BatchBoardDoc = {
  frontmatter: Record<string, string>
  title: string
  intro: string
  batch: string
  log?: string
  order: Partial<Record<Lane, OrderItem[]>>
  membership?: { propose: number[]; why: string }
}

const LANE_TITLES: Record<Lane, [string, string]> = {
  ready: ["Ready to merge", "approved, mergeable, CI green"],
  review: ["Review", "green and waiting on a review"],
  waiting: ["Waiting", "a draft, a conflict, or CI red or pending"],
  ours: ["Ours", "our own PRs in the batch"],
  out: ["Out of batch", "open, but the milestone does not reach them"],
}

const scriptJson = (v: unknown) => JSON.stringify(v).replaceAll("<", "\\u003c")
const read = (p: string) => readFileSync(join(HERE, p), "utf8")

export function parseBatchBoard(src: string): BatchBoardDoc {
  const frontmatter: Record<string, string> = {}
  let body = src, offset = 0
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(src)
  if (fm) {
    for (const l of fm[1]!.split("\n")) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(l)
      if (kv) frontmatter[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "").trim()
    }
    body = src.slice(fm[0].length)
    offset = fm[0].split("\n").length - 1
  }
  if (!frontmatter.batch) throw new BatchBoardError("frontmatter: batch is required, the batch JSON Batch.ts wrote, relative to the source")
  const doc: BatchBoardDoc = { frontmatter, title: "", intro: "", batch: frontmatter.batch, log: frontmatter.log || undefined, order: {} }
  const lines = body.split("\n"), prose: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const f = /^```(board-order|board-membership)\s*$/.exec(l)
    if (f) {
      const start = i, block = f[1]!.slice(6)
      const yaml: string[] = []
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]!); i++) yaml.push(lines[i]!)
      const data = parseYaml(block, yaml.join("\n"), offset + start + 1) as any
      const at = `board-${block} at line ${offset + start + 1}`
      if (block === "order") {
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new BatchBoardError(`${at}: a mapping of lane to a list of { pr, why }`)
        for (const [lane, list] of Object.entries(data)) {
          if (!(LANES as readonly string[]).includes(lane)) throw new BatchBoardError(`${at}: unknown lane ${lane} (lanes: ${LANES.join(", ")})`)
          if (!Array.isArray(list)) throw new BatchBoardError(`${at}: ${lane} must be a list`)
          doc.order[lane as Lane] = list.map((x: any, k: number) => {
            const n = Number(x?.pr)
            if (!Number.isInteger(n) || n <= 0) throw new BatchBoardError(`${at}: ${lane} item ${k + 1}: pr must be a PR number`)
            return { pr: n, why: String(x?.why ?? "").trim() }
          })
        }
      } else {
        const propose = Array.isArray(data?.propose) ? data.propose.map(Number) : []
        if (!propose.length || propose.some((n: number) => !Number.isInteger(n) || n <= 0)) throw new BatchBoardError(`${at}: propose must be a list of PR numbers`)
        doc.membership = { propose, why: String(data?.why ?? "").trim() }
      }
      continue
    }
    if (!doc.title && /^# /.test(l)) { doc.title = l.slice(2).trim(); continue }
    prose.push(l)
  }
  doc.intro = prose.join("\n").trim()
  if (!doc.title) throw new BatchBoardError("the source needs a # title")
  return doc
}

/** What a row asks for, read from the leading word of its board-order reason; who it waits on, from the
 *  parenthesis right after that word ("FIX (Ada, 2 lines)" waits on Ada). A reason without one asks nothing. */
export type Action = "merge" | "decide" | "fix" | "waits"
export function actionOf(why: string): { action: Action; who: string } | null {
  const m = /^\s*(MERGE|FIX|DECIDE|WAITS)(?=[\s.():]|$)/i.exec(why)
  if (!m) return null
  const who = /^\s*\(([^),]+)/.exec(why.slice(m[0].length))
  return { action: m[1]!.toLowerCase() as Action, who: who ? who[1]!.trim() : "" }
}

/** What a PR board concluded and the head it was built at, read from its source at build time. */
export type Verdict = { head: string; lean: "approve" | "changes" | "discuss" | "" }
const LEANS: Record<string, Verdict["lean"]> = { approve: "approve", "request-changes": "changes", comment: "discuss" }
export function verdictOf(src: string): Verdict {
  const fm = /^---\n([\s\S]*?)\n---/.exec(src)
  const head = fm ? (/^head:[ \t]*["']?([^\s"']+)/m.exec(fm[1]!)?.[1] ?? "") : ""
  const block = /^```board-verdict\s*\n([\s\S]*?)\n```/m.exec(src)
  const lean = block ? (/^lean:\s*["']?([\w-]+)/m.exec(block[1]!)?.[1] ?? "") : ""
  return { head, lean: LEANS[lean.toLowerCase()] ?? "" }
}

/** A conventional commit title without its type prefix and its trailing issue reference. */
const shortTitle = (t: string) => t.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "").replace(/\s*\(#\d+\)\s*$/, "")

/** The lane's rows: the hand order first, with its reasons, then the computed order the batch JSON carries. */
function laneRows(batch: Batch, lane: Lane, order: OrderItem[] | undefined): { p: BatchPR; why: string }[] {
  const here = batch.prs.filter((p) => p.lane === lane)
  const hand = (order ?? []).map((o) => {
    const p = here.find((x) => x.number === o.pr)
    if (!p) throw new BatchBoardError(`board-order: #${o.pr} is not in the ${lane} lane of ${batch.repo} ${batch.milestone}`)
    return { p, why: o.why }
  })
  const taken = new Set(hand.map((h) => h.p.number))
  return hand.concat(here.filter((p) => !taken.has(p.number)).map((p) => ({ p, why: "" })))
}

export function buildBatchBoard(src: string, opts: BatchBoardOptions): string {
  const doc = parseBatchBoard(src)
  const base = dirname(resolve(opts.sourcePath ?? opts.out))
  const batchPath = resolve(base, doc.batch)
  if (!existsSync(batchPath)) throw new BatchBoardError(`batch: ${doc.batch} not found (run Batch.ts first)`)
  const batch = JSON.parse(readFileSync(batchPath, "utf8")) as Batch
  const byNumber = new Map(batch.prs.map((p) => [p.number, p]))
  for (const n of doc.membership?.propose ?? []) if (!byNumber.has(n)) throw new BatchBoardError(`board-membership: #${n} is not an open PR of ${batch.repo}`)
  const log = doc.log && existsSync(resolve(base, doc.log))
    ? readFileSync(resolve(base, doc.log), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { at: string; text: string; evidence?: string }).sort((a, b) => b.at.localeCompare(a.at))
    : []
  // a PR board built in the forge folder beside the queue: <forge>/pr<N>/pr<N>.html
  const forge = dirname(dirname(batchPath))
  const boardOf = (n: number) => {
    const f = join(forge, `pr${n}`, `pr${n}.html`)
    return existsSync(f) && !opts.public ? relative(dirname(resolve(opts.out)), f) : null
  }
  const verdicts = new Map<number, Verdict>()
  const verdictFor = (n: number) => {
    if (!verdicts.has(n)) {
      const f = join(forge, `pr${n}`, `pr${n}.md`)
      let v: Verdict = { head: "", lean: "" }
      // an unreadable board source gives no verdict rather than a failed build
      try { if (existsSync(f)) v = verdictOf(readFileSync(f, "utf8")) } catch {}
      verdicts.set(n, v)
    }
    return verdicts.get(n)!
  }
  const children = new Map<number, number[]>()
  for (const p of batch.prs) if (p.stackParent !== null) children.set(p.stackParent, [...(children.get(p.stackParent) ?? []), p.number])
  // a stack neighbour links its PR board, else its row on this page, else plain text
  const prLink = (n: number, text: string) => {
    const b = boardOf(n)
    const href = b ?? (byNumber.has(n) ? `#pr-${n}` : null)
    return href ? `<a href="${escapeHtml(href)}"${b ? ` title="open the PR board of #${n}"` : ""}>${escapeHtml(text)}</a>` : escapeHtml(text)
  }
  const boardLink = (n: number, cls: string, text: string) => {
    const b = boardOf(n)
    return b ? `<a class="${cls}" href="${escapeHtml(b)}" title="open the PR board of #${n}">${escapeHtml(text)}</a>` : `<span class="${cls} none" title="no PR board built for #${n} yet">no board yet</span>`
  }
  const t = resolveTheme(opts.out, { themeFile: opts.themeFile, lang: "en" })
  const theme = opts.public && t.source.startsWith("/") ? { ...t, source: basename(t.source) } : t
  const key = `brainstorm:${basename(opts.out)}`
  const title = doc.title.replace(/[*_`]/g, "")
  const lc = lifecycleOf(doc.frontmatter, { sourcePath: opts.sourcePath, out: opts.out })
  const chip = (cls: string, text: string, tip = "") => `<span class="chip ${cls}"${tip ? ` title="${escapeHtml(tip)}"` : ""}>${escapeHtml(text)}</span>`

  const issueBy = new Map((batch.issues ?? []).map((i) => [i.number, i]))
  const issueLink = (n: number) => { const i = issueBy.get(n); return i ? `<a href="${escapeHtml(i.url)}" target="_blank" rel="noopener">#${n} ${escapeHtml(i.title)}</a>` : `#${n}` }
  const row = ({ p, why }: { p: BatchPR; why: string }) => {
    const closes = (p.closes ?? []).length ? `<p class="closes">closes ${(p.closes ?? []).map(issueLink).join(", ")}</p>` : ""
    const review = p.reviewDecision ? chip(`rv rv-${p.reviewDecision.toLowerCase()}`, p.reviewDecision.toLowerCase().replace(/_/g, " ")) : ""
    const act = actionOf(why)
    const v = verdictFor(p.number)
    const verdict = v.lean ? chip(`verdict v-${v.lean}`, v.lean, "the PR board's verdict") : ""
    // the board was built for an older push when its head is not a prefix of the head measured now
    const stale = v.head && !p.head.toLowerCase().startsWith(v.head.toLowerCase()) ? chip("stale", "board stale", `PR board built at ${v.head}, head is now ${p.head.slice(0, 12)}: rebuild it`) : ""
    const parent = p.stackParent !== null ? `<span class="chip stack stackp">${prLink(p.stackParent, `on #${p.stackParent}`)}</span>` : ""
    const kids = children.get(p.number) ?? []
    const child = kids.length ? `<span class="chip stack stackc">${kids.map((n) => prLink(n, `#${n} above`)).join(" ")}</span>` : ""
    return `<div class="prow" data-pr="${p.number}" id="pr-${p.number}"${act ? ` data-action="${act.action}"` : ""}>
<div class="ptop">${boardLink(p.number, "board", "▸ board")}<a class="num" href="${escapeHtml(p.url)}" target="_blank" rel="noopener" title="on the forge">#${p.number}</a><span class="ptitle">${escapeHtml(p.title)}</span>${act ? chip(`act a-${act.action}`, act.action, act.who ? `waits on ${act.who}` : "") : ""}${verdict}${stale}</div>
<div class="pmeta"><code class="head" title="${escapeHtml(p.head)}">${escapeHtml(p.head.slice(0, 8))}</code>${chip("author", p.author)}${chip(`ci ci-${p.ci}`, `CI ${p.ci}`, p.checks.map((c) => `${c.name}: ${c.state}`).join("\n"))}${review}${parent}${child}${p.why.length ? `<span class="chip why">${escapeHtml(p.why.join(", "))}</span>` : ""}${p.membership.via !== "milestone" ? chip("via", p.membership.in ? `closes #${p.membership.issue}` : p.membership.via === "title" ? `names #${p.membership.issue}` : "no milestone") : ""}</div>
${closes}${why ? `<p class="reason" tabindex="0" title="${escapeHtml(why)}">${escapeHtml(why)}</p>` : ""}<textarea data-note="${p.number}" data-md rows="1" placeholder="A note on #${p.number}…"></textarea>
</div>`
  }
  const laneData = LANES.map((lane) => [lane, laneRows(batch, lane, doc.order[lane])] as const)
  // what can be done now: every row whose reason starts with MERGE, DECIDE or FIX, grouped by that word, in lane order
  const NOW: [Action, string][] = [["merge", "Merge"], ["decide", "Decide"], ["fix", "Fix"]]
  const nowCard = ({ p, why }: { p: BatchPR; why: string }, who: string) => `<div class="ncard" data-pr="${p.number}">${boardLink(p.number, "go", "Open board ▸")}<div class="nbody"><a class="num" href="#pr-${p.number}" title="its row below">#${p.number}</a> <span class="ntitle" title="${escapeHtml(p.title)}">${escapeHtml(shortTitle(p.title))}</span></div><div class="nmeta">${chip(`act a-${actionOf(why)!.action}`, actionOf(why)!.action, why)}${who ? `<span class="nwho">waits on ${escapeHtml(who)}</span>` : ""}</div></div>`
  const nowGroups = NOW.map(([a, label]) => {
    const cards = laneData.flatMap(([, rows]) => rows).filter((r) => actionOf(r.why)?.action === a)
    return cards.length ? `<div class="ngroup" data-action="${a}"><h3>${label} <b class="count">${cards.length}</b></h3><div class="ncards">${cards.map((r) => nowCard(r, actionOf(r.why)!.who)).join("")}</div></div>` : ""
  }).join("")
  const now = nowGroups ? `<section id="now"><h2>What you can do now</h2><p class="lede">Read from the first word of each reason in the board order. Open a board to act on it.</p><div class="ngroups">${nowGroups}</div></section>` : ""
  const lanes = laneData.map(([lane, rows]) => {
    const [name, what] = LANE_TITLES[lane]
    const body = rows.length ? rows.map(row).join("\n") : `<p class="empty">None.</p>`
    // every PR board of the lane one click away, in the lane's own order, above the rows
    const boards = rows.flatMap(({ p }) => { const b = boardOf(p.number); return b ? [`<a class="bchip" data-pr="${p.number}" href="${escapeHtml(b)}" title="${escapeHtml(p.title)}">#${p.number} board</a>`] : [] })
    const strip = boards.length ? `<nav class="boards" aria-label="PR boards in ${escapeHtml(name)}">${boards.join("")}</nav>` : ""
    // out of batch is context, not work: folded with its strip, so the lanes that are work stay on screen
    const rowsHtml = lane === "out" && rows.length ? `<details class="fold"><summary>Show the ${rows.length} PRs</summary>${strip}${body}</details>` : strip + body
    const ni = (batch.issues ?? []).filter((i) => i.lane === lane).length
    return `<section class="lane" data-lane="${lane}" id="lane-${lane}"><h2>${escapeHtml(name)} <b class="count">${rows.length}</b>${ni ? ` <span class="icount">${ni} issue${ni === 1 ? "" : "s"}</span>` : ""}</h2><p class="lede">${escapeHtml(what)}</p>${rowsHtml}</section>`
  }).join("\n")

  const m = doc.membership
  const membership = m ? `<section class="card" id="membership"><h2>Membership</h2><p class="lede">${m.why ? escapeHtml(m.why) : "Reviewed with the release, but the milestone does not reach them on GitHub."}</p>
<ul class="members">${m.propose.map((n) => `<li><label><input type="checkbox" data-member="${n}" checked> <a href="${escapeHtml(byNumber.get(n)!.url)}" target="_blank" rel="noopener">#${n}</a> ${escapeHtml(byNumber.get(n)!.title)}</label></li>`).join("")}</ul>
<div class="opts"><button type="button" data-mpick="tag">Tag ${escapeHtml(batch.milestone)} on the checked ones</button><button type="button" data-mpick="defer">Leave them out of this release</button></div></section>` : ""

  const ic = batch.issueCounts
  const unclaimed = (batch.issues ?? []).filter((i) => i.lane === "unclaimed")
  const partly = (batch.issues ?? []).filter((i) => i.lane === "partly")
  const issueItem = (i: BatchIssue) => `<li><a href="${escapeHtml(i.url)}" target="_blank" rel="noopener">#${i.number} ${escapeHtml(i.title)}</a>${i.partBy?.length ? ` <span class="by">· ${i.partBy.map((n) => `<a href="https://github.com/${escapeHtml(batch.repo)}/pull/${n}" target="_blank" rel="noopener">#${n}</a>`).join(", ")}</span>` : ""}</li>`
  const issuesHtml = batch.issues ? `<section id="issues"><h2>Milestone issues</h2><p class="tally">${ic!.open} open · ${ic!.closed} closed${ic!.partly ? ` · ${ic!.partly} partly covered` : ""} · ${ic!.unclaimed} with no PR yet</p><details class="fold"><summary>Show the issues</summary>${unclaimed.length ? `<p class="lede">Open, and no open PR names them yet:</p><ul class="unclaimed">${unclaimed.map(issueItem).join("")}</ul>` : ""}${partly.length ? `<p class="lede">Partly covered: a PR refers to them but does not close them.</p><ul class="partly">${partly.map(issueItem).join("")}</ul>` : ""}</details></section>` : ""
  const logHtml = log.length ? `<section id="log"><h2>Progress log</h2><ol>${log.map((e) => `<li><time datetime="${escapeHtml(e.at)}">${escapeHtml(e.at.slice(0, 16).replace("T", " "))}</time> <span class="what">${escapeHtml(e.text)}</span>${e.evidence ? ` <a href="${escapeHtml(e.evidence)}" target="_blank" rel="noopener">evidence</a>` : ""}</li>`).join("")}</ol></section>` : ""

  const counts = LANES.map((l) => `<a class="tile t-${l}" href="#lane-${l}"><b>${batch.counts[l]}</b><span>${escapeHtml(LANE_TITLES[l][0])}</span></a>`).join("")
  const model = { title, milestone: batch.milestone, prs: batch.prs.map((p) => ({ number: p.number, title: p.title })), membership: m ?? null }
  const css = [read("../shared/tokens.css"), read("../shared/spec.css"), read("../shared/lifecycle.css"), read("batch-board.css")].join("")
  const nb = (f: string) => read(f).replaceAll("</script", "\\x3C/script")

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${chantierMeta(src)}
<title>${escapeHtml(title)}</title>
<!-- template: batch · theme: ${escapeHtml(theme.source)} · source: ${escapeHtml(opts.source)} -->
${iconLink(resolveIcon(opts.out, { iconFile: opts.iconFile }), opts.public)}
<style>
${theme.css}
${css}
${VIEWER_CSS}
</style>
</head>
<body class="batchboard">
<nav class="bar"><a class="name" href="#top">${escapeHtml(title)}</a><span class="sp"></span><span id="saved"></span><button class="btn" id="reset" type="button">reset</button><button class="btn" id="copyAll" type="button" title="Ctrl+Shift+Enter">copy my answers</button></nav>
<main id="top">
<header>${lc ? lifecycleHtml(lc) : ""}<div class="kicker">Batch</div><h1>${inline(doc.title)}</h1><p class="target">${escapeHtml(batch.repo)} · ${escapeHtml(batch.milestone)} · measured ${escapeHtml(batch.measuredAt.slice(0, 16).replace("T", " "))} UTC</p>${doc.intro ? `<div class="prose">${render(doc.intro)}</div>` : ""}<div class="tiles">${counts}</div></header>
${now}
${membership}
${lanes}
${issuesHtml}
${logHtml}
<h2 id="anything-else">Anything else</h2>
<textarea id="comment" data-md rows="3" placeholder="General comments on this batch…"></textarea>
<p class="src">Source: <code>${escapeHtml(opts.source)}</code> · batch: <code>${escapeHtml(doc.batch)}</code> · theme: ${escapeHtml(theme.source)}</p>
</main>
${viewerHtml("btn")}
<div class="toast" id="toast"></div>
${ERRS_HTML}
<script>${ERRS_SCRIPT}window.BRAINSTORM_KEY=${scriptJson(key)};window.BATCH_MODEL=${scriptJson(model)};${opts.drawer === false ? "window.BRAINSTORM_DRAWER=false;" : ""}</script>
${MDCLIENT_TAG}<script>
${SHARED_JS}
${nb("../shared/lifecycle.js")}
</script>
<script>
${nb("batch-board.js")}
</script>
<script>
${VIEWER_SCRIPT}
</script>
</body>
</html>
`
}

/** A source whose frontmatter names this template. */
export const isBatchSource = (src: string) => /^---\n[\s\S]*?^template:\s*batch\s*$[\s\S]*?\n---/m.test(src)

// CLI: bun batch/BatchBoard.ts <source.md> [--out <html>]
if (import.meta.main) {
  const argv = process.argv.slice(2)
  const at = (f: string) => { const n = argv.indexOf(f); return n >= 0 ? argv[n + 1] : undefined }
  const src = argv.find((a, n) => !a.startsWith("--") && !["--out", "--theme", "--icon"].includes(argv[n - 1]!))
  if (!src) { console.error("usage: bun batch/BatchBoard.ts <source.md> [--out <html>]"); process.exit(64) }
  const out = resolve(at("--out") ?? src.replace(/\.md$/, ".html"))
  try {
    mkdirSync(dirname(out), { recursive: true })
    writeBoardFile(out, buildBatchBoard(readFileSync(src, "utf8"), { out, source: basename(src), sourcePath: resolve(src), themeFile: at("--theme"), iconFile: at("--icon"), public: argv.includes("--public"), drawer: argv.includes("--no-drawer") ? false : undefined }), previewFlags(argv))
    console.log(out)
  } catch (e) {
    console.error(e instanceof BatchBoardError || e instanceof BoardError || e instanceof LifecycleError ? `Board: ${e.message}` : e)
    process.exit(1)
  }
}
