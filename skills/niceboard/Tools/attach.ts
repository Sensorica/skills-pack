/**
 * Files in the board's chat drawer: paste images, PDFs and other files into the chat, see a cited diagram element
 * in the conversation, see the assistant's images there, and open them full screen.
 *
 * A pasted or dropped file goes to POST /live/attach and is written beside the board, in `attachments/`, named by the
 * screenshot rule (`<board>-<what>-<YYYY-MM-DD>-<HHMM>.<ext>`); the folder ignores itself, so nothing in it is ever
 * committed. A message carries its files as marker lines, `[image: <name>](attachments/<file>)` or
 * `[file: <name>](attachments/<file>)`, or `[text: Pasted text · N lines](attachments/<file>)` for a long text pasted into the
 * box: the drawer draws them (an image as a thumbnail that opens in the zoom viewer,
 * anything else as a chip), and the tail names each one by its absolute path on a FILE line, so the session reads it.
 */
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, join, relative, sep } from "node:path"

/** The most one file may weigh. */
export const ATTACH_MAX = 15 * 1024 * 1024
export const ATTACH_DIR = "attachments"
const IMAGE = /^(png|jpe?g|gif|webp|svg|avif|bmp)$/

/** A marker line in a message: kind, the name shown, the file under attachments/. */
export const MARKER = /^\[(image|file|text): ([^\]\n<]{1,200})\]\((attachments\/[A-Za-z0-9._-]{1,200})\)$/

