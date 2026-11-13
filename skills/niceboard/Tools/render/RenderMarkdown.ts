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

export const COPY_SCRIPT = `<script>
// one listener on the document, so a copy button a Live patch draws after load copies like the others
document.addEventListener("click", function (e) {
  var b = e.target && e.target.closest && e.target.closest("button.copy")
  if (!b || !b.nextElementSibling) return
  var text = b.nextElementSibling.innerText
  function done() { b.textContent = "Copied"; setTimeout(function () { b.textContent = "Copy" }, 1500) }
  function fallback() {
    var t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0"
    document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); done()
  }
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback)
  else fallback()
})
</script>`

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { VIEWER_CSS, VIEWER_SCRIPT, viewerHtml } from "./DiagramViewer.ts"
import { resolveTheme } from "./projectTheme.ts"
import { TOKENS } from "./theme.ts"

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
.hl-cmd{color:var(--accent);font-weight:600}
.hl-flag{color:var(--warn)}
.hl-str{color:var(--ok)}
.hl-cmt{color:var(--dim);font-style:italic}
.hl-key{color:var(--accent)}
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
 * Highlighting is deliberately shallow and language-bounded: bash, ts and json are what our
 * artefacts contain. An unknown language returns escaped text and nothing else, because a
 * highlighter that guesses wrong is worse than a grey block, exactly as with the markdown
 * subset. Tokens are escaped as they are wrapped, never after, so a `<` inside a string
 * cannot escape its span.
 */
