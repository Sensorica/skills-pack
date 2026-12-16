/**
 * shared/linkpreview.ts: the hover card every niceboard shows on a link to a pull request, a merge request, an issue or a
 * GitHub milestone.
 *
 * Two halves, so the board stays offline:
 *   compile time   `withLinkPreviews(html, opts)` reads every `<a href>` of a finished page, asks the forge once per
 *                  repository for what is not fresh in the cache (`gh api graphql` for a GitHub PR or issue,
 *                  `gh api repos/<o>/<r>/milestones/<N>` for a milestone, `glab api` for GitLab),
 *                  and embeds the cards' data in the page as `<script type="application/json" id="nb-link-previews">`,
 *                  each card carrying its whole description as markdown (`b`, see `cleanBody`) and, when the page has no
 *                  reply box, the markdown renderer to draw it with (`<script id="mdclient">`).
 *   run time       shared/linkpreview.js, which rides in `ERRS_HTML` (render/ErrorBanner.ts) like the context menu, so
 *                  every template has it; it opens the card on hover and focus, placed by `NB.place`.
 *
 * The cache lives in `$NICEBOARD_PREVIEW_CACHE`, else `$XDG_CACHE_HOME/niceboard/link-previews`, else
 * `~/.cache/niceboard/link-previews`, one JSON file per repository. An item younger than its TTL is not asked for at all;
 * an older GitHub item is asked for its `updatedAt` only, and its body is fetched again only when that moved.
 * `--no-gh` (or `NICEBOARD_NO_PREVIEWS=1`, or `NODE_ENV=test`) skips the forge entirely (links then have no card). A failure never fails the build: the stale cache is
 * used when there is one, and a warning names what could not be read.
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { MD_CLIENT_JS } from "../render/MdClient.ts"
import { fenceRuns } from "./mdcore.ts"

const HERE = import.meta.dir

/** The behaviour, ready to inline in a `<script>` (a closing script tag inside it cannot end the block). */
export const LINKPREVIEW_JS = readFileSync(join(HERE, "linkpreview.js"), "utf8").replaceAll("</script", "\\x3C/script")
/** The card's stylesheet, in the board's tokens. */
export const LINKPREVIEW_CSS = readFileSync(join(HERE, "linkpreview.css"), "utf8")
/** The style and the script, as the page carries them (inside `ERRS_HTML`). */
export const LINKPREVIEW_HTML = `<style id="nblp-css">\n${LINKPREVIEW_CSS}</style>\n<script>\n${LINKPREVIEW_JS}</script>`

// ---------------------------------------------------------------------------------------------------------------- keys

export type Ref = { forge: "github" | "gitlab"; host: string; repo: string; kind: "pull" | "issue" | "mr" | "milestone"; number: number; key: string }

