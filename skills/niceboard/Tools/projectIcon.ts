/**
 * projectIcon.ts: the favicon a board carries, resolved from where the page lands, like its theme.
 *
 * A board carries the project's own
 * mark, inlined, so a row of tabs says which board is which and the page stays offline. The lookup,
 * first hit wins:
 *
 * 1. `--icon <file>`, explicit.
 * 2. A declared `.local/state/icon.{png,svg,ico}` in the page's folder or the nearest folder above
 *    it. The walk does not stop at the git root, so a workspace that groups several repositories
 *    under one client declares its mark once, above them,
 *    and that declaration wins over each repository's own favicon.
 * 3. The repository's own favicon by convention: `favicon.{png,svg,ico}` in a short list of the
 *    folders web projects keep it in.
 * 4. None: no icon link at all. The skill has no mark of its own to stand in, and a borrowed one
 *    would name the wrong project.
 *
 * A raster larger than 64 px is shrunk to 64 px with ImageMagick when `magick` or `convert` is on
 * PATH; without it the file is inlined as it is. SVG is always inlined as it is.
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path"
import { repoRoot } from "./render/projectTheme.ts"

export type Icon = { href: string; source: string }

const EXTS = ["png", "svg", "ico"] as const
const MIME: Record<string, string> = { ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" }
/** Where a web project keeps its favicon. Bounded: a repository is never scanned. */
const FAVICON_DIRS = ["static", "ui/static", "app/static", "web/static", "public", "src/lib/assets", "."]

const isFile = (p: string) => existsSync(p) && statSync(p).isFile()

/** The declared icon nearest the page: `.local/state/icon.*` in its folder or any folder above. */
export function declaredIcon(fromDir: string): string | null {
  for (let d = resolve(fromDir); ; d = dirname(d)) {
    for (const ext of EXTS) {
      const p = join(d, ".local", "state", `icon.${ext}`)
      if (isFile(p)) return p
    }
    if (dirname(d) === d) return null
  }
}

/** The repository's own favicon, found by convention under its root. */
export function repoFavicon(root: string): string | null {
  for (const dir of FAVICON_DIRS) {
    for (const ext of EXTS) {
      const p = join(root, dir, `favicon.${ext}`)
      if (isFile(p)) return p
    }
  }
  return null
}

const shrinker = (): string | null => Bun.which("magick") ?? Bun.which("convert")

const cache = new Map<string, string>()

/** The file as a data URI, shrunk to 64 px when it is a raster and ImageMagick is there to do it. */
export function dataUri(file: string): string {
  const known = cache.get(file)
  if (known) return known
  const ext = extname(file).toLowerCase()
  let mime = MIME[ext] ?? "image/png"
  let bytes = readFileSync(file)
  const tool = ext === ".svg" ? null : shrinker()
  if (tool) {
    try {
      // `[0]` takes the first frame of a multi-size .ico; `64x64>` only ever shrinks.
      bytes = execFileSync(tool, [`${file}[0]`, "-resize", "64x64>", "png:-"], { stdio: ["ignore", "pipe", "ignore"] })
      mime = "image/png"
    } catch {
      // a file ImageMagick cannot read is inlined as it is
    }
  }
  const uri = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`
  cache.set(file, uri)
  return uri
}

/**
 * The icon for a page that will land at `outPath`, or null when nothing declares one. `source`
 * names the file for the page's head comment: as given for `--icon`, otherwise relative to the
 * page, so a page never carries the builder's absolute path for an icon it found itself.
 */
export function resolveIcon(outPath: string, opts: { iconFile?: string } = {}): Icon | null {
  const outDir = dirname(resolve(outPath))
  if (opts.iconFile) return { href: dataUri(resolve(opts.iconFile)), source: opts.iconFile }
  const root = repoRoot(outDir)
  const file = declaredIcon(outDir) ?? (root ? repoFavicon(root) : null)
  return file ? { href: dataUri(file), source: relative(outDir, file) } : null
}

/** The `<link rel="icon">` for a page head, with a comment naming where it came from. */
export function iconLink(icon: Icon | null, publicPage = false): string {
  if (!icon) return "<!-- icon: none -->"
  const source = publicPage && isAbsolute(icon.source) ? basename(icon.source) : icon.source
  const esc = source.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/--/g, "- -")
  return `<!-- icon: ${esc} -->\n<link rel="icon" href="${icon.href}">`
}

/** Put the icon into a page built by the renderer's `page()`, right after its `<title>`. */
export function withIcon(html: string, icon: Icon | null, publicPage = false): string {
  return html.replace(/<\/title>\n/, `</title>\n${iconLink(icon, publicPage)}\n`)
}