const RULES: Record<string, { re: RegExp; cls: string }[]> = {
  bash: [
    { re: /#.*$/gm, cls: "hl-cmt" },
    { re: /'[^']*'|"[^"]*"/g, cls: "hl-str" },
    { re: /(?<=\s)--?[A-Za-z][\w-]*/g, cls: "hl-flag" },
    { re: /^\s*[a-z][\w./-]*/gm, cls: "hl-cmd" },
  ],
  ts: [
    { re: /\/\/.*$/gm, cls: "hl-cmt" },
    { re: /'[^']*'|"[^"]*"|`[^`]*`/g, cls: "hl-str" },
    { re: /\b(const|let|function|return|export|import|if|else|for|await|async|type|interface)\b/g, cls: "hl-key" },
  ],
  json: [
    { re: /"[^"]*"(?=\s*:)/g, cls: "hl-key" },
    { re: /"[^"]*"/g, cls: "hl-str" },
  ],
  python: [
    { re: /#.*$/gm, cls: "hl-cmt" },
    { re: /'[^']*'|"[^"]*"/g, cls: "hl-str" },
    { re: /\b(from|import|def|class|return|if|elif|else|for|while|in|with|as|try|except|finally|raise|lambda|yield|async|await|None|True|False|not|and|or|is)\b/g, cls: "hl-key" },
  ],
}

export function highlight(code: string, lang: string): string {
  // `Object.hasOwn`, not a direct lookup: `lang` comes from the document, and `RULES.__proto__`,
  // `.constructor`, `.toString`, `.valueOf`, `.hasOwnProperty` return an inherited value that is
  // not iterable, so rendering threw instead of producing text. `\w` already contains the
  // underscore, so this held before the fence was widened too.
  const cle = lang === "js" || lang === "typescript" ? "ts" : lang
  const rules = Object.hasOwn(RULES, cle) ? RULES[cle] : undefined
  if (!rules) return escapeHtml(code)
  const marks: { start: number; end: number; cls: string }[] = []
  for (const { re, cls } of rules) {
    re.lastIndex = 0
    for (const m of code.matchAll(re)) {
      const start = m.index!
      const end = start + m[0].length
      if (marks.some((k) => start < k.end && end > k.start)) continue
      marks.push({ start, end, cls })
    }
  }
  marks.sort((a, b) => a.start - b.start)
  let out = ""
  let at = 0
  for (const k of marks) {
    out += escapeHtml(code.slice(at, k.start))
    out += `<span class="${k.cls}">${escapeHtml(code.slice(k.start, k.end))}</span>`
    at = k.end
  }
  return out + escapeHtml(code.slice(at))
}

export function escapeHtml(s: string): string {
  // The double quote matters as much as `<`: without it, a URL containing one closes the
  // `href="…"` and opens an attribute, which rendered `<a href="a"onfocus=alert(1">x</a>` from
  // `[x](a"onfocus=alert(1)"y)`.
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/**
 * A URL scheme that may go into an `href`.
 *
 * **An allowlist, not a denylist**, because a denylist is bypassed by case, by a space, by an
 * entity; nobody can enumerate what a browser will accept one day. What is relative, an anchor,
 * or carries a known scheme passes; the rest becomes inert.
 */
function hrefSafe(url: string): string {
  const u = url.trim();
  // A scheme is what precedes the first `:` before any `/`, `?` or `#`.
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(u);
  if (!m) return u; // relative or an anchor: nothing to allow
  return ["http", "https", "mailto", "ftp"].includes(m[1]!.toLowerCase()) ? u : "#";
}

/** Code spans are pulled out first so nothing inside them is treated as markup. */
export function inline(raw: string): string {
  const spans: string[] = []
  let s = raw.replace(/`([^`]+)`/g, (_m, code) => {
    spans.push(`<code>${escapeHtml(code)}</code>`)
    return `\0${spans.length - 1}\0`
  })
  s = escapeHtml(s)
  // The URL goes through `hrefSafe` WHEN THE ATTRIBUTE IS BUILT. The escaping above is not enough:
  // it handles text, and `javascript:alert(1)` contains nothing to escape.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, texte: string, url: string) => `<a href="${hrefSafe(url)}">${texte}</a>`)
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
  return s.replace(/\0(\d+)\0/g, (_m, i) => spans[Number(i)]!)
}

function row(line: string): string[] {
  return line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim())
}

const isDivider = (l: string) => /^\|?[\s:-]*-[\s|:-]*\|?$/.test(l) && l.includes("-")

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
    return svg.includes("<svg") ? svg.slice(svg.indexOf("<svg")) : null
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

/** `mermaid: false` keeps mermaid blocks as source: for content from outside (a PR body, a repo's docs), whose diagrams would otherwise run mmdc and be inlined unsanitised. */
export function render(md: string, opts: { mermaid?: boolean } = {}): string {
  // YAML frontmatter is metadata, not content: it is not rendered.
  const lines = md.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").split("\n")
  const out: string[] = []
  let i = 0

  // A list item is a marker at some indent. A tab counts as four columns. A line indented deeper than the
  // item above it opens a sublist inside that item's <li>, to any depth, ordered or unordered.
  const ITEM = /^([ \t]*)([-*]|\d+\.)\s+(.*)$/
  const indentOf = (ws: string) => ws.replace(/\t/g, "    ").length
  const listAt = (): string => {
    const first = lines[i]!.match(ITEM)!
    const base = indentOf(first[1]!)
    const ordered = /\d/.test(first[2]!)
    const items: string[] = []
    while (i < lines.length) {
      const m = lines[i]!.match(ITEM)
      if (!m || indentOf(m[1]!) < base || /\d/.test(m[2]!) !== ordered) break
      const own = indentOf(m[1]!)
      i++
      let body = inline(m[3]!)
      while (i < lines.length) {
        const c = lines[i]!.match(ITEM)
        if (!c || indentOf(c[1]!) <= own) break
        body += `\n${listAt()}`
      }
      items.push(`<li>${body}</li>`)
    }
    const tag = ordered ? "ol" : "ul"
    return `<${tag}>\n${items.join("\n")}\n</${tag}>`
  }

  while (i < lines.length) {
    const line = lines[i]!

    if (!line.trim()) { i++; continue }

    // Fenced block. Mermaid stays legible as a pre rather than being interpreted.
    // The fence accepts anything that is not a space, not only `\w`. That is not a gratuitous
    // widening: under `\w*` the language COULD not carry a quote, so the raw interpolation below
    // was safe by accident, and a test written against it passed without proving anything. Safety
    // is now carried by `escapeHtml` when the attribute is built, the one place where it survives
    // a rewritten fence.
    const fence = line.match(/^```([^\s]*)/)
    if (fence) {
      const lang = fence[1] ?? ""
      i++
      const body: string[] = []
      while (i < lines.length && !/^```/.test(lines[i]!)) { body.push(lines[i]!); i++ }
      i++
      const raw = body.join("\n")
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
        out.push(light
          ? `<figure class="mermaid" data-mermaid-state="rendered" data-zoom>` +
            `<div class="mermaid-light">${light}</div>` +
            `<div class="mermaid-dark">${dark ?? light}</div>` +
            `</figure>`
          : `<pre class="mermaid" data-mermaid-state="unavailable">${escapeHtml(raw)}</pre>`)
      } else {
        // Every fenced block is something a reader may want to paste somewhere, so it carries a
        // copy button. The button copies innerText, never the highlight markup.
        out.push(
          `<div class="code"><button class="copy" type="button">Copy</button>` +
            `<pre><code class="lang-${escapeHtml(lang || "text")}">${highlight(raw, lang)}</code></pre></div>`,
        )
      }
      continue
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) { out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`); i++; continue }

    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { out.push("<hr>"); i++; continue }

    if (/^\s*[-*]\s+/.test(line)) { out.push(listAt()); continue }
    if (/^\s*\d+\.\s+/.test(line)) { out.push(listAt()); continue }

    if (line.startsWith(">")) {
      const body: string[] = []
      while (i < lines.length && lines[i]!.startsWith(">")) {
        body.push(lines[i]!.replace(/^>\s?/, "")); i++
      }
      out.push(`<blockquote><p>${inline(body.join(" "))}</p></blockquote>`)
      continue
    }

    if (line.includes("|") && isDivider(lines[i + 1] ?? "")) {
      const head = row(line)
      i += 2
      const body: string[][] = []
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) { body.push(row(lines[i]!)); i++ }
      const th = head.map((c) => `<th>${inline(c)}</th>`).join("")
      const tr = body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("\n")
      out.push(`<div class="wrap"><table>\n<thead><tr>${th}</tr></thead>\n<tbody>\n${tr}\n</tbody>\n</table></div>`)
      continue
    }

    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,6}\s|```|>|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i]!)) {
      para.push(lines[i]!); i++
    }
    out.push(`<p>${inline(para.join(" "))}</p>`)
  }

  return out.join("\n")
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
  const zoom = body.includes(" data-zoom>")
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<!-- theme: ${escapeHtml(themeSource)} -->
<style>
${tokens}${LAYOUT}${zoom ? VIEWER_CSS : ""}
</style>
</head>
<body>
<main>
<p class="src">${escapeHtml(source)}</p>
${body}
</main>
${body.includes('<button class="copy"') ? COPY_SCRIPT + "\n" : ""}${zoom ? `${viewerHtml()}\n<script>\n${VIEWER_SCRIPT}\n</script>\n` : ""}</body>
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
  const theme = resolveTheme(out, { themeFile: at("--theme") })
  await Bun.write(out, page(render(md), title, src, theme.css, theme.source))
  console.log(out)
}