// The same two patterns as shared/linkpreview.js: the test holds them to the same keys.
const GH = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull|issues|milestone)\/(\d+)(?:[/?#]|$)/
const GL = /^https?:\/\/([^/?#]*gitlab[^/?#]*)\/(.+?)\/-\/(merge_requests|issues)\/(\d+)(?:[/?#]|$)/

/**
 * The card a link points at, or null. On GitHub a pull request and an issue share one number space (`/issues/N`
 * redirects to `/pull/N`), so both spellings give one key; a milestone has a number space of its own, so its key says
 * `/milestone/`; on GitLab a merge request and an issue do not share one, so the kind is in the key.
 */
export function previewRef(href: string): Ref | null {
  let m = GH.exec(href)
  if (m) {
    const repo = `${m[1]}/${m[2]}`.toLowerCase(), number = Number(m[4])
    if (m[3] === "milestone") return { forge: "github", host: "github.com", repo, kind: "milestone", number, key: `github.com/${repo}/milestone/${number}` }
    return { forge: "github", host: "github.com", repo, kind: m[3] === "pull" ? "pull" : "issue", number, key: `github.com/${repo}#${number}` }
  }
  m = GL.exec(href)
  if (m) {
    const host = m[1]!.toLowerCase(), repo = m[2]!.toLowerCase(), number = Number(m[4])
    const kind = m[3] === "merge_requests" ? "mr" : "issue"
    return { forge: "gitlab", host, repo, kind, number, key: `${host}/${repo}/${kind === "mr" ? "!" : "#"}${number}` }
  }
  return null
}

const AMP: Record<string, string> = { "&amp;": "&", "&#38;": "&", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" }

/** Every forge item the page's anchors point at, once each. Only `<a href>`: a URL in a script or in text is not a link. */
export function linksIn(html: string): Ref[] {
  const seen = new Map<string, Ref>()
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const href = (m[1] ?? m[2] ?? "").replace(/&(?:amp|#38|quot|#39|lt|gt);/g, (e) => AMP[e]!)
    const r = previewRef(href)
    if (r && !seen.has(r.key)) seen.set(r.key, r)
  }
  return [...seen.values()]
}

/**
 * The forge links of a markdown text (a drawer message), bare or inside a markdown link, the first spelling of each item
 * once (demo#751). A URL stops at whitespace, a bracket, a quote or an angle bracket, as the drawer's renderer stops it.
 */
export function forgeUrlsIn(text: string): string[] {
  const seen = new Map<string, string>()
  for (const m of String(text ?? "").matchAll(/https?:\/\/[^\s<>()[\]"'`]+/g)) {
    // a sentence's last mark is not part of its URL, as the drawer's renderer leaves it out of the link
    const url = m[0].replace(/[.,;:!?]+$/, "")
    const r = previewRef(url)
    if (r && !seen.has(r.key)) seen.set(r.key, url)
  }
  return [...seen.values()]
}

// ------------------------------------------------------------------------------------------------------------ excerpt

/** A block of the excerpt: a paragraph, a heading, a list item, a quote or a code line, each plain text. */
export type Block = ["p" | "h" | "li" | "q" | "code", string]

export const EXCERPT_CHARS = 600
export const EXCERPT_BLOCKS = 6

// The disclosure every the agent-drafted forge body opens with (AISTEERINGRULES § AI Attribution): it is not content.
const DISCLOSURE = /^>\s*\*\*the agent analysis\.\*\*/i

/** Inline markdown to its text: links keep their words, pictures and tags go, emphasis and code marks drop. */
export function plainInline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w])_(?!\s)([^_\n]+?)_(?!\w)/g, "$1$2")
    .replace(/~{2}(.+?)~{2}/g, "$1")
    .replace(/&nbsp;/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim()
}

/** The body cut to words: at most `max` characters, ended by an ellipsis when it was cut. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s
  const at = s.lastIndexOf(" ", max)
  return s.slice(0, at > max * 0.6 ? at : max).replace(/[\s,;:.-]+$/, "") + "…"
}

/** The longest description a card carries whole: past it the body is cut at a paragraph and ends with an ellipsis. */
export const BODY_CHARS = 20_000

/** A line that starts a block of its own, so it cannot be the lazy continuation of a quote's paragraph. */
const BLOCK_START = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|(?:[-*_]\s*){3,}$|<\/?(?:details|summary|div|table)\b)/

/**
 * A forge body as the card draws it: markdown kept (the page renders it through the board's own renderer), minus what is
 * not content: a LEADING AI disclosure quote, continuation lines included (the same words later in the body are the
 * author's text), HTML comments, pictures (a card must not fetch a remote image on hover) and raw `<img>` / `<picture>`
 * tags. A block the board renderer fences (backticks at column 0) is left exactly as written, the comments, pictures and
 * tags inside it included; anything else, a `~~~` block among them, is prose. Bounded by BODY_CHARS.
 */
export function cleanBody(body: string | null | undefined): string {
  const src = (body ?? "").replace(/\r\n?/g, "\n")
  // pass 1: split into prose and fenced runs with the board renderer's own classifier (mdcore.ts fenceRuns, which asks
  // renderCore where it fences), so the two cannot drift: a leading frontmatter block is dropped, a backtick line that is
  // a table row opens no fence, a `~~~` block or an indented backtick line is prose. A picture in prose would otherwise
  // be drawn as a real <img> and fetched on hover.
  const runs = fenceRuns(src)
  // pass 2: prose loses the leading disclosure and the non-content markup; fenced runs pass untouched.
  let content = false // has anything but blanks and comment lines come before?
  const strip = (lines: string[]): string => {
    const out: string[] = []
    let skip = false // inside the leading disclosure's paragraph
    for (const line of lines) {
      if (skip) {
        if (!line.trim() || BLOCK_START.test(line)) skip = false
        else continue
      }
      if (!content && DISCLOSURE.test(line.trim())) { skip = true; content = true; continue }
      if (line.trim() && !/^\s*<!--.*-->\s*$/.test(line)) content = true
      out.push(line)
    }
    return out.join("\n")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/<\/?(?:img|picture|source)\b[^>]*>/gi, "")
      .replace(/\n{3,}/g, "\n\n") // prose only: the blank lines of a fence are the author's
  }
  const text = runs.map((r) => (r.fenced ? r.lines.join("\n") : strip(r.lines))).join("\n").trim()
  if (text.length <= BODY_CHARS) return text
  const at = text.lastIndexOf("\n\n", BODY_CHARS)
  return text.slice(0, at > BODY_CHARS * 0.6 ? at : BODY_CHARS).trimEnd() + "…"
}

/**
 * The beginning of a forge body as light markdown blocks: the disclosure blockquote, HTML comments, pictures, tables
 * and horizontal rules stripped; paragraphs joined; at most EXCERPT_BLOCKS blocks and about EXCERPT_CHARS characters.
 * `more` says the body went on, which is what draws the fade.
 */
export function excerpt(body: string | null | undefined, max = EXCERPT_CHARS): { blocks: Block[]; more: boolean } {
  const src = (body ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "")
  const lines = src.split("\n")
  const blocks: Block[] = []
  let para: string[] = [], quote: string[] = [], fence: string[] | null = null, skipQuote = false
  const flushPara = () => { if (para.length) { const t = plainInline(para.join(" ")); if (t) blocks.push(["p", t]) } para = [] }
  const flushQuote = () => { if (quote.length) { const t = plainInline(quote.join(" ")); if (t) blocks.push(["q", t]) } quote = [] }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "")
    if (fence) {
      if (/^\s*(```|~~~)/.test(line)) { const t = fence.join("\n").trim(); if (t) blocks.push(["code", t]); fence = null } else fence.push(line)
      continue
    }
    if (/^\s*(```|~~~)/.test(line)) { flushPara(); flushQuote(); fence = []; continue }
    if (/^\s*>/.test(line)) {
      flushPara()
      // the disclosure is the whole quote it opens, however it wraps
      if (!quote.length && DISCLOSURE.test(line.trim())) { skipQuote = true; continue }
      if (skipQuote) continue
      quote.push(line.replace(/^\s*>\s?/, ""))
      continue
    }
    skipQuote = false
    flushQuote()
    if (!line.trim()) { flushPara(); continue }
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line) || /^\s*\|/.test(line) || /^\s*<\/?(?:details|summary|div|p|br|img|picture|table)\b/i.test(line)) { flushPara(); continue }
    const h = /^\s*#{1,6}\s+(.*?)\s*#*$/.exec(line)
    if (h) { flushPara(); const t = plainInline(h[1]!); if (t) blocks.push(["h", t]); continue }
    const li = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line)
    if (li) {
      flushPara()
      const t = plainInline(li[2]!)
      if (t) blocks.push(["li", li[1] === undefined ? t : `${li[1] === " " ? "☐" : "☑"} ${t}`])
      continue
    }
    if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line)) { flushPara(); continue }
    para.push(line.trim())
  }
  flushPara(); flushQuote()
  if (fence) { const t = (fence as string[]).join("\n").trim(); if (t) blocks.push(["code", t]) }

  const out: Block[] = []
  let used = 0, more = false
  for (const [kind, text] of blocks) {
    if (out.length >= EXCERPT_BLOCKS || used >= max) { more = true; break }
    const room = max - used
    const t = kind === "code" ? text.split("\n").slice(0, 4).join("\n") : text
    if (t.length > room) { out.push([kind, cut(t, room)]); used = max; more = true; break }
    if (t !== text) more = true
    out.push([kind, t]); used += t.length
  }
  if (!more && out.length < blocks.length) more = true
  return { blocks: out, more }
}

