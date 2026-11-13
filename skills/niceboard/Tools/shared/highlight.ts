/**
 * shared/highlight.ts: highlight a whole file at build time with Pygments, returned one HTML string per
 * line, so a diff row can show either side of any line already coloured.
 *
 * Pygments runs as the `pygmentize` CLI with the raw formatter (`-f raw`), which prints one token
 * per line as `Token.Type<TAB>'python repr'`. Parsing that here keeps the tool TypeScript; a token
 * that spans lines (a block comment, a multi-line string) is split at each newline and its class
 * reopened on the next line, so every line is balanced HTML on its own.
 */
import { escapeHtml } from "../render/RenderMarkdown.ts"

/** Token type to the class the PR stylesheet colours, coarse on purpose: six hues read, twenty do not. Prefixed `t`, so no token class can collide with a row class (`tr.c` once made every context line look like a comment). */
export function tokenClass(type: string): string {
  // doc comments (Rust's ///, Python's docstrings) are strings to Pygments, comments to a reader
  if (type.startsWith("Token.Comment") || type.startsWith("Token.Literal.String.Doc")) return "tc"
  if (type.startsWith("Token.Literal.String")) return "ts"
  if (type.startsWith("Token.Literal.Number")) return "tn"
  if (type.startsWith("Token.Keyword")) return "tk"
  if (type.startsWith("Token.Name.Function") || type.startsWith("Token.Name.Class")) return "tf"
  if (type.startsWith("Token.Name.Builtin") || type.startsWith("Token.Name.Decorator") || type.startsWith("Token.Name.Attribute") || type.startsWith("Token.Name.Tag")) return "tb"
  if (type.startsWith("Token.Operator") || type.startsWith("Token.Punctuation")) return "to"
  return ""
}

/** A Python string repr ('...' or "...", with backslash escapes) back to the string it denotes. */
export function unrepr(r: string): string {
  const q = r[0]
  if ((q !== "'" && q !== '"') || r[r.length - 1] !== q) return r
  const s = r.slice(1, -1)
  let out = ""
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (ch !== "\\") { out += ch; continue }
    const n = s[++i]
    if (n === "n") out += "\n"
    else if (n === "t") out += "\t"
    else if (n === "r") out += "\r"
    else if (n === "x") { out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16)); i += 2 }
    else if (n === "u") { out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16)); i += 4 }
    else if (n === "U") { out += String.fromCodePoint(parseInt(s.slice(i + 1, i + 9), 16)); i += 8 }
    else out += n ?? ""
  }
  return out
}

/** Files known by their whole name, before any extension rule (dotfiles have no extension of their own). */
const BY_NAME: Record<string, string> = {
  dockerfile: "docker", makefile: "make", ".gitignore": "bash", ".gitattributes": "bash", ".gitmodules": "ini", ".npmrc": "ini",
  ".editorconfig": "ini", ".prettierrc": "json", ".prettierignore": "bash", ".eslintignore": "bash", ".envrc": "bash",
  "cargo.lock": "toml", "bun.lock": "json", "flake.lock": "json", ".postcssrc": "json",
}

/** The Pygments lexer for a path, by its name or extension; null means plain text. */
export function lexerFor(path: string): string | null {
  const name = path.split("/").pop()!.toLowerCase()
  if (BY_NAME[name]) return BY_NAME[name]!
  if (/^\.env(\.|$)/.test(name)) return "bash"
  const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()
  const map: Record<string, string> = {
    rs: "rust", ts: "typescript", tsx: "tsx", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx",
    svelte: "html", html: "html", patch: "diff", diff: "diff", ini: "ini", cfg: "ini", conf: "ini", xml: "xml", svg: "xml", graphql: "graphql", gql: "graphql", dockerfile: "docker", lock: "toml", jsonc: "json", sql: "sql", css: "css", scss: "scss", json: "json", yaml: "yaml", yml: "yaml", toml: "toml",
    md: "markdown", sh: "bash", bash: "bash", nix: "nix", py: "python", php: "php", go: "go", vue: "html",
  }
  return ext ? (map[ext] ?? null) : null
}

/** Plain lines, escaped, for a file Pygments cannot or need not colour. */
export const plainLines = (text: string) => text.split("\n").map(escapeHtml)

/** One HTML string per line of `text`, coloured by Pygments; falls back to plain lines on any failure. */
export function highlightLines(text: string, path: string): string[] {
  const lexer = lexerFor(path)
  if (!lexer || text.length > 400_000) return plainLines(text)
  const run = Bun.spawnSync(["pygmentize", "-f", "raw", "-l", lexer], { stdin: new TextEncoder().encode(text), stdout: "pipe", stderr: "pipe" })
  return run.exitCode === 0 ? fromRaw(run.stdout.toString(), text) : plainLines(text)
}

/** The same, without blocking: Gather colours a whole repository with several of these at once. */
export async function highlightLinesAsync(text: string, path: string): Promise<string[]> {
  const lexer = lexerFor(path)
  if (!lexer || text.length > 400_000) return plainLines(text)
  const run = Bun.spawn(["pygmentize", "-f", "raw", "-l", lexer], { stdin: new TextEncoder().encode(text), stdout: "pipe", stderr: "pipe" })
  const [out, code] = await Promise.all([new Response(run.stdout).text(), run.exited])
  return code === 0 ? fromRaw(out, text) : plainLines(text)
}

/** Pygments' raw token stream, back into one balanced HTML string per line of `text`. */
function fromRaw(raw: string, text: string): string[] {
  const lines: string[] = [""]
  for (const row of raw.split("\n")) {
    const tab = row.indexOf("\t")
    if (tab < 0) continue
    const cls = tokenClass(row.slice(0, tab))
    const parts = unrepr(row.slice(tab + 1)).split("\n")
    parts.forEach((p, i) => {
      if (i > 0) lines.push("")
      if (p) lines[lines.length - 1] += cls ? `<span class="${cls}">${escapeHtml(p)}</span>` : escapeHtml(p)
    })
  }
  // Pygments ends its output with a newline even when the file has none: keep the file's own line count
  const want = text.split("\n").length
  while (lines.length > want) lines.pop()
  while (lines.length < want) lines.push("")
  return lines
}
