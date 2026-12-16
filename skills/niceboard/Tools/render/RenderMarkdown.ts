#!/usr/bin/env bun
/**
 * RenderMarkdown: one of our markdown artefacts into a standalone themed page.
 *
 *   bun RenderMarkdown.ts <input.md> [--out <file.html>] [--title <title>]
 *
 * Deliberately not a general markdown engine. It covers what our artefacts actually contain,
 * and nothing more. Anything it does not understand comes out legible
 * rather than wrong: inventing HTML for a case it misread is worse than leaving a paragraph.
 *
 * The page is self-contained: styles inline, no font, no network. It keeps a single reading
 * column, because a rendered document is not a dashboard and the sequence is the content.
 *
 * One exception to "no script": a page with a fenced block ships
 * COPY_SCRIPT, inline, without `src`, so every block has a working copy button. A page with no
 * fenced block still ships no script at all.
 *
 * A second, ruled by the user on 2026-10-03: a page with a rendered diagram ships the shared zoom
 * viewer from `DiagramViewer.ts`, inline as well, so a diagram here opens exactly as it does on a
 * brainstorm board. A page without one ships none of it.
 */

/** shared/mdpreview.css and .js: the Source / Preview toggle of a markdown block. A page ships them only when it holds one (`class="mdb"`), beside the copy script. */
export const MDB_CSS = readFileSync(join(import.meta.dir, "../shared/mdpreview.css"), "utf8")
const MDB_JS = readFileSync(join(import.meta.dir, "../shared/mdpreview.js"), "utf8")

export const COPY_SCRIPT = `<script>
// one listener on the document, so a copy button a Live patch draws after load copies like the others
document.addEventListener("click", function (e) {
  var b = e.target && e.target.closest && e.target.closest("button.copy")
  if (!b || !b.nextElementSibling) return
  // a text box (an editable row of a card) copies what it holds now, any other value its text
  var el = b.nextElementSibling, text = el.tagName === "TEXTAREA" ? el.value : el.innerText
  function done() { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy" }, 1500) }
  function fallback() {
    var t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"
    document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); done()
  }
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback)
  else fallback()
})
</script>`

export const MDB_SCRIPT = `<script>
${MDB_JS}
</script>`

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"
import { resolveTheme } from "./projectTheme.ts"
import { escapeHtml } from "./escape.ts"
import { highlightBlock } from "../shared/highlight.ts"
import { highlightShallow } from "../shared/highlightshallow.ts"
export { highlightShallow }
import { nextPreviewId, renderPreview } from "./MarkdownPreview.ts"
import { TOKENS } from "./theme.ts"

/** The code colours every page shares: Pygments token classes and the shallow fallback's, painted from the page's own variables, so both themes follow. */
const TOKEN_CSS = readFileSync(join(import.meta.dir, "../shared/tokens.css"), "utf8")

// The theme comes from `theme.ts`, defined once and consumed here as in `session.ts`. It can be
// the theme of the project the page lands in: `projectTheme.ts` resolves it from the repository,
// and the default in `theme.ts` stays the fallback. The layout below does not change by a byte
// with the theme, because a theme never carries layout.