const pad = (n: number) => String(n).padStart(2, "0")
/** Local date and time, as every file name the agent writes for the user. */
function stamp(d = new Date()) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}` }
/** A file name's words as a slug: what the file shows, never a path. */
export function slug(name: string) {
  return basename(name, extname(name)).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)
}
function extOf(name: string, type: string) {
  const e = extname(name).slice(1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8)
  if (e) return e
  const t = /^image\/(png|jpeg|gif|webp|svg\+xml|avif)$/.exec(type)?.[1]
  return t ? (t === "svg+xml" ? "svg" : t === "jpeg" ? "jpg" : t) : "bin"
}
/** The attachments folder of a board's folder, made on first use with a .gitignore that ignores everything in it. */
export function attachDir(boardDir: string) {
  const d = join(boardDir, ATTACH_DIR)
  if (!existsSync(d)) mkdirSync(d, { recursive: true })
  const gi = join(d, ".gitignore")
  if (!existsSync(gi)) writeFileSync(gi, "*\n")
  return d
}
/** A free name for a file of a board, by the screenshot rule; a second file in the same minute gets -2, -3. */
export function attachName(boardDir: string, boardStem: string, original: string, type = "", at = new Date()) {
  const what = slug(original) || "file", ext = extOf(original, type), base = `${boardStem}-${what}-${stamp(at)}`
  let name = `${base}.${ext}`
  for (let n = 2; existsSync(join(boardDir, ATTACH_DIR, name)); n++) name = `${base}-${n}.${ext}`
  return name
}
const human = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)
/** The marker line a message carries for a file; a file that is not an image shows its size beside its name. */
export function markerFor(file: string, shown: string, size?: number) {
  const kind = IMAGE.test(extname(file).slice(1).toLowerCase()) ? "image" : "file"
  const label = (shown.replace(/[\]\n<]/g, " ").trim().slice(0, 180) || basename(file)) + (kind === "file" && size != null ? ` · ${human(size)}` : "")
  return `[${kind}: ${label}](${ATTACH_DIR}/${file})`
}
/** The marker line of a pasted text: its label (`Pasted text · 131 lines`) is all the message shows; the text is in the file. */
export function textMarker(file: string, label: string) {
  return `[text: ${label.replace(/[\]\n<]/g, " ").trim().slice(0, 180) || "Pasted text"}](${ATTACH_DIR}/${file})`
}
/** The absolute paths of the files a message carries, each checked to exist inside the board's attachments folder. */
export function filesIn(boardDir: string, text: string): string[] {
  const out: string[] = []
  for (const l of text.split("\n")) {
    const m = MARKER.exec(l.trim())
    if (!m) continue
    const p = join(boardDir, m[3]!)
    if (existsSync(p) && inside(join(boardDir, ATTACH_DIR), p) && !out.includes(p)) out.push(p)
  }
  return out
}
function inside(dir: string, p: string) {
  try { const r = relative(realpathSync(dir), realpathSync(p)); return !!r && !r.startsWith("..") && !r.startsWith(sep) } catch { return false }
}

/**
 * POST /live/attach?f=<board>&name=<file name>: the body is the file. Refuses empty, oversized and nameless files.
 * `&kind=text&label=<words>` stores a pasted text: always a .txt file, whatever name came with it, marked `[text: <label>]`.
 */
export async function attachResponse(req: Request, boardFile: string): Promise<Response> {
  const nostore = { "cache-control": "no-store" }
  const url = new URL(req.url), original = (url.searchParams.get("name") || "").slice(0, 300)
  // the body is read before any answer: a refusal sent mid-upload leaves the sender waiting on a body nobody reads; the
  // server's own request cap (ATTACH_MAX plus a margin) bounds what can arrive
  const body = new Uint8Array(await req.arrayBuffer())
  if (!body.length) return Response.json({ ok: false, error: "empty file" }, { status: 400, headers: nostore })
  if (body.length > ATTACH_MAX) return Response.json({ ok: false, error: `over ${ATTACH_MAX / 1048576} MB` }, { status: 413, headers: nostore })
  if (!original.trim()) return Response.json({ ok: false, error: "a file needs a name" }, { status: 400, headers: nostore })
  const dir = dirname(boardFile), stem = basename(boardFile).replace(/\.html$/, "")
  const pasted = url.searchParams.get("kind") === "text", label = (url.searchParams.get("label") || "").slice(0, 200)
  const marker = (file: string) => (pasted ? textMarker(file, label || original.replace(/\.[^.]*$/, "")) : markerFor(file, original, body.length))
  attachDir(dir)
  // the same bytes already attached to this board are that file again (a paste repeated, a file dropped twice; pm#100)
  const same = sameFile(dir, stem, body)
  if (same) return Response.json({ ok: true, file: same, size: body.length, marker: marker(same), again: true }, { headers: nostore })
  // a pasted text is a text file, whatever the name it came with: its extension is not the sender's to choose
  const file = attachName(dir, stem, pasted ? `${slug(original) || "pasted-text"}.txt` : original, req.headers.get("content-type") || "")
  writeFileSync(join(dir, ATTACH_DIR, file), body)
  return Response.json({ ok: true, file, size: body.length, marker: marker(file) }, { headers: nostore })
}

/** A file of this board's attachments with exactly these bytes, if there is one: compared by size, then by digest. */
export function sameFile(boardDir: string, boardStem: string, body: Uint8Array): string | null {
  const d = join(boardDir, ATTACH_DIR)
  let digest = ""
  for (const f of readdirSync(d)) {
    if (!f.startsWith(boardStem + "-")) continue
    const p = join(d, f)
    if (statSync(p).size !== body.length) continue
    digest ||= createHash("sha256").update(body).digest("hex")
    if (createHash("sha256").update(readFileSync(p)).digest("hex") === digest) return f
  }
  return null
}

/** Headers for a file served from an attachments folder: never sniffed, never a page that runs (an SVG stays a picture). */
export const ATTACH_HEADERS = { "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'", "cache-control": "no-store" }
export const isAttachment = (path: string) => path.split("/").includes(ATTACH_DIR)

/**
 * `say <board> --image <path>`: the image goes into the board's attachments, by the same naming rule, and the reply
 * carries its marker. The path must lie inside the board's folder once links are resolved.
 */
export function sayImage(boardDir: string, boardStem: string, path: string): { ok: true; marker: string } | { ok: false; error: string } {
  let real: string
  try { real = realpathSync(path) } catch { return { ok: false, error: `no such file: ${path}` } }
  if (!inside(boardDir, real)) return { ok: false, error: `${path} is outside the board's folder (${boardDir}); copy it there first` }
  if (!statSync(real).isFile()) return { ok: false, error: `${path} is not a file` }
  if (statSync(real).size > ATTACH_MAX) return { ok: false, error: `${path} is over ${ATTACH_MAX / 1048576} MB` }
  const att = attachDir(boardDir)
  // already an attachment of this board: shown where it is
  if (inside(att, real)) return { ok: true, marker: markerFor(basename(real), basename(real)) }
  // the same bytes already attached are that file again, as for a paste repeated: no second copy
  const same = sameFile(boardDir, boardStem, new Uint8Array(readFileSync(real)))
  if (same) return { ok: true, marker: markerFor(same, basename(real), statSync(real).size) }
  const file = attachName(boardDir, boardStem, basename(real))
  copyFileSync(real, join(att, file))
  return { ok: true, marker: markerFor(file, basename(real), statSync(real).size) }
}

