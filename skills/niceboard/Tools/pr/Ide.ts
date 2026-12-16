#!/usr/bin/env bun
/**
 * pr/Ide.ts: the IDE without a pull request (#231). One instance per repository and sha, at
 * `<repo>/.local/ide/<sha12>/`, which every board of a series links its code references into (shared/codelink.ts):
 *
 *   bun Ide.ts <repoDir> [--sha <rev>] [--no-index] [--no-code]
 *       reads the repo at <rev> (default HEAD) with pr/Gather.ts's gatherSha: the tree, every text file highlighted
 *       (ide.hl), a detached worktree the live server serves (ide.code), the SCIP index (ide.xref*), then writes the
 *       source ide.md and compiles the PR board in its no-PR mode to ide.html. A second run on the same sha reuses
 *       the index. Serve the folder that holds the instances, once, for every board: bun Live.ts serve <repo>/.local/ide
 *   bun Ide.ts clean <repoDir> --sha <rev>
 *       removes that instance and its worktree
 *
 * Nothing is read from a forge and nothing is posted.
 */
import { execFileSync } from "node:child_process"
import { existsSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { gatherSha } from "./Gather.ts"
import { buildPR } from "./PR.ts"
import { ideDir } from "../shared/codelink.ts"
import { writeBoardFile } from "../shared/writeboard.ts"

const git = (dir: string, args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()

export async function buildIde(repoDir: string, rev = "HEAD", opts: { code?: boolean; index?: boolean } = {}): Promise<{ dir: string; html: string; sha: string }> {
  const root = git(resolve(repoDir), ["rev-parse", "--show-toplevel"])
  const sha = git(root, ["rev-parse", "--verify", `${rev}^{commit}`])
  const dir = ideDir(root, sha)
  const { data } = await gatherSha(sha, root, dir, opts.code ?? true, opts.index ?? true)
  const src = `---\ntemplate: pr\ndata: ide.pr.json\n${data.hl ? "code: ide.code\n" : ""}---\n\n# ${data.title}\n`
  const source = join(dir, "ide.md"), html = join(dir, "ide.html")
  writeFileSync(source, src)
  writeBoardFile(html, buildPR(src, { out: html, source: "ide.md", sourcePath: source, drawer: false }))
  return { dir, html, sha }
}

export function cleanIde(repoDir: string, rev: string): string {
  const root = git(resolve(repoDir), ["rev-parse", "--show-toplevel"])
  const dir = ideDir(root, git(root, ["rev-parse", "--verify", `${rev}^{commit}`]))
  const code = join(dir, "ide.code")
  if (existsSync(code)) try { git(root, ["worktree", "remove", "--force", code]) } catch {}
  rmSync(dir, { recursive: true, force: true })
  return dir
}

if (import.meta.main) {
  const argv = process.argv.slice(2), at = (f: string) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined }
  const pos = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--sha")
  if (pos[0] === "clean") {
    if (!pos[1] || !at("--sha")) { console.error("usage: bun Ide.ts clean <repoDir> --sha <rev>"); process.exit(64) }
    console.log(`removed ${cleanIde(pos[1], at("--sha")!)}`)
    process.exit(0)
  }
  if (!pos[0]) { console.error("usage: bun Ide.ts <repoDir> [--sha <rev>] [--no-index] [--no-code]"); process.exit(64) }
  try {
    const r = await buildIde(pos[0], at("--sha") ?? "HEAD", { code: !argv.includes("--no-code"), index: !argv.includes("--no-index") })
    console.log(r.html)
    console.error(`IDE at ${r.sha.slice(0, 8)}: serve every instance once with bun ${join(import.meta.dir, "..", "Live.ts")} serve ${join(r.dir, "..")}, then rebuild the boards that link into it`)
  } catch (e) {
    console.error(`Ide: ${e instanceof Error ? e.message.split("\n")[0] : e}`)
    process.exit(1)
  }
}
