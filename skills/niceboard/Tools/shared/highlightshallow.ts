/**
 * Highlighting is deliberately shallow and language-bounded: bash, ts and json are what our
 * artefacts contain. An unknown language returns escaped text and nothing else, because a
 * highlighter that guesses wrong is worse than a grey block, exactly as with the markdown
 * subset. Tokens are escaped as they are wrapped, never after, so a `<` inside a string
 * cannot escape its span.
 *
 * Pure (no file system, no process), so the page's markdown bundle (shared/mdclient.ts) draws a chat message and a reply
 * preview with the same rules the build draws a fenced block with (render/RenderMarkdown.ts keeps it as its fallback).
 */
import { escapeHtml } from "../render/escape.ts"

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

export function highlightShallow(code: string, lang: string): string {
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