/**
 * A zone of an image:
 * `[zone: x,y,w,h](attachments/<file>) <comment>`, the rectangle in fractions of the image (0 to 1), so
 * it names the same pixels at any zoom. The tail gives it a ZONE line with the pixels of the full image as well.
 */
export const ZONE = /^\[zone: ([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+)(?: · ([^\]\n"]{1,40}))?\]\((attachments\/[A-Za-z0-9._-]{1,200})\)(?: (.*))?$/
export type Zone = { path: string; f: [number, number, number, number]; px?: [number, number, number, number]; text: string; label?: string }

/** The pixel size of a PNG, GIF, JPEG or WebP from its header; null for anything else (an SVG has no pixels of its own). */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const u32 = (i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!
  const le16 = (i: number) => b[i]! | (b[i + 1]! << 8)
  const tag = (i: number, s: string) => s.split("").every((c, k) => b[i + k] === c.charCodeAt(0))
  if (b.length >= 24 && b[0] === 0x89 && tag(1, "PNG")) return { w: u32(16), h: u32(20) }
  if (b.length >= 10 && tag(0, "GIF8")) return { w: le16(6), h: le16(8) }
  if (b.length >= 30 && tag(0, "RIFF") && tag(8, "WEBP")) {
    if (tag(12, "VP8X")) return { w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) }
    if (tag(12, "VP8 ")) return { w: le16(26) & 0x3fff, h: le16(28) & 0x3fff }
    if (tag(12, "VP8L")) { const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24); return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 } }
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // a JPEG: walk its markers to the first start-of-frame
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]!
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: u16(i + 7), h: u16(i + 5) }
      i += 2 + u16(i + 2)
    }
  }
  return null
}

/** The zones a message carries, each on an image of the board's attachments, with its pixels when the image has them. */
export function zonesIn(boardDir: string, text: string): Zone[] {
  const out: Zone[] = []
  for (const l of text.split("\n")) {
    const m = ZONE.exec(l.trim())
    if (!m) continue
    const f = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number]
    if (f.some((n) => !Number.isFinite(n) || n < 0 || n > 1) || f[0] + f[2] > 1.0001 || f[1] + f[3] > 1.0001 || !f[2] || !f[3]) continue
    const p = join(boardDir, m[6]!)
    if (!existsSync(p) || !inside(join(boardDir, ATTACH_DIR), p)) continue
    let px: Zone["px"]
    try {
      const s = imageSize(new Uint8Array(readFileSync(p).subarray(0, 65536)))
      if (s) px = [Math.round(f[0] * s.w), Math.round(f[1] * s.h), Math.round(f[2] * s.w), Math.round(f[3] * s.h)]
    } catch {}
    out.push({ path: p, f, ...(px ? { px } : {}), text: (m[7] ?? "").trim(), ...(m[5]?.trim() ? { label: m[5].trim() } : {}) })
  }
  return out
}
/** The tail's line for a zone: the image, the rectangle in fractions, and in pixels when known. */
export const zoneLine = (z: Zone) => `ZONE ${z.path} ${z.f.map((n) => +n.toFixed(4)).join(",")}${z.px ? ` px ${z.px.join(",")}` : ""}${z.label ? ` label="${z.label}"` : ""}`