// -------------------------------------------------------------------------------------------------------------- forge

/** What the forge said about one item, as the cache keeps it (the body whole: the excerpt is cut at embed time). */
export type Item = { kind: "pull" | "issue" | "mr" | "milestone"; number: number; title: string; state: "open" | "draft" | "merged" | "closed"; reason?: string; author?: string; body: string; updatedAt?: string; /** a milestone: its due date (YYYY-MM-DD, as GitHub holds it) and its open and closed issue counts */ due?: string; open?: number; closed?: number }
type RepoCache = { private?: boolean; items: Record<string, { at: number; item: Item }> }

/** How long an item is trusted without asking: an open one moves, a merged or closed one rarely does. */
export const TTL_OPEN_MS = 10 * 60_000
export const TTL_DONE_MS = 24 * 60 * 60_000

export type Run = (cmd: string, args: string[]) => { status: number | null; stdout: string; stderr: string; missing?: boolean }

/** The real forge call, given up after `timeout` ms: 20 s for a build, `timeoutMs` when a caller asks for less. */
const forgeRun = (timeout = 20_000): Run => (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024 })
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error ? String(r.error.message) : ""), missing: (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" }
}

export function cacheDir(env = process.env): string {
  if (env.NICEBOARD_PREVIEW_CACHE) return env.NICEBOARD_PREVIEW_CACHE
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "niceboard", "link-previews")
}