const LAYOUT = `
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
  font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:52rem;margin:0 auto;padding:2.5rem 1.25rem 6rem}
h1{font-size:1.75rem;line-height:1.25;margin:0 0 1.2rem;letter-spacing:-.015em}
h2{font-size:1.2rem;margin:2.2rem 0 .7rem;padding-top:1.1rem;border-top:1px solid var(--line)}
h3{font-size:1rem;margin:1.6rem 0 .5rem;color:var(--accent)}
p{margin:0 0 1rem}
ul,ol{margin:0 0 1rem;padding-left:1.4rem}
li{margin:.3rem 0}
blockquote{margin:1.2rem 0;padding:.5rem 0 .5rem 1rem;border-left:3px solid var(--accent);
  color:var(--dim);font-style:italic}
blockquote p{margin:0}
code{font-family:var(--mono);font-size:.86em;background:rgba(127,127,127,.13);
  padding:.1rem .3rem;border-radius:3px}
pre{background:var(--panel);border:1px solid var(--line);border-radius:6px;
  padding:.8rem 1rem;overflow-x:auto;overflow-y:hidden;margin:0 0 1.2rem}
pre code{background:none;padding:0;font-size:.82rem;line-height:1.55}
.code{position:relative;margin:0 0 1.2rem}
.code pre{margin:0;padding-right:4.8rem;overflow-y:hidden;white-space:pre-wrap;overflow-wrap:anywhere}
.copy{position:absolute;top:.45rem;right:.45rem;font:600 .7rem/1 var(--mono);padding:.32rem .55rem;
  border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--dim);cursor:pointer}
.copy:hover,.copy:focus-visible{color:var(--accent);border-color:var(--accent)}
.mermaid{color:var(--dim);font-family:var(--mono);font-size:.82rem;white-space:pre}
.wrap{overflow-x:auto;overflow-y:hidden;margin:0 0 1.2rem}
table{border-collapse:collapse;width:100%;font-size:.9rem}
th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;
  color:var(--dim);padding:.4rem .7rem .4rem 0;border-bottom:1px solid var(--line)}
td{padding:.45rem .7rem .45rem 0;border-bottom:1px solid var(--line);vertical-align:top}
a{color:var(--accent)}
hr{border:none;border-top:1px solid var(--line);margin:2rem 0}
.src{color:var(--dim);font-size:.75rem;font-family:var(--mono);margin:0 0 2rem}
figure.mermaid{margin:0 0 1.2rem;border:1px solid var(--line);border-radius:6px;padding:.8rem;
  background:var(--panel);overflow-x:auto}
.mermaid-dark{display:none}
@media (prefers-color-scheme:dark){
  .mermaid-light{display:none}
  .mermaid-dark{display:block}
}
pre.mermaid[data-mermaid-state="unavailable"]::after{content:"diagramme non converti: mmdc absent";
  display:block;margin-top:.5rem;font-size:.7rem;color:var(--warn);font-style:italic;white-space:normal}`

/**
 * A fenced block's code, coloured: Pygments at build time (the token classes of shared/tokens.css, the same
 * colours as the PR editor and the architecture board), and only when Pygments is missing or does not know
 * the language, the shallow rules of shared/highlightshallow.ts (the same ones the page's markdown bundle draws a chat message with).
 */
