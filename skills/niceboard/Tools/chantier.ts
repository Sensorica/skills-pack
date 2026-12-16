/**
 * `chantier.ts`: the Orient `chantier` a board belongs to, named by `chantier: <slug>` in the
 * board source's frontmatter, by `--chantier <slug>` on `Board.ts`, or, for a PR board, on `pr/Gather.ts`, which keeps
 * it in the board's data file across a re-gather.
 *
 * Every template carries it the same way: its head writes `chantierMeta(src)` (a `<meta name="niceboard:chantier">`),
 * `Board.ts` records the page's `chantier` in its `.manifest.json` once the page is written, whatever the template, and
 * `Catalogue.ts` reads the meta tag back. Format.md § Frontmatter says where it comes from per template.
 *
 * The rule is Orient's own, not a second one: `Slug` in the app's `contrat.ts` (lowercase letters and digits,
 * single hyphens between them) and `NOM_RESERVE` in its `chantiers.ts` (`chantiers`, the registry
 * route). Niceboard cannot import them (they sit in the app's package, on its `effect` dependency), so the rule is
 * copied here exactly and `chantier.test.ts` fails the day Orient's source says otherwise.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"

/** Orient's `Slug` pattern, character for character. */
export const CHANTIER_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
/** Orient's `NOM_RESERVE`: the registry page's name, which no `chantier` can take. */
export const CHANTIER_RESERVED = "chantiers"

/** A `chantier` that cannot be one: the message names where it came from and the rule it breaks. */
export class ChantierError extends Error {}

/** Why `slug` cannot name a `chantier`, in words, or null when it can. */
export function chantierProblem(slug: string): string | null {
  if (!CHANTIER_SLUG.test(slug)) return `"${slug}" is not a chantier slug: lowercase letters and digits, with single hyphens between them (Orient's rule)`
  if (slug === CHANTIER_RESERVED) return `"${slug}" is reserved: it is the name of Orient's chantier registry page`
  return null
}

/** `slug` when it names a `chantier`; else a `ChantierError` that says it came from `where` (`frontmatter chantier`, `--chantier`). */
export function checkChantier(slug: string, where: string): string {
  const why = chantierProblem(slug)
  if (why) throw new ChantierError(`${where}: ${why}`)
  return slug
}

/** The `chantier:` a source's frontmatter names, checked, or undefined when it names none (a blank value is refused). */
export function chantierIn(src: string): string | undefined {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src)?.[1]
  const m = fm ? /^chantier:[ \t]*(.*?)[ \t]*$/m.exec(fm) : null
  if (!m) return undefined
  return checkChantier(m[1]!.replace(/^(["'])(.*)\1$/, "$2"), "frontmatter chantier")
}

/**
 * The `chantier` of a build: the source's own, else `fallback` (a PR board's data file, a `--chantier` flag), both
 * checked. A source and a fallback that name two different `chantiers` are refused rather than one silently winning.
 */
export function chantierFrom(src: string, fallback?: string, where = "--chantier"): string | undefined {
  const own = chantierIn(src)
  const other = fallback === undefined ? undefined : checkChantier(fallback, where)
  if (own && other && own !== other) throw new ChantierError(`frontmatter chantier "${own}" and ${where} "${other}" name two chantiers: keep one`)
  return own ?? other
}

/** The head line a page carries for its `chantier`, or "" for none. Throws a `ChantierError` on a slug Orient refuses. */
export function chantierMeta(src: string, fallback?: string): string {
  const c = chantierFrom(src, fallback, "data chantier")
  return c ? `\n<meta name="niceboard:chantier" content="${c}">` : ""
}

/** The `chantier` a compiled page names in its head, or undefined. */
export function chantierOf(html: string): string | undefined {
  const v = /<meta name="niceboard:chantier" content="([^"]*)">/.exec(html.slice(0, 20000))?.[1]
  return v && !chantierProblem(v) ? v : undefined
}

/** The page with its `chantier` meta tag set: replaced when it has one, else added after its charset line. */
export function withChantier(html: string, slug: string | undefined): string {
  if (!slug) return html
  const tag = `<meta name="niceboard:chantier" content="${checkChantier(slug, "--chantier")}">`
  if (/<meta name="niceboard:chantier" content="[^"]*">/.test(html)) return html.replace(/<meta name="niceboard:chantier" content="[^"]*">/, tag)
  if (/<meta charset="utf-8">/i.test(html)) return html.replace(/<meta charset="utf-8">/i, (m) => `${m}\n${tag}`)
  return html.replace(/<head>/i, (m) => `${m}\n${tag}`)
}

/** The source with `chantier: <slug>` in its frontmatter (replaced, or added; a frontmatter is made when it has none). */
export function setChantier(src: string, slug: string): string {
  checkChantier(slug, "--chantier")
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src)
  if (!fm) return `---\nchantier: ${slug}\n---\n${src}`
  const body = /^chantier:.*$/m.test(fm[1]!) ? fm[1]!.replace(/^chantier:.*$/m, `chantier: ${slug}`) : `${fm[1]}\nchantier: ${slug}`
  return `---\n${body}\n---${src.slice(fm[0].length)}`
}

/**
 * The board's `.manifest.json` made to say the page's `chantier`: the key set, or taken out when the page names none.
 * A manifest that is not there is written with the key alone (a template that keeps no stamps); one that cannot be
 * read is left as it is.
 */
export function recordChantier(manifest: string, slug: string | undefined): void {
  let m: Record<string, unknown> = {}
  if (existsSync(manifest)) {
    try { const j = JSON.parse(readFileSync(manifest, "utf8")); if (!j || typeof j !== "object" || Array.isArray(j)) return; m = j } catch { return }
  } else if (!slug) return
  if (slug ? m.chantier === slug : !("chantier" in m)) return
  if (slug) m.chantier = slug
  else delete m.chantier
  writeFileSync(manifest, JSON.stringify(m, null, 1) + "\n")
}
