#!/usr/bin/env bun
/**
 * pr/Watch.ts: keep a PR board current while the PR moves. Every --every seconds (default 60) it asks the forge (GitHub, or Gitea through pr/Gitea.ts) for
 * the PR's pulse (state, review decision, head, last update, CI conclusions); when the pulse changes it re-gathers
 * the PR and rebuilds the board, and Live's page swaps the new data in place. The code worktree and the highlighted
 * tree are redone only when the head moved, since they are the slow part.
 *
 *   bun Watch.ts <source.md> [--every=60] [--once]
 *
 * A local board (gathered with --branch, no forge PR) has no forge to ask: its pulse is the branch's head commit, read
 * with git, and a moved head re-gathers it from local git alone.
 *
 * One line per change on stdout, for a Monitor: `PR <n> <what changed>` (`<slug>` on a local board). --once checks a single time and exits.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { getClaudeHome } from "../claudeHome.ts"
import { basename, dirname, join, resolve } from "node:path"
import { viewedOf } from "./Forge.ts"
import { gather, gatherLocal, type PRData } from "./Gather.ts"
import { giteaApi, giteaPulse } from "./Gitea.ts"
import { loadData, parsePR } from "./PR.ts"

export type Pulse = { state: string; decision: string; head: string; updatedAt: string; checks: string; viewed?: string; draft?: boolean; mine?: string }

/** The pulse of the data a board was built from, to compare with the forge's. */
export const pulseOf = (d: PRData): Pulse => ({
  state: d.state ?? "", decision: d.decision ?? "", head: d.headSha, updatedAt: d.updatedAt ?? "", draft: d.draft,
  checks: d.checks.map((c) => `${c.name}:${c.conclusion || c.status}`).sort().join(","),
  viewed: d.files.filter((f) => f.viewed).map((f) => f.path).sort().join(","),
  ...(d.conversation?.mine ? { mine: d.conversation.mine.map((r) => r.state + " " + r.url).sort().join(",") } : {}),
})

/**
 * The Board.ts a rebuild runs, found anew at each rebuild: this checkout's own copy, else the one under the
 * stable skills folder.
 */
export function boardTool(launchDir = join(import.meta.dir, ".."), stable = join(getClaudeHome(), "skills", "Niceboard", "Tools")): string {
  const own = join(launchDir, "Board.ts"), viaLink = join(stable, "Board.ts")
  if (!/[/\\]\.staging[/\\]/.test(launchDir) && existsSync(own)) return own
  return existsSync(viaLink) ? viaLink : own
}

/** A check's state in the words a Monitor filters on: pass, fail, pending, else GitHub's own word in lower case. */
const ciWord = (s: string) => ({ SUCCESS: "pass", FAILURE: "fail", ERROR: "fail", QUEUED: "pending", IN_PROGRESS: "pending", PENDING: "pending", EXPECTED: "pending", WAITING: "pending", REQUESTED: "pending" } as Record<string, string>)[s] ?? (s.toLowerCase() || "pending")

/** Which checks moved between two pulses' `name:STATE` lists, as `sweettest pending → fail`; a check that appears is `new → …`, one that vanishes `… → gone`. */
export function ciMoves(a: string, b: string): string[] {
  const parse = (l: string) => {
    const m = new Map<string, string[]>()
    for (const c of l.split(",").filter(Boolean)) { const i = c.lastIndexOf(":"), n = c.slice(0, i), st = ciWord(c.slice(i + 1)); (m.get(n) ?? m.set(n, []).get(n)!).push(st) }
    return new Map([...m].map(([n, v]) => [n, v.sort().join("/")]))
  }
  const was = parse(a), now = parse(b), out: string[] = []
  for (const n of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const x = was.get(n), y = now.get(n)
    if (x !== y) out.push(`${n} ${x ?? "new"} → ${y ?? "gone"}`)
  }
  return out
}

/** What moved between two pulses, in words; empty when nothing did. */
export function changes(a: Pulse, b: Pulse): string[] {
  const out: string[] = []
  if (a.state !== b.state) out.push(`state ${a.state || "?"} → ${b.state}`)
  if (a.decision !== b.decision) out.push(`review decision ${a.decision || "none"} → ${b.decision || "none"}`)
  if (a.head !== b.head) out.push(`head ${a.head.slice(0, 8)} → ${b.head.slice(0, 8)}`)
  if (a.draft !== undefined && b.draft !== undefined && a.draft !== b.draft) out.push(b.draft ? "back to draft" : "marked ready")
  if (a.mine !== undefined && b.mine !== undefined && a.mine !== b.mine) out.push("your own review changed on GitHub (posted, submitted or deleted)")
  if (a.checks !== b.checks) { const m = ciMoves(a.checks, b.checks); out.push(m.length ? "CI " + m.join(", ") : "CI changed") }
  if (a.viewed !== undefined && b.viewed !== undefined && a.viewed !== b.viewed) out.push("viewed files changed on GitHub")
  if (!out.length && a.updatedAt !== b.updatedAt) out.push("updated (comment, review or edit)")
  return out
}