export function highlight(code: string, lang: string): string {
  // a command block keeps the shallow rules, which colour the command and its flags; Pygments' bash lexer colours neither
  if (/^(bash|sh|shell|zsh)$/i.test(lang.replace(/[`\s]/g, ""))) return highlightShallow(code, "bash")
  return highlightBlock(code, lang) ?? highlightShallow(code, lang)
}

export { escapeHtml }

import { imageRefusal, inline, renderCore } from "../shared/mdcore.ts"
import { previewFlags, writeBoardFile } from "../shared/writeboard.ts"
export { imageRefusal, inline }
/**
 * Returns inline SVG when mmdc is available, null otherwise. Never installs, never fetches.
 *
 * mmdc drives a headless browser to lay the diagram out. It is pointed at a browser already on
 * the machine rather than letting Puppeteer fetch its own, which keeps the step offline and
 * costs no download. This is a compiler, not a verifier: it turns text into an image and makes
 * no claim about any page, which is the boundary the verification doctrine draws.
 */
const BROWSERS = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/brave-browser"]

/** WCAG relative luminance, or null for a colour this reader cannot judge. */
function luminance(colour: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())
  if (!m) return null
  const hex = m[1]!.length === 3 ? m[1]!.split("").map((c) => c + c).join("") : m[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

/**
 * Give every author-styled node a label colour that its own fill can carry.
 *
 * A `style N fill:#eef` written in the diagram source is absolute: mermaid's dark theme recolours
 * labels and leaves author fills alone, so a pale node becomes pale text on pale fill. Measured
 * contrast: three nodes at 1.16, 1.19 and 1.28 against 12.28 for the thirteen
 * others, which is not "hard to read", it is text absent to the eye. The light variant is intact,
 * which is why the defect survives a re-read in a light theme.
 *
 * Of the three possible fixes, this is the one that keeps the diagram's author in charge: the
 * fill stays exactly as written and only the text is matched to it. Neutralising author styles in
 * the dark build, or translating them to dark equivalents, would both decide for them.
 *
 * Applied to BOTH builds rather than only the dark one. The failure is a property of an absolute
 * fill, not of a theme: an author writing a dark fill would break the light build the same way.
 * A rule that holds in one theme only is the kind that comes back.
 */
export function ensureLabelContrast(source: string): string {
  const CANDIDATES = ["#111111", "#eeeeee"]
  return source.split("\n").map((line) => {
    if (!/^\s*(style|classDef)\s+\S+\s/.test(line)) return line
    if (/\bcolor\s*:/.test(line)) return line // the author already said; never overrule
    const fill = /\bfill\s*:\s*([^,;\s]+)/.exec(line)
    const l = fill ? luminance(fill[1]!) : null
    if (l === null) return line // a colour we cannot read is left alone, never guessed
    const best = CANDIDATES.reduce((a, b) => ratio(l, luminance(b)!) >= ratio(l, luminance(a)!) ? b : a)
    return `${line.trimEnd()},color:${best}`
  }).join("\n")
}

/**
 * The hand-drawn look fills a shape with a hatch: rough.js draws a path of thick diagonal strokes in the fill colour,
 * then the outline over it, so every label of a box or a group sits on lines running through its letters, and the
 * fill a `classDef` asks for only exists as those strokes. Each hatch becomes a solid fill in the same colour, drawn under the sketched
 * outline: the box keeps its colour and nothing crosses the text. The outline cannot carry that fill itself, since
 * rough.js draws each side as an open stroke of its own; the fill is the outline with its sides joined (every `M` after
 * the first becomes an `L`), which encloses the same shape. A board's stylesheet still overrides the fill where it
 * themes the shape.
 */
export function solidFills(svg: string): string {
  return svg.replace(
    /<path d="[^"]*" stroke="([^"]+)" stroke-width="([\d.]+)" fill="none"[^>]*\/>(<path d="([^"]*)" stroke="[^"]+" stroke-width="([\d.]+)" fill="none")/g,
    (all, hatch: string, hw: string, outline: string, d: string, ow: string) => {
      if (!(Number(hw) >= 2 && Number(hw) > Number(ow))) return all
      const joined = d.trim().replace(/(?!^)M/g, "L")
      return `<path d="${joined}" stroke="none" fill="${hatch}"/>${outline}`
    },
  )
}

export function mermaidSvg(source: string, theme: "default" | "dark" = "default"): string | null {
  const probe = Bun.spawnSync(["bash", "-lc", "command -v mmdc"])
  if (probe.exitCode !== 0) return null
  const browser = BROWSERS.find((b) => existsSync(b))
  if (!browser) return null
  const dir = Bun.spawnSync(["mktemp", "-d"]).stdout.toString().trim()
  try {
    writeFileSync(`${dir}/d.mmd`, ensureLabelContrast(source))
    writeFileSync(`${dir}/pp.json`, JSON.stringify({
      executablePath: browser,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    }))
    const r = Bun.spawnSync(
      ["mmdc", "-i", `${dir}/d.mmd`, "-o", `${dir}/d.svg`, "-b", "transparent", "-t", theme, "-p", `${dir}/pp.json`],
      { stdout: "pipe", stderr: "pipe" },
    )
    if (r.exitCode !== 0 || !existsSync(`${dir}/d.svg`)) return null
    const svg = readFileSync(`${dir}/d.svg`, "utf8")
    return svg.includes("<svg") ? solidFills(svg.slice(svg.indexOf("<svg"))) : null
  } catch {
    return null
  } finally {
    Bun.spawnSync(["rm", "-rf", dir])
  }
}

/**
 * A rendered diagram with ids of its own, from its source and its theme, so the same build gives the same ids.
 * The root changes, and its stylesheet's `#my-svg` selectors follow it. So does every id the drawing points at from
 * inside itself (markers, gradients, through `url(#…)` or `href="#…"`): a reference resolves to the first element of
 * the document with that id, so with a shared marker id the dark copy drew its arrowheads with the light copy's
 * marker, styled light and hidden in dark. The ids nothing inside points at (nodes, the `my-svg-entity-…` anchors a
 * link may point at) stay as they were, shared by the two copies, and a link resolves to the copy shown.
 */
export function ownId(svg: string | null, source: string, theme: string): string | null {
  if (!svg) return svg
  let h = 5381
  for (let i = 0; i < source.length; i++) h = ((h << 5) + h + source.charCodeAt(i)) | 0
  const id = `msvg-${(h >>> 0).toString(36)}-${theme}`
  const refs = new Set([...svg.matchAll(/url\(\s*['"]?#(my-svg[^)'"\s]+)['"]?\s*\)|href="#(my-svg[^"]+)"/g)].map((m) => (m[1] ?? m[2])!))
  let out = svg.replace(/(<svg\b[^>]*\bid=")my-svg(")/, `$1${id}$2`).replace(/#my-svg(?![\w-])/g, `#${id}`)
  for (const r of refs) {
    const exact = r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    out = out.replace(new RegExp(`(\\bid="|#)${exact}(?![\\w-])`, "g"), `$1${id}${r.slice("my-svg".length)}`)
  }
  return out
}

/** The copy-able source block every fence gets: Copy copies the raw text. */
function sourceBlock(raw: string, lang: string): string {
  return `<div class="code"><button class="copy" type="button">Copy</button>` +
    `<pre><code class="lang-${escapeHtml(lang || "text")}">${highlight(raw, lang)}</code></pre></div>`
}

/**
 * A ```markdown block: the source it always was (Copy copies it raw), plus its rendered preview, behind a Source / Preview
 * tablist (shared/mdpreview.js). Source shows first. The preview is written at build time from the same renderer, with
 * raw HTML held to the allowlist of MarkdownPreview.ts, so nothing is fetched or run to draw it. The bar and the preview are
 * `hidden` until the script reveals them: a page that never ships it keeps the plain source block.
 */
function markdownBlock(raw: string, lang: string): string {
  let preview: string
  try {
    preview = renderPreview(raw, { render: (m) => render(m, { mermaid: false, preview: false }), inline })
  } catch {
    return sourceBlock(raw, lang)
  }
  const id = nextPreviewId()
  const tab = (name: string, label: string, on: boolean) =>
    `<button type="button" role="tab" class="mdb-tab" id="${id}-tab-${name}" aria-selected="${on}" aria-controls="${id}-${name}" tabindex="${on ? 0 : -1}">${label}</button>`
  return `<div class="mdb">` +
    `<div class="mdb-bar" role="tablist" aria-label="View of this Markdown block" hidden>${tab("src", "Source", true)}${tab("prev", "Preview", false)}</div>` +
    `<div class="mdb-src" role="tabpanel" id="${id}-src" aria-labelledby="${id}-tab-src">${sourceBlock(raw, lang)}</div>` +
    `<div class="mdb-preview" role="tabpanel" id="${id}-prev" aria-labelledby="${id}-tab-prev" tabindex="0" hidden>${preview}</div>` +
    `</div>`
}

/**
 * `mermaid: false` keeps mermaid blocks as source: for content from outside (a PR body, a repo's docs), whose diagrams would otherwise run mmdc and be inlined unsanitised.
 * `preview: false` keeps a ```markdown block as its source alone, with no Source / Preview toggle (the preview itself renders this way).
 */
export function render(md: string, opts: { mermaid?: boolean; preview?: boolean } = {}): string {
  return renderCore(md, (lang, raw) => {
    if (lang === "mermaid") {
      // Conversion to SVG happens at build time when mmdc is present. When it is not, the
      // block degrades to the legible source and says so, because a generator that needs a
      // heavy toolchain to produce anything is a generator people stop running.
      // Two SVGs, one per theme, swapped by CSS. mermaid bakes its palette into the file, so a
      // single diagram would stay light in a dark document: the page would follow the reader
      // and the picture would not. Rendering twice costs build time and keeps the theme swap free
      // of script; the copy buttons on fenced blocks are the only script a page may carry.
      // each copy gets its own ids (ownId): mermaid names every svg "my-svg" and scopes its stylesheet to #my-svg, so with
      // two copies on a page the later stylesheet (the dark one) styled the light copy too, and the dark
      // copy's arrowheads pointed at the light copy's markers
      const light = ownId(opts.mermaid === false ? null : mermaidSvg(raw, "default"), raw, "l")
      const dark = light ? ownId(mermaidSvg(raw, "dark"), raw, "d") : null
      return (light
        ? `<figure class="mermaid" data-mermaid-state="rendered" data-zoom>` +
          `<div class="mermaid-light">${light}</div>` +
          `<div class="mermaid-dark">${dark ?? light}</div>` +
          `</figure>`
        : `<pre class="mermaid" data-mermaid-state="unavailable">${escapeHtml(raw)}</pre>`)
    }
    if (/^(markdown|md)$/i.test(lang) && opts.preview !== false) return markdownBlock(raw, lang)
    // Every fenced block is something a reader may want to paste somewhere, so it carries a copy button.
    return sourceBlock(raw, lang)
  })
}

/**
 * `tokens` defaults to the skill's, which keeps the render of a repository with no theme identical
 * to the byte. `themeSource` is stamped in a comment: a page whose colours cannot be traced is a
 * page whose colours nobody can fix.
 */
export function page(
  body: string,
  title: string,
  source: string,
  tokens: string = TOKENS,
  themeSource = "defaut du skill",
): string {
  // a refused image keeps its style too: the image rules live in VIEWER_CSS, the one source for every template
  const zoom = /\sdata-zoom[\s>]/.test(body) || body.includes('class="md-img-refused"')
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<!-- theme: ${escapeHtml(themeSource)} -->
<style>
${tokens}${LAYOUT}${TOKEN_CSS}${body.includes('class="mdb"') ? MDB_CSS : ""}${zoom ? VIEWER_CSS : ""}
</style>
</head>
<body>
<main>
<p class="src">${escapeHtml(source)}</p>
${body}
</main>
${body.includes('<button class="copy"') ? COPY_SCRIPT + "\n" : ""}${body.includes('class="mdb"') ? MDB_SCRIPT + "\n" : ""}${zoom ? `${viewerHtml()}\n<script>\n${VIEWER_SCRIPT}\n</script>\n` : ""}</body>
</html>
`
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const VALEURS = ["--out", "--title", "--theme"]
  const src = argv.find((a) => !a.startsWith("--") && !VALEURS.includes(argv[argv.indexOf(a) - 1]!))
  if (!src) {
    console.error(
      "usage: bun RenderMarkdown.ts <input.md> [--out <file.html>] [--title <title>] [--theme <file.css>]",
    )
    process.exit(64)
  }
  const at = (flag: string) => {
    const k = argv.indexOf(flag)
    return k > -1 ? argv[k + 1] : undefined
  }
  const md = await Bun.file(src).text()
  const first = md.split("\n").find((l) => /^#\s+/.test(l))
  const title = at("--title") ?? (first ? first.replace(/^#\s+/, "") : src.split("/").pop()!)
  const out = at("--out") ?? src.replace(/\.md$/, ".html")
  const theme = resolveTheme(out, { themeFile: at("--theme"), lang: "fr" })
  writeBoardFile(out, page(render(md), title, src, theme.css, theme.source), { ...previewFlags(argv), runtime: true })
  console.log(out)
}
