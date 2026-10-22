/**
 * pr/Forge.ts: the small reads and writes a PR board makes on GitHub while it is open, as the user's account
 * through `gh`. Today only the per-file "Viewed" state, which GitHub keeps for the viewer alone: nobody else
 * sees it, and unticking undoes it. Arguments go to `gh` as an array, never through a shell.
 */

export type Viewed = Record<string, boolean>

async function gh(args: string[]): Promise<any> {
  const p = Bun.spawn(["gh", ...args], { stdout: "pipe", stderr: "pipe" })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(err.trim().split("\n")[0] || `gh exited ${code}`)
  return JSON.parse(out)
}
const ghSync = (args: string[]): any => {
  const r = Bun.spawnSync(["gh", ...args], { stdout: "pipe", stderr: "pipe" })
  if (r.exitCode !== 0) throw new Error(r.stderr.toString().trim().split("\n")[0])
  return JSON.parse(r.stdout.toString())
}

export const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const VIEWED = `query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ pullRequest(number:$n){ id files(first:100){ nodes{ path viewerViewedState } } } } }`
const args = (repo: string, n: number) => ["api", "graphql", "-f", `query=${VIEWED}`, "-f", `o=${repo.split("/")[0]}`, "-f", `r=${repo.split("/")[1]}`, "-F", `n=${n}`]

/** GitHub's viewed state of each changed file; DISMISSED (viewed, then changed) counts as not viewed. */
export function viewedOfRaw(raw: any): Viewed {
  const out: Viewed = {}
  for (const f of raw?.data?.repository?.pullRequest?.files?.nodes ?? []) out[f.path] = f.viewerViewedState === "VIEWED"
  return out
}
export const viewedOf = (repo: string, n: number): Viewed => viewedOfRaw(ghSync(args(repo, n)))

/** Tick or untick one file on GitHub, then read it back. */
export async function setViewed(repo: string, n: number, path: string, viewed: boolean): Promise<boolean> {
  if (!REPO.test(repo) || !Number.isInteger(n)) throw new Error("bad repo or number")
  const raw = await gh(args(repo, n)), id = raw?.data?.repository?.pullRequest?.id
  if (!id) throw new Error("no such pull request")
  const m = viewed ? "markFileAsViewed" : "unmarkFileAsViewed"
  await gh(["api", "graphql", "-f", `query=mutation($p:ID!,$f:String!){ ${m}(input:{pullRequestId:$p, path:$f}){ clientMutationId } }`, "-f", `p=${id}`, "-f", `f=${path}`])
  return viewedOfRaw(await gh(args(repo, n)))[path] === viewed
}