/**
 * The test switch: `NICEBOARD_NO_PREVIEWS=1`, or `NODE_ENV=test` (which `bun test` sets and its child processes inherit),
 * stops every real forge call and every write to the real cache. Injected `run` (a test's fake) is never affected.
 */
export function previewsOff(env = process.env): boolean {
  return env.NICEBOARD_NO_PREVIEWS === "1" || env.NODE_ENV === "test"
}

/** The GitLab hosts `glab` is already set up for: the keys under `hosts:` in its config.yml, plus `$GITLAB_HOST`. */
export function glabHosts(env = process.env): Set<string> {
  const out = new Set<string>()
  if (env.GITLAB_HOST) out.add(env.GITLAB_HOST.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase())
  const dir = env.GLAB_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "glab-cli")
  try {
    let inHosts = false
    for (const line of readFileSync(join(dir, "config.yml"), "utf8").split("\n")) {
      if (/^hosts:\s*$/.test(line)) { inHosts = true; continue }
      if (inHosts) {
        if (/^\S/.test(line)) { inHosts = false; continue }
        const m = /^ {1,4}([A-Za-z0-9.-]+):\s*$/.exec(line)
        if (m) out.add(m[1]!.toLowerCase())
      }
    }
  } catch { /* no glab config: no host is configured */ }
  return out
}

const cacheFile = (dir: string, host: string, repo: string) => join(dir, host, `${repo.replace(/[^a-z0-9_.-]+/gi, "__")}.json`)

function readCache(file: string): RepoCache {
  try { const c = JSON.parse(readFileSync(file, "utf8")); if (c && typeof c.items === "object") return c } catch { /* none yet, or unreadable: start over */ }
  return { items: {} }
}

function writeCache(file: string, c: RepoCache) {
  try { mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(c)); renameSync(tmp, file) } catch { /* a cache that cannot be written only costs the next build a fetch */ }
}

const fresh = (e: { at: number; item: Item } | undefined, now: number) => !!e && now - e.at < (e.item.state === "open" || e.item.state === "draft" ? TTL_OPEN_MS : TTL_DONE_MS)