function sh(cmd: string[], cwd: string): string {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")}: ${r.stderr.toString().trim().split("\n")[0]}`)
  return r.stdout.toString()
}

/** A local board's pulse: the branch's head commit, everything else as pulseOf leaves it for a board with no forge. */
export function localPulse(d: PRData, repoDir: string): Pulse {
  return { state: "", decision: "", head: sh(["git", "rev-parse", "--verify", `${d.head}^{commit}`], repoDir).trim(), updatedAt: "", checks: "", viewed: "", draft: false }
}

function forgePulse(n: number, repoDir: string, repo: string): Pulse {
  const v = JSON.parse(sh(["gh", "pr", "view", String(n), "--json", "state,reviewDecision,headRefOid,updatedAt,statusCheckRollup,isDraft"], repoDir))
  let viewed: string | undefined, mine: string | undefined
  try {
    const [o, r] = repo.split("/")
    const q = JSON.parse(sh(["gh", "api", "graphql", "-f", "query=query($o:String!,$r:String!,$n:Int!){ viewer{login} repository(owner:$o,name:$r){ pullRequest(number:$n){ reviews(last:20){ nodes{ author{login} state url } } } } }", "-f", `o=${o}`, "-f", `r=${r}`, "-F", `n=${n}`], repoDir))
    mine = (q.data.repository.pullRequest.reviews.nodes as { author?: { login?: string }; state: string; url: string }[]).filter((x) => x.author?.login === q.data.viewer.login).map((x) => x.state + " " + x.url).sort().join(",")
  } catch {}
  try { viewed = Object.entries(viewedOf(repo, n)).filter(([, on]) => on).map(([p]) => p).sort().join(",") } catch {}
  return {
    ...(viewed !== undefined ? { viewed } : {}),
    ...(mine !== undefined ? { mine } : {}),
    state: v.state ?? "", decision: v.reviewDecision ?? "", head: v.headRefOid, updatedAt: v.updatedAt ?? "", draft: !!v.isDraft,
    checks: (v.statusCheckRollup ?? []).map((c: { name?: string; context?: string; conclusion?: string; state?: string; status?: string }) => `${c.name ?? c.context ?? ""}:${c.conclusion || c.state || c.status || ""}`).sort().join(","),
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const src = argv.find((a) => !a.startsWith("--"))
  if (!src) { console.error("usage: bun Watch.ts <source.md> [--every=60] [--once]"); process.exit(64) }
  const every = Math.max(15, Number(argv.find((a) => a.startsWith("--every="))?.split("=")[1] ?? 60)) * 1000
  const sourcePath = resolve(src), srcDir = dirname(sourcePath)
  // gather writes where the board reads: beside the source's data: file, which need not be beside the source
  const dataPath = resolve(srcDir, parsePR(readFileSync(sourcePath, "utf8")).frontmatter.data ?? ""), outDir = dirname(dataPath)
  const repoDir = sh(["git", "rev-parse", "--show-toplevel"], srcDir).trim()
  const board = join(srcDir, basename(sourcePath).replace(/\.md$/, ".html"))
  const data = () => loadData(parsePR(readFileSync(sourcePath, "utf8")), sourcePath)
  let last = pulseOf(data())
  const first = data(), n = first.number!, id = first.forge === "local" ? first.slug ?? first.head : `PR ${n}`
  let busy = false
  const tick = async () => {
    // a re-highlight can outlast the interval; two ticks on the same worktree would race
    if (busy) return
    busy = true
    try { await step() } finally { busy = false }
  }
  const step = async () => {
    let now: Pulse
    try {
      const d = data()
      now = d.forge === "local" ? localPulse(d, repoDir) : d.forge === "gitea" && d.host ? await giteaPulse(giteaApi(d.host), d.repo.split("/")[0]!, d.repo.split("/")[1]!, n) : forgePulse(n, repoDir, d.repo)
    } catch (e) { console.log(`${id} pulse failed: ${(e as Error).message}`); return }
    const what = changes(last, now)
    if (!what.length) return
    const old = data(), headMoved = old.headSha !== now.head
    try {
      const { data: d, json } = old.forge === "local" ? await gatherLocal(old.head, old.base, repoDir, outDir, headMoved) : await gather(String(n), repoDir, outDir, headMoved)
      // without the code step gather leaves hl out; the highlighted tree of the same head is still right
      if (!headMoved && old.hl && !d.hl) writeFileSync(json, JSON.stringify({ ...d, hl: old.hl }))
      sh(["bun", boardTool(), sourcePath, "--out", board], srcDir)
      last = now
      console.log(`${id} ${what.join("; ")}: board rebuilt${headMoved ? " (new head: anchors on the board may be stale)" : ""}`)
    } catch (e) { console.log(`${id} ${what.join("; ")}: rebuild failed: ${(e as Error).message}`) }
  }
  await tick()
  if (argv.includes("--once")) process.exit(0)
  console.log(`WATCH ${id} every ${every / 1000}s, rebuilding ${basename(board)}`)
  setInterval(tick, every)
}
