/**
 * shared/repoRead.ts: the one guarded read of a file another board names in its frontmatter (pm#104). The
 * architecture board reads its requirements source this way, the interfaces board its architecture source.
 *
 * The path is repo-relative, ends in .md, has no `..`; it is resolved through symlinks and must stay inside
 * the source's git root; nothing is read on a `--public` build or without a source path. Each template
 * passes its own error class, so a refusal reads as that template's.
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path"

export function gitRoot(dir: string): string | null {
  try { return execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() } catch { return null }
}

export type RepoRead = { path: string; file: string; text: string }

/** The guard itself: `rel` is repo-relative with no `..`, names a file, and resolves, symlinks followed, inside
 * `root` (a sibling such as `repo-evil` is outside). Gives the real path, or why not. The annexe uses it for test
 * files of any type, where a miss means pending rather than an error. */
export function repoPath(root: string, rel: string, ext?: string): { file: string } | { why: string } {
  if (isAbsolute(rel) || rel.split("/").includes("..") || (ext && !rel.endsWith(ext))) return { why: `must be a repo-relative ${ext ?? ""}${ext ? " " : ""}path with no ..` }
  const file = join(root, rel)
  if (!existsSync(file) || !statSync(file).isFile()) return { why: `is not a file in ${basename(root)}` }
  const real = realpathSync(file), realRoot = realpathSync(root)
  if (!real.startsWith(realRoot + sep)) return { why: "resolves outside the repository" }
  return { file: real }
}

/** `key` names the frontmatter field in every message (`requirements: x.md must be …`). */
export function readRepoFile(key: string, rel: string | undefined, opts: { sourcePath?: string; public?: boolean }, Err: new (m: string) => Error): RepoRead | null {
  if (!rel || opts.public || !opts.sourcePath) return null
  const root = gitRoot(dirname(resolve(opts.sourcePath)))
  if (!root) throw new Err(`${key}: ${rel}: the source is not in a git repository, so the path has no root to resolve against`)
  const p = repoPath(root, rel, ".md")
  if ("why" in p) throw new Err(`${key}: ${rel} ${p.why}`)
  return { path: rel, file: p.file, text: readFileSync(p.file, "utf8") }
}