/** JSON out of a command that may have exited non-zero with a partial answer (GraphQL reports a missing number that way). */
function json(r: ReturnType<Run>): any {
  try { return JSON.parse(r.stdout) } catch { return null }
}

function ghNode(n: any): Item | null {
  if (!n || typeof n.number !== "number") return null
  const pull = n.__typename === "PullRequest"
  const state = pull ? (n.state === "MERGED" ? "merged" : n.state === "CLOSED" ? "closed" : n.isDraft ? "draft" : "open") : n.state === "CLOSED" ? "closed" : "open"
  const reason = !pull && n.state === "CLOSED" && n.stateReason === "NOT_PLANNED" ? "not planned" : undefined
  return { kind: pull ? "pull" : "issue", number: n.number, title: String(n.title ?? ""), state, reason, author: n.author?.login ?? undefined, body: String(n.body ?? ""), updatedAt: n.updatedAt }
}

/** One GraphQL question for many numbers of one repository; `full` adds the bodies. */
function ghAsk(run: Run, repo: string, numbers: number[], full: boolean): { ok: boolean; private?: boolean; items: Map<number, Item>; why?: string; missing?: boolean } {
  const [o, r] = repo.split("/")
  const fields = `__typename number title state updatedAt author { login }${full ? " body" : ""}`
  const q = `query($o:String!,$r:String!){ repository(owner:$o,name:$r){ isPrivate ${numbers.map((n) => `i${n}: issueOrPullRequest(number:${n}){ ... on PullRequest { ${fields} isDraft } ... on Issue { ${fields} stateReason } }`).join(" ")} } }`
  const res = run("gh", ["api", "graphql", "-f", `query=${q}`, "-f", `o=${o}`, "-f", `r=${r}`])
  if (res.missing) return { ok: false, items: new Map(), why: "gh is not installed", missing: true }
  const data = json(res)?.data?.repository
  const items = new Map<number, Item>()
  if (!data) return { ok: false, items, why: (res.stderr || "no answer").trim().split("\n")[0] }
  for (const n of numbers) { const it = ghNode(data[`i${n}`]); if (it) items.set(n, it) }
  return { ok: true, private: !!data.isPrivate, items }
}

/** One milestone, as `gh api repos/<o>/<r>/milestones/<N>` answers it. The due date keeps the date GitHub holds, no zone applied. */
function ghMilestone(run: Run, repo: string, number: number): { item?: Item; why?: string; missing?: boolean } {
  const res = run("gh", ["api", `repos/${repo}/milestones/${number}`])
  if (res.missing) return { why: "gh is not installed", missing: true }
  const j = json(res)
  if (!j || typeof j.number !== "number") return { why: (res.stderr || "no answer").trim().split("\n")[0] }
  const due = typeof j.due_on === "string" && /^\d{4}-\d{2}-\d{2}/.test(j.due_on) ? j.due_on.slice(0, 10) : undefined
  return { item: { kind: "milestone", number: j.number, title: String(j.title ?? ""), state: j.state === "closed" ? "closed" : "open", body: String(j.description ?? ""), updatedAt: j.updated_at, ...(due ? { due } : {}), open: Number(j.open_issues ?? 0), closed: Number(j.closed_issues ?? 0) } }
}

function glItem(j: any, kind: "mr" | "issue"): Item | null {
  if (!j || typeof j.iid !== "number") return null
  const st = String(j.state ?? "")
  const state = st === "merged" ? "merged" : st === "closed" || st === "locked" ? "closed" : kind === "mr" && (j.draft || j.work_in_progress) ? "draft" : "open"
  return { kind, number: j.iid, title: String(j.title ?? ""), state, author: j.author?.username ?? undefined, body: String(j.description ?? ""), updatedAt: j.updated_at }
}

/** `x` is the plain excerpt (a page with no markdown renderer shows it); `b` is the whole description as markdown, drawn scrollable. */
export type Preview = { k: Item["kind"]; n: number; r: string; t: string; s: Item["state"]; why?: string; a?: string; x: Block[]; more: boolean; b?: string; /** a milestone: due date, open and closed counts */ due?: string; o?: number; c?: number }

export function previewOf(ref: Ref, item: Item): Preview {
  const { blocks, more } = excerpt(item.body)
  const b = cleanBody(item.body)
  return { k: item.kind, n: item.number, r: ref.repo, t: item.title, s: item.state, ...(item.reason ? { why: item.reason } : {}), ...(item.author ? { a: item.author } : {}), x: blocks, more, ...(b ? { b } : {}), ...(item.kind === "milestone" ? { ...(item.due ? { due: item.due } : {}), o: item.open ?? 0, c: item.closed ?? 0 } : {}) }
}

export type GatherOptions = {
  /** `--no-gh`: ask no forge, embed nothing */
  noGh?: boolean
  /** a board meant to leave the machine carries only cards of public repositories */
  public?: boolean
  /** read the cache only and never ask a forge: for a long-running server, which a 20 s `gh` call would stall */
  cacheOnly?: boolean
  run?: Run
  /** how long one real forge call may take before it is given up, in ms (default 20 s) */
  timeoutMs?: number
  /** GitLab hosts glab may be asked about; default: the ones its own config lists */
  glabHosts?: Set<string>
  cache?: string
  now?: number
  warn?: (msg: string) => void
}

/** The cards for these refs, from the cache and, for what is stale, from the forge. Never throws. */
export function gatherPreviews(refs: Ref[], opts: GatherOptions = {}): Record<string, Preview> {
  const out: Record<string, Preview> = {}
  if (opts.noGh || !refs.length) return out
  const warn = opts.warn ?? ((m: string) => console.error(`Board: link previews: ${m}`))
  if (!opts.run && previewsOff()) {
    warn(`off by the environment (${process.env.NICEBOARD_NO_PREVIEWS === "1" ? "NICEBOARD_NO_PREVIEWS=1" : "NODE_ENV=test"}), no card for ${refs.length} link${refs.length === 1 ? "" : "s"}`)
    return out
  }
  const hosts = opts.glabHosts ?? glabHosts()
  const run = opts.run ?? forgeRun(opts.timeoutMs), dir = opts.cache ?? cacheDir(), now = opts.now ?? Date.now()
  const byRepo = new Map<string, Ref[]>()
  for (const r of refs) { const k = `${r.forge} ${r.host} ${r.repo}`; byRepo.set(k, [...(byRepo.get(k) ?? []), r]) }
  const missingTool = new Set<string>()
  for (const group of byRepo.values()) {
    const { forge, host, repo } = group[0]!
    const file = cacheFile(dir, host, repo)
    const cache = readCache(file)
    const id = (r: Ref) => (forge === "gitlab" ? `${r.kind}${r.number}` : r.kind === "milestone" ? `m${r.number}` : String(r.number))
    const stale = opts.cacheOnly ? [] : group.filter((r) => !fresh(cache.items[id(r)], now))
    try {
      if (stale.length && !missingTool.has(forge)) {
        if (forge === "github") {
          const nums = [...new Set(stale.filter((r) => r.kind !== "milestone").map((r) => r.number))]
          // a cached item is asked its date first; only what moved, or was never seen, is fetched whole
          const known = nums.filter((n) => cache.items[n])
          const whole = new Set(nums.filter((n) => !cache.items[n]))
          for (let i = 0; i < known.length; i += 50) {
            const a = ghAsk(run, repo, known.slice(i, i + 50), false)
            if (a.missing) { missingTool.add(forge); warn(a.why!); break }
            if (!a.ok) { warn(`${repo}: ${a.why}`); continue }
            cache.private = a.private
            for (const n of known.slice(i, i + 50)) {
              const got = a.items.get(n), had = cache.items[n]!
              if (got && got.updatedAt && got.updatedAt === had.item.updatedAt) { cache.items[n] = { at: now, item: { ...had.item, ...got, body: had.item.body } } } else if (got) whole.add(n)
            }
          }
          const todo = [...whole]
          for (let i = 0; i < todo.length && !missingTool.has(forge); i += 50) {
            const a = ghAsk(run, repo, todo.slice(i, i + 50), true)
            if (a.missing) { missingTool.add(forge); warn(a.why!); break }
            if (!a.ok) { warn(`${repo}: ${a.why}`); continue }
            cache.private = a.private
            for (const [n, it] of a.items) cache.items[n] = { at: now, item: it }
            for (const n of todo.slice(i, i + 50)) if (!a.items.has(n)) warn(`${repo}#${n}: no such issue or pull request`)
          }
          // a milestone is its own REST resource: one call each, the whole of it (its counts move without its date)
          for (const r of stale.filter((x) => x.kind === "milestone")) {
            if (missingTool.has(forge)) break
            const m = ghMilestone(run, repo, r.number)
            if (m.missing) { missingTool.add(forge); warn(m.why!); break }
            if (m.item) cache.items[id(r)] = { at: now, item: m.item }
            else warn(`${repo} milestone ${r.number}: ${m.why}`)
          }
        } else if (!hosts.has(host)) {
          warn(`${host}: glab is not configured for this host, no card`)
        } else {
          const enc = encodeURIComponent(repo)
          if (cache.private === undefined) {
            const p = run("glab", ["api", "--hostname", host, `projects/${enc}`])
            if (p.missing) { missingTool.add(forge); warn("glab is not installed") } else { const j = json(p); if (j?.visibility) cache.private = j.visibility !== "public" }
          }
          for (const r of stale) {
            if (missingTool.has(forge)) break
            const res = run("glab", ["api", "--hostname", host, `projects/${enc}/${r.kind === "mr" ? "merge_requests" : "issues"}/${r.number}`])
            if (res.missing) { missingTool.add(forge); warn("glab is not installed"); break }
            const it = glItem(json(res), r.kind === "mr" ? "mr" : "issue")
            if (it) cache.items[id(r)] = { at: now, item: it }
            else warn(`${host}/${repo} ${r.kind === "mr" ? "!" : "#"}${r.number}: ${(res.stderr || "no answer").trim().split("\n")[0]}`)
          }
        }
        writeCache(file, cache)
      }
      // a milestone's REST answer does not say whether its repository is private: a public board asks once and keeps the answer
      if (!opts.cacheOnly && opts.public && forge === "github" && cache.private === undefined && !missingTool.has(forge) && group.some((r) => r.kind === "milestone")) {
        const a = ghAsk(run, repo, [], false)
        if (a.missing) { missingTool.add(forge); warn(a.why!) } else if (a.ok) { cache.private = a.private; writeCache(file, cache) } else warn(`${repo}: ${a.why}`)
      }
    } catch (e) {
      warn(`${repo}: ${e instanceof Error ? e.message : String(e)}`)
    }
    // a page that leaves the machine carries no card whose repository is private, or not known to be public
    if (opts.public && cache.private !== false) continue
    for (const r of group) { const e = cache.items[id(r)]; if (e) out[r.key] = previewOf(r, e.item) }
  }
  return out
}

/** The data block, safe inside a `<script>`: no `<` survives as itself, so no `</script>` can close it early. */
export function previewScript(data: Record<string, Preview>): string {
  return `<script type="application/json" id="nb-link-previews">${JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")}</script>`
}

/** The finished page with its cards embedded before `</body>`; unchanged when no link has one. */
export function withLinkPreviews(html: string, opts: GatherOptions = {}): string {
  if (opts.noGh) return html
  const data = gatherPreviews(linksIn(html), opts)
  if (!Object.keys(data).length) return html
  // the cards draw their descriptions through the board's markdown renderer: a page with no reply box has none yet
  const tag = (html.includes('id="mdclient"') ? "" : `<script id="mdclient">\n${MD_CLIENT_JS}\n</script>\n`) + previewScript(data)
  const at = html.lastIndexOf("</body>")
  return at < 0 ? html + tag : html.slice(0, at) + tag + "\n" + html.slice(at)
}
