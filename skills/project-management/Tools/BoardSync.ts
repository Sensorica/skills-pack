#!/usr/bin/env bun
/**
 * BoardSync.ts - deterministic git + GitHub plumbing for the ProjectManagement BoardSync workflow.
 *
 * Subcommands: baseline | branches | history | github | crosswalk | sweep | judge | commit
 * Every subcommand prints JSON to stdout. Errors go to stderr with a non-zero exit.
 *
 * Shell safety: execFile with argument arrays only, never string interpolation.
 *
 * This tool is READ-ONLY against GitHub. It has no mutation path at all: the only
 * git write it performs is its own anchor commit in `commit`; `judge` writes only
 * the local judged ledger. Proposing and applying
 * board changes belongs to the workflow, behind the approval stop.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const exec = promisify(execFile);

const MANIFEST_REL = ".local/board-sync.json";
const JUDGED_REL = ".local/board-sync-judged.json";
const ANCHOR_PREFIX = "chore(board-sync)";
const DEFAULT_LOG_LIMIT = 5000;

/** Integration-branch candidates, in preference order, when origin/HEAD is unset. */
const BASE_CANDIDATES = ["main", "master", "dev", "develop"];

/**
 * The verbs GitHub itself honours. A repo whose house convention really closes
 * issues with another verb extends this via `--closing-verbs` or a `closingVerbs`
 * key in the manifest, because a closing convention the tool cannot see becomes a
 * silent false negative. Check the convention before adding one: `Impl #N` is NOT\n * closing on a repo whose PR writes `Impl #78` and `Impl #127` for issues
 * it says stay open, so adding `impl` there manufactures false `landed` findings.
 */
const DEFAULT_CLOSING_VERBS = [
  "close", "closes", "closed",
  "fix", "fixes", "fixed",
  "resolve", "resolves", "resolved",
];

/** DocSync owns the doc inventory. This tool joins to it, never reimplements it. */
const DOCSYNC_REL = "../../CodeDocs/Tools/DocSync.ts";

const RS = "\x1e"; // record separator
const FS = "\x1f"; // field separator

interface Manifest {
  version: number;
  baseline: { sha: string | null; date: string | null };
  base?: string;
  baseSource?: string;
  closingVerbs?: string[];
}

interface BranchEntry {
  name: string;
  ref: string;
  remote: boolean;
  /** The remote a remote-tracking ref belongs to (`origin`, a fork, a stale remote); null when local. */
  remoteName: string | null;
  head: string;
  lastCommit: { sha: string; date: string; author: string };
  /** Against the integration base, which is what the board sweep reports. */
  ahead: number;
  behind: number;
  /** Landed into whatever it actually targets: its own PR base, else the base. */
  merged: boolean;
  /** This branch's open-PR base. Null when it has no open PR, or gh was absent. */
  parent: string | null;
  /** Commits not yet in `parent`. Null when there is no parent to measure against. */
  aheadParent: number | null;
  /** Its parent is itself an open PR head, so this branch sits inside a stack. */
  stacked: boolean;
  /** Open PRs targeting this branch. Non-zero means never squash, rebase or delete it. */
  openChildren: number;
  issueRef: number | null;
  issueRefSource: "leading" | "trailing" | "pr-body" | "none";
  worktreePath: string | null;
  hasOpenPr: boolean | null;
}

interface CommitEntry {
  sha: string;
  date: string;
  author: string;
  subject: string;
  issueRefs: number[];
  closesRefs: number[];
  merged: boolean;
  branches: string[];
}

/* ------------------------------------------------------------------ exec ---- */

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

async function gitOrNull(args: string[], cwd: string): Promise<string | null> {
  try {
    return await git(args, cwd);
  } catch {
    return null;
  }
}

async function gh(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await exec("gh", args, { cwd, maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    const err = e as { stderr?: string; message: string; code?: string };
    if (err.code === "ENOENT") die("gh CLI not found on PATH. Install it or run the git-only subcommands.");
    die(`gh failed: ${(err.stderr || err.message).trim()}`);
  }
}

async function ghJson<T>(args: string[], cwd: string): Promise<T> {
  const out = await gh(args, cwd);
  try {
    return JSON.parse(out) as T;
  } catch {
    die(`gh returned non-JSON for: gh ${args.join(" ")}`);
  }
}

async function repoRoot(start: string): Promise<string> {
  const out = await gitOrNull(["rev-parse", "--show-toplevel"], start);
  if (!out) die(`not a git repository: ${start}`);
  return out.trim();
}

/* ------------------------------------------------------------------ base ---- */

async function resolveBase(root: string, override?: string): Promise<{ base: string; source: string; warnings: string[] }> {
  const warnings: string[] = [];

  if (override) {
    const ok = await gitOrNull(["rev-parse", "--verify", "--quiet", override], root);
    if (!ok) die(`--base "${override}" does not resolve to a ref`);
    return { base: override, source: "flag", warnings };
  }

  const head = await gitOrNull(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], root);
  if (head) {
    const ref = head.trim().replace("refs/remotes/", "");
    const ok = await gitOrNull(["rev-parse", "--verify", "--quiet", ref], root);
    if (ok) return { base: ref, source: "origin/HEAD", warnings };
  }

  // The fallback is only worth a warning when it was a choice: with a single
  // candidate on disk (a repo whose only branch is main) there was nothing to pick.
  const present: string[] = [];
  for (const cand of BASE_CANDIDATES) {
    if (await gitOrNull(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${cand}`], root)) present.push(`origin/${cand}`);
    else if (await gitOrNull(["rev-parse", "--verify", "--quiet", `refs/heads/${cand}`], root)) present.push(cand);
  }
  if (present.length) {
    const ref = present[0];
    if (present.length > 1) {
      warnings.push(`origin/HEAD unset; fell back to "${ref}" among ${present.join(", ")}. Pass --base to override.`);
    }
    return { base: ref, source: "fallback", warnings };
  }

  die("could not resolve an integration base branch. Pass --base <ref>.");
}

/**
 * Refine the base from the PR graph: the integration branch is the GRAPH ROOT, a
 * base ref that is not itself the head of an open PR. Always reported so the
 * choice is never silent.
 *
 * This used to be a majority vote, which is correct on a flat repo only by
 * accident: with one base, it always wins. It is wrong the moment the repo has a
 * stacked PR, and it fails silently, which is the worst way for a base to be
 * wrong - every ahead/behind/merged verdict downstream is computed against it.
 *
 * Measured on h-REA/hrea 2026-08-17: four open PRs, bases {sprout x1, main-0.6 x2,
 * feat/vf-proposal-purpose x1}. The vote returned `main-0.6`, which is PR #406's
 * own head, so #406 was scored as merged-into-itself and the entire 0.6 upgrade
 * read as landed. The graph root returns `sprout`, which is correct.
 *
 * Multiple roots are legitimate (a repo taking PRs into both `main` and `dev`);
 * the most-targeted one wins and the caller is warned. Zero roots means every base
 * is also a head, which is a cycle GitHub cannot produce, so it means a partial
 * fetch or a base retargeted mid-flight: return null and let the caller fall back.
 */
function baseFromPrs(
  prs: { state: string; baseRefName: string; headRefName?: string }[],
): { base: string; roots: string[] } | null {
  const open = prs.filter((p) => p.state === "OPEN");
  if (!open.length) return null;

  const heads = new Set(open.map((p) => p.headRefName).filter(Boolean) as string[]);
  const targeted = new Map<string, number>();
  for (const pr of open) targeted.set(pr.baseRefName, (targeted.get(pr.baseRefName) ?? 0) + 1);

  const roots = [...targeted.keys()].filter((b) => !heads.has(b));
  roots.sort((a, b) => (targeted.get(b) ?? 0) - (targeted.get(a) ?? 0) || a.localeCompare(b));
  if (!roots.length) return null;
  return { base: roots[0], roots };
}

/**
 * Branch -> its own PR base, for every open PR. A branch absent from this map has
 * no open PR and is measured against the integration base, as before.
 */
function parentsFromPrs(
  prs: { state: string; baseRefName: string; headRefName?: string }[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const pr of prs) {
    if (pr.state !== "OPEN" || !pr.headRefName) continue;
    map.set(pr.headRefName, pr.baseRefName);
  }
  return map;
}

/**
 * Open-PR head and base refs, for subcommands not already pulling the full GitHub
 * dump. Non-fatal by design: the git-only subcommands must keep working with no
 * `gh`, no auth, and no network.
 *
 * `headRefName` is not optional garnish: without it the graph root cannot be
 * computed and base resolution silently degrades to the old majority vote.
 */
async function openPrBaseRefs(
  root: string,
  slug: string,
): Promise<{ state: string; baseRefName: string; headRefName: string }[] | null> {
  try {
    const { stdout } = await exec(
      "gh",
      ["pr", "list", "--repo", slug, "--state", "open", "--limit", "200", "--json", "state,baseRefName,headRefName"],
      { cwd: root, maxBuffer: 32 * 1024 * 1024 },
    );
    return JSON.parse(stdout) as { state: string; baseRefName: string; headRefName: string }[];
  } catch {
    return null;
  }
}

/**
 * The base EVERY subcommand must use.
 *
 * `origin/HEAD` lies on any repo where the default branch was set once and
 * development moved elsewhere, so the local answer is refined by open-PR
 * consensus. This function exists because `commit` used to skip that refinement
 * and persist `origin/main` into the manifest beside `dev`'s HEAD sha, handing
 * the next incremental run the exact branch the tool had just rejected. One
 * function, one answer, every subcommand.
 *
 * Pass `prs` when the caller already has the GitHub dump, to avoid a second call.
 * `--no-consensus` opts out; `--base` still wins over everything.
 */
async function resolveBaseSmart(
  root: string,
  args: Args,
  prs?: { state: string; baseRefName: string; headRefName?: string }[],
): Promise<{ base: string; baseSource: string; warnings: string[]; parents: Map<string, string> }> {
  const resolved = await resolveBase(root, args.value("base"));
  let base = resolved.base;
  let baseSource = resolved.source;
  const warnings = [...resolved.warnings];
  let parents = new Map<string, string>();

  if (args.value("base") || args.flag("no-consensus")) return { base, baseSource, warnings, parents };

  let list = prs ?? null;
  if (!list) {
    const slug = await repoSlugOrNull(root, args.value("slug"));
    list = slug ? await openPrBaseRefs(root, slug) : null;
  }
  if (!list) {
    warnings.push(
      `open-PR graph unavailable (no gh, no auth, or no remote): base is whatever ${resolved.source} claims. Pass --base to be certain.`,
    );
    return { base, baseSource, warnings, parents };
  }

  parents = parentsFromPrs(list);

  // An open PR that targets a branch whose own PR already merged (a squash-merge
  // leftover) is not a second integration base; it needs a retarget.
  // Finished means the branch has not moved since that PR merged: its head on
  // origin is still the merged PR's head. hREA's `sprout` merged once as #185 and
  // has moved ever since; it is the integration base, not a leftover.
  const mergedHeads = new Map<string, number>();
  for (const p of list as { state: string; headRefName?: string; headRefOid?: string; number?: number }[]) {
    if (p.state !== "MERGED" || !p.headRefName || !p.headRefOid || BASE_CANDIDATES.includes(p.headRefName)) continue;
    const tip = (await gitOrNull(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${p.headRefName}`], root))?.trim();
    if (tip && tip === p.headRefOid) mergedHeads.set(p.headRefName, p.number ?? 0);
  }
  const retarget = [...new Set(list.filter((p) => p.state === "OPEN" && mergedHeads.has(p.baseRefName)).map((p) => p.baseRefName))];
  for (const b of retarget) {
    const prs = (list as { state: string; baseRefName: string; number?: number }[])
      .filter((p) => p.state === "OPEN" && p.baseRefName === b)
      .map((p) => `#${p.number ?? "?"}`);
    warnings.push(`open PR ${prs.join(", ")} targets "${b}", which already merged as #${mergedHeads.get(b)}: retarget it.`);
  }
  const graphList = retarget.length ? list.filter((p) => !(p.state === "OPEN" && retarget.includes(p.baseRefName))) : list;

  const root_ = baseFromPrs(graphList);
  if (!root_) {
    if (list.some((p) => p.state === "OPEN")) {
      warnings.push(
        "every open PR base is also an open PR head, which is a cycle: a base was likely retargeted mid-flight. " +
          `Base left at whatever ${resolved.source} claims; pass --base to be certain.`,
      );
    }
    return { base, baseSource, warnings, parents };
  }

  if (root_.roots.length > 1) {
    warnings.push(
      `${root_.roots.length} integration bases in this repo (${root_.roots.join(", ")}); ` +
        `"${root_.base}" is the most-targeted. Pass --base to pick another.`,
    );
  }

  const ref = (await gitOrNull(["rev-parse", "--verify", "--quiet", `origin/${root_.base}`], root))
    ? `origin/${root_.base}`
    : root_.base;
  if (ref !== base) warnings.push(`base refined from "${base}" to "${ref}" by the open-PR graph root.`);
  base = ref;
  baseSource = "pr-graph-root";
  // The graph settled the base, so the local fallback note no longer describes it.
  const settled = warnings.filter((w) => !w.startsWith("origin/HEAD unset"));
  return { base, baseSource, warnings: settled, parents };
}

/**
 * The closing verbs in force, and where they came from. `--closing-verbs` beats
 * the manifest, which beats the GitHub default set.
 */
async function resolveClosingVerbs(root: string, args: Args): Promise<{ verbs: string[]; source: string }> {
  const flag = args.value("closing-verbs");
  if (flag) {
    const verbs = flag.split(",").map((v) => v.trim()).filter(Boolean);
    if (!verbs.length) die("--closing-verbs was empty. Pass a comma-separated list, or omit the flag.");
    return { verbs, source: "flag" };
  }
  const manifest = await readManifest(root);
  if (manifest?.closingVerbs?.length) return { verbs: manifest.closingVerbs, source: "manifest" };
  return { verbs: DEFAULT_CLOSING_VERBS, source: "default" };
}

/* ----------------------------------------------------------- remote state ---- */

/**
 * Remote-tracking refs go stale the moment someone merges upstream, and a stale
 * `origin/<base>` makes freshly-merged branches look like orphans. This is the
 * highest-value false positive the tool can produce, so it is always checked and
 * never silently tolerated.
 */
interface Freshness {
  stale: boolean;
  baseLocal: string | null;
  baseOrigin: string | null;
  baseDrifted: boolean;
  /** Refs on disk that no longer exist upstream: usually branches deleted after merge. */
  deletedUpstream: string[];
  /** Refs whose upstream head moved since the last fetch. */
  movedUpstream: string[];
}

async function remoteFreshness(root: string, base: string): Promise<Freshness> {
  const bare = base.replace(/^origin\//, "");

  const ls = await gitOrNull(["ls-remote", "--heads", "origin"], root);
  const upstream = new Map<string, string>();
  for (const line of (ls ?? "").split("\n")) {
    const [sha, ref] = line.split(/\s+/);
    if (sha && ref?.startsWith("refs/heads/")) upstream.set(ref.slice("refs/heads/".length), sha);
  }

  // Full refnames, never %(refname:short): a LOCAL branch literally named
  // `origin/main` makes git shorten refs/remotes/origin/main to `remotes/origin/main`,
  // which read as one ref deleted upstream and one new, and set stale on a fresh repo.
  const localRaw =
    (await gitOrNull(["for-each-ref", "--format=%(refname)%09%(objectname)", "refs/remotes/origin"], root)) ?? "";
  const local = new Map<string, string>();
  for (const line of localRaw.split("\n")) {
    const [full, sha] = line.split("\t");
    if (!full || !sha || !full.startsWith("refs/remotes/origin/")) continue;
    const name = full.slice("refs/remotes/origin/".length);
    // Skip the symref origin/HEAD: it is not a branch.
    if (name === "HEAD") continue;
    local.set(name, sha);
  }

  const deletedUpstream: string[] = [];
  const movedUpstream: string[] = [];
  for (const [name, sha] of local) {
    if (!upstream.has(name)) deletedUpstream.push(name);
    else if (upstream.get(name) !== sha) movedUpstream.push(name);
  }
  for (const name of upstream.keys()) if (!local.has(name)) movedUpstream.push(`${name} (new)`);

  const baseLocal = local.get(bare) ?? null;
  const baseOrigin = upstream.get(bare) ?? null;
  const baseDrifted = Boolean(baseLocal && baseOrigin && baseLocal !== baseOrigin);

  return {
    stale: baseDrifted || deletedUpstream.length > 0 || movedUpstream.length > 0,
    baseLocal,
    baseOrigin,
    baseDrifted,
    deletedUpstream: deletedUpstream.sort(),
    movedUpstream: movedUpstream.sort(),
  };
}

async function maybeFetch(root: string, args: Args, warnings: string[]): Promise<void> {
  if (!args.flag("fetch")) return;
  const out = await gitOrNull(["fetch", "--prune", "origin"], root);
  if (out === null) warnings.push("git fetch failed; results are based on the refs already on disk.");
}

/* ------------------------------------------------------------- issue refs ---- */

/**
 * Extract an issue number from a branch name.
 *
 * Precedence: leading digits after an optional type prefix, then trailing digits.
 * Both require a hyphen boundary, so `chore/holochain-0.7` resolves to null rather
 * than issue 0, and issue 0 is never a valid result.
 */
export function issueFromBranch(name: string): { issue: number | null; source: "leading" | "trailing" | "none" } {
  const bare = name.replace(/^origin\//, "");
  const slash = bare.indexOf("/");
  const tail = slash >= 0 ? bare.slice(slash + 1) : bare;

  const leading = tail.match(/^(\d+)-/);
  if (leading) {
    const n = Number(leading[1]);
    if (n > 0) return { issue: n, source: "leading" };
  }

  const trailing = tail.match(/-(\d+)$/);
  if (trailing) {
    const n = Number(trailing[1]);
    if (n > 0) return { issue: n, source: "trailing" };
  }

  return { issue: null, source: "none" };
}

/**
 * All `#N` mentions of THIS repo's issues in a blob of text. A reference glued to
 * a preceding token (`h-REA/graphql-developer-docs#9`, `file.md#12`) belongs to
 * something else and is skipped, which hREA PR #419 needed: its cross-repo `#9`
 * made local issue 9 read as work in flight. `owner/repo#N` counts when it names
 * this repo's own slug (case-insensitive).
 */
export function refsInText(text: string, slug?: string): number[] {
  const out = new Set<number>();
  const own = slug?.toLowerCase();
  for (const m of text.matchAll(/(\S*?)#(\d+)\b/g)) {
    const prefix = m[1];
    if (prefix && !/[([{"'`*_~>:,;]$/.test(prefix)) {
      if (!own || prefix.replace(/^[([{"'`*_~>]+/, "").toLowerCase() !== own) continue;
    }
    const n = Number(m[2]);
    if (n > 0) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Closing keywords only. Defaults to the set GitHub honours; a repo whose house
 * convention differs passes its own via `--closing-verbs` or the manifest.
 *
 * The verbs are regex-escaped, so a caller-supplied verb cannot inject a pattern.
 */
export function closesInText(text: string, verbs: string[] = DEFAULT_CLOSING_VERBS): number[] {
  const alternation = verbs
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!alternation) return [];

  const out = new Set<number>();
  for (const m of text.matchAll(new RegExp(`\\b(?:${alternation})\\s*:?\\s*#(\\d+)\\b`, "gi"))) {
    const n = Number(m[1]);
    if (n > 0) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/* -------------------------------------------------------------- manifest ---- */

async function readManifest(root: string): Promise<Manifest | null> {
  const path = join(root, MANIFEST_REL);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as Manifest;
  } catch {
    return null;
  }
}

async function writeManifest(root: string, manifest: Manifest): Promise<void> {
  const path = join(root, MANIFEST_REL);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

/* ------------------------------------------------------------- repo slug ---- */

export function slugFromRemote(url: string): string | null {
  const m = url.trim().match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

async function repoSlug(root: string, override?: string): Promise<string> {
  if (override) return override;
  const url = await gitOrNull(["remote", "get-url", "origin"], root);
  if (!url) die("no origin remote. Pass --slug owner/name.");
  const slug = slugFromRemote(url);
  if (!slug) die(`could not parse owner/name from origin url: ${url.trim()}`);
  return slug;
}

/** Same, but returns null instead of dying: used on the optional consensus path. */
async function repoSlugOrNull(root: string, override?: string): Promise<string | null> {
  if (override) return override;
  const url = await gitOrNull(["remote", "get-url", "origin"], root);
  return url ? slugFromRemote(url) : null;
}

/* ------------------------------------------------------------- worktrees ---- */

async function worktreeMap(root: string): Promise<Map<string, string>> {
  const out = (await gitOrNull(["worktree", "list", "--porcelain"], root)) ?? "";
  const map = new Map<string, string>();
  let path: string | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice(9).trim();
    else if (line.startsWith("branch ") && path) {
      map.set(line.slice(7).trim().replace("refs/heads/", ""), path);
    }
  }
  return map;
}

/* ------------------------------------------------------------- baseline ----- */

/**
 * The newest `chore(board-sync)` commit on the base, else the manifest baseline.
 * Shared by `baseline` and `sweep` so "since the anchor" means one thing.
 */
async function findAnchor(
  root: string,
  base: string,
): Promise<{ sha: string | null; date: string | null; source: "commit" | "manifest" | "none" }> {
  const anchorLine = await gitOrNull(
    ["log", "-1", `--grep=^${escapeGrep(ANCHOR_PREFIX)}`, "--format=%H%x1f%cI", base],
    root,
  );

  if (anchorLine && anchorLine.trim()) {
    const [h, d] = anchorLine.trim().split(FS);
    return { sha: h, date: d, source: "commit" };
  }
  const manifest = await readManifest(root);
  if (manifest?.baseline?.sha) {
    return { sha: manifest.baseline.sha, date: manifest.baseline.date, source: "manifest" };
  }
  return { sha: null, date: null, source: "none" };
}

async function cmdBaseline(root: string, args: Args): Promise<void> {
  const { base, baseSource, warnings } = await resolveBaseSmart(root, args);
  const { sha, date, source } = await findAnchor(root, base);

  const branch = (await gitOrNull(["rev-parse", "--abbrev-ref", "HEAD"], root))?.trim() ?? null;
  const commits = Number(((await gitOrNull(["rev-list", "--count", base], root)) ?? "0").trim());

  emit({
    sha,
    date,
    source,
    mode: sha ? "incremental" : "full",
    manifest: MANIFEST_REL,
    branch,
    base,
    baseSource,
    commits,
    warnings,
  });
}

function escapeGrep(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* -------------------------------------------------------------- branches ---- */

/**
 * `parents` maps a branch to its own open-PR base. It is empty on a flat repo and
 * on any run without `gh`, in which case every branch is measured against the
 * integration base exactly as before.
 *
 * Why it matters: in a stack, an intermediate slice is ahead of the integration
 * base by every slice beneath it, so `ahead === 0` never fires and the slice can
 * never read as merged no matter how completely it has landed into its own
 * parent. Measuring against the parent asks the question the branch is actually
 * answering. `ahead`/`behind` keep their old meaning (against the integration
 * base) because that is what the board sweep reports; `aheadParent` carries the
 * stack-relative number beside it.
 */
async function collectBranches(
  root: string,
  base: string,
  parents: Map<string, string> = new Map(),
): Promise<BranchEntry[]> {
  // A branch is stacked when its PR base is some other branch that also has an
  // open PR. Children are what make it unsafe to squash, rebase or delete.
  const childCount = new Map<string, number>();
  for (const [, parent] of parents) childCount.set(parent, (childCount.get(parent) ?? 0) + 1);
  const raw =
    (await gitOrNull(
      [
        "for-each-ref",
        `--format=%(refname)${FS}%(refname:short)${FS}%(objectname)${FS}%(committerdate:iso-strict)${FS}%(authorname)`,
        "refs/heads",
        "refs/remotes",
      ],
      root,
    )) ?? "";

  const wt = await worktreeMap(root);
  const entries: BranchEntry[] = [];

  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const [ref, , sha, date, author] = line.split(FS);
    if (!ref) continue;
    // Names come from the full refname, never %(refname:short): a local branch
    // literally named `origin/main` makes git shorten the remote-tracking ref to
    // `remotes/origin/main`, and the bare short name then resolves to the local one.
    const remote = ref.startsWith("refs/remotes/");
    const short = remote ? ref.slice("refs/remotes/".length) : ref.slice("refs/heads/".length);
    // origin/HEAD is a symref, and the bare remote name is not a branch.
    if (short.endsWith("/HEAD")) continue;
    if (remote && !short.includes("/")) continue;
    if (short === base) continue;
    const remoteName = remote ? short.slice(0, short.indexOf("/")) : null;

    const ahead = Number(((await gitOrNull(["rev-list", "--count", `${base}..${ref}`], root)) ?? "0").trim());
    const behind = Number(((await gitOrNull(["rev-list", "--count", `${ref}..${base}`], root)) ?? "0").trim());
    const { issue, source } = issueFromBranch(short);

    const bare = short.replace(/^origin\//, "");
    const parent = parents.get(bare) ?? null;
    const stacked = parent !== null && parents.has(parent);
    const openChildren = childCount.get(bare) ?? 0;

    // Measure against the branch's own parent when it has one, else the base.
    let aheadParent: number | null = null;
    if (parent) {
      const parentRef = (await gitOrNull(["rev-parse", "--verify", "--quiet", `origin/${parent}`], root))
        ? `origin/${parent}`
        : parent;
      const n = await gitOrNull(["rev-list", "--count", `${parentRef}..${ref}`], root);
      aheadParent = n === null ? null : Number(n.trim());
    }

    entries.push({
      name: short,
      ref,
      remote,
      remoteName,
      head: sha,
      lastCommit: { sha, date, author },
      ahead,
      behind,
      merged: aheadParent !== null ? aheadParent === 0 : ahead === 0,
      parent,
      aheadParent,
      stacked,
      openChildren,
      issueRef: issue,
      issueRefSource: source,
      worktreePath: wt.get(bare) ?? null,
      hasOpenPr: null,
    });
  }

  entries.sort((a, b) => b.ahead - a.ahead || a.name.localeCompare(b.name));
  return entries;
}

async function cmdBranches(root: string, args: Args): Promise<void> {
  const { base, baseSource, warnings, parents } = await resolveBaseSmart(root, args);
  await maybeFetch(root, args, warnings);
  const branches = await collectBranches(root, base, parents);

  const current = (await gitOrNull(["rev-parse", "--abbrev-ref", "HEAD"], root))?.trim() ?? null;
  if (current && current !== base.replace(/^origin\//, "")) {
    warnings.push(
      `checked-out branch "${current}" is not the base "${base}". Ahead/behind counts are measured against the base, not your checkout.`,
    );
  }

  const unmerged = branches.filter((b) => b.ahead > 0);

  // A branch checked out locally AND present on the remote is one branch, not two.
  // Counting both double-reports the unmerged work, so the summary dedupes by bare name.
  const uniq = new Map<string, BranchEntry>();
  for (const b of unmerged) {
    const bare = b.name.replace(/^origin\//, "");
    const prev = uniq.get(bare);
    if (!prev || (b.remote && !prev.remote)) uniq.set(bare, b);
  }

  emit({
    base,
    baseSource,
    total: branches.length,
    unmerged: uniq.size,
    unmergedRefs: unmerged.length,
    unmergedCommits: [...uniq.values()].reduce((n, b) => n + b.ahead, 0),
    branches,
    warnings,
  });
}

/* --------------------------------------------------------------- history ---- */

async function collectHistory(
  root: string,
  base: string,
  since: string | null,
  limit: number,
  verbs: string[] = DEFAULT_CLOSING_VERBS,
): Promise<{ commits: CommitEntry[]; sampled: boolean }> {
  const fmt = `%H${FS}%cI${FS}%an${FS}%s${FS}%b${RS}`;
  const args = ["log", "--all", `--format=${fmt}`, `--max-count=${limit}`];
  if (since) args.push(`${since}..HEAD`, "--all");

  const raw = (await gitOrNull(args, root)) ?? "";

  // Reachable-from-base set: one call, then membership is free.
  const mergedRaw = (await gitOrNull(["rev-list", `--max-count=${limit}`, base], root)) ?? "";
  const mergedSet = new Set(mergedRaw.split("\n").filter(Boolean));

  // sha -> branches that contain it exclusively of base: one call per branch.
  // No `parents` here on purpose: this only reads `.name` and `.ahead`, both of
  // which are base-relative by definition. Threading the PR graph in would buy a
  // per-branch git call and change nothing this loop looks at.
  const branchOf = new Map<string, string[]>();
  const branches = await collectBranches(root, base);
  for (const b of branches) {
    if (b.ahead === 0) continue;
    const list = (await gitOrNull(["rev-list", `${base}..${b.ref}`], root)) ?? "";
    for (const sha of list.split("\n").filter(Boolean)) {
      const arr = branchOf.get(sha) ?? [];
      arr.push(b.name);
      branchOf.set(sha, arr);
    }
  }

  const commits: CommitEntry[] = [];
  for (const record of raw.split(RS)) {
    const trimmed = record.replace(/^\n/, "");
    if (!trimmed.trim()) continue;
    const [sha, date, author, subject, body = ""] = trimmed.split(FS);
    if (!sha) continue;
    const text = `${subject}\n${body}`;
    commits.push({
      sha,
      date,
      author,
      subject,
      issueRefs: refsInText(text),
      closesRefs: closesInText(text, verbs),
      merged: mergedSet.has(sha),
      branches: branchOf.get(sha) ?? [],
    });
  }

  return { commits, sampled: commits.length >= limit };
}

async function cmdHistory(root: string, args: Args): Promise<void> {
  const { base, baseSource, warnings } = await resolveBaseSmart(root, args);
  const limit = Number(args.value("limit") ?? DEFAULT_LOG_LIMIT);
  const { verbs, source: verbsSource } = await resolveClosingVerbs(root, args);
  await maybeFetch(root, args, warnings);

  let since = args.value("since") ?? null;
  if (!since) {
    const manifest = await readManifest(root);
    since = manifest?.baseline?.sha ?? null;
  }

  const { commits, sampled } = await collectHistory(root, base, since, limit, verbs);
  if (sampled) warnings.push(`history window hit the ${limit}-commit cap; results may be truncated.`);

  const merged = commits.filter((c) => c.merged);
  const unmerged = commits.filter((c) => !c.merged);

  emit({
    base,
    baseSource,
    since,
    mode: since ? "incremental" : "full",
    closingVerbs: { verbs, source: verbsSource },
    total: commits.length,
    mergedCount: merged.length,
    unmergedCount: unmerged.length,
    historyWindow: { limit, sampled },
    commits,
    warnings,
  });
}

/* ---------------------------------------------------------------- github ---- */

interface GhIssue {
  number: number;
  title: string;
  state: string;
  labels: { name: string }[];
  milestone: { title: string } | null;
  assignees: { login: string }[];
  createdAt: string;
  updatedAt: string;
}

interface GhPr {
  number: number;
  title: string;
  state: string;
  headRefName: string;
  /** The head commit the PR last pointed at; for a squash merge, what the branch held when it landed. */
  headRefOid?: string;
  baseRefName: string;
  isDraft: boolean;
  mergedAt: string | null;
  createdAt: string;
  updatedAt: string;
  body: string;
}

/** A PR after issue-reference extraction from its body. `closesRefs` are the
 *  closing keywords ("closes #12"); `issueRefs` are bare mentions. */
type EnrichedPr = GhPr & { issueRefs: number[]; closesRefs: number[] };

interface BoardItem {
  id: string;
  title: string;
  status: string | null;
  priority: string | null;
  labels: string[];
  issueNumber: number | null;
  type: string | null;
  repository: string | null;
}

interface BoardData {
  ambiguous: boolean;
  /** Candidate boards: those linked to the repo, or the owner's when the link query failed. */
  found: number;
  source: "repo" | "owner";
  candidates: { number: number; title: string }[];
  /** `--board none`: the repo declares it has no board. */
  none: boolean;
  /** Every board the owner has, kept for the `github` dump. */
  projects: unknown[];
  warnings: string[];
  /** Populated only when a board was selected via --board. */
  selected: number | null;
  items: BoardItem[] | null;
}

interface GhData {
  slug: string;
  issues: (GhIssue & { ageDays: number; issueRefs?: never })[];
  prs: EnrichedPr[];
  milestones: unknown[];
  boards: BoardData;
}

function ageDays(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

/**
 * Board items for one selected project. `content.body` is discarded: it is the
 * full issue body per item and would dwarf everything else in the output.
 */
async function collectBoardItems(root: string, owner: string, board: string): Promise<BoardItem[]> {
  interface RawItem {
    id: string;
    title: string;
    status?: string;
    priority?: string;
    labels?: string[];
    repository?: string;
    content?: { number?: number; type?: string; repository?: string };
  }
  const res = await ghJson<{ items: RawItem[] }>(
    ["project", "item-list", board, "--owner", owner, "--format", "json", "--limit", "1000"],
    root,
  );
  return (res.items ?? []).map((it) => ({
    id: it.id,
    title: it.title,
    status: it.status ?? null,
    priority: it.priority ?? null,
    labels: it.labels ?? [],
    issueNumber: it.content?.number ?? null,
    type: it.content?.type ?? null,
    repository: it.content?.repository ?? it.repository ?? null,
  }));
}

/** Boards linked to the repo itself (GraphQL `repository.projectsV2`). Null when the query fails. */
async function repoLinkedBoards(root: string, slug: string): Promise<{ number: number; title: string }[] | null> {
  const [owner, name] = slug.split("/");
  try {
    const { stdout } = await exec(
      "gh",
      [
        "api", "graphql",
        "-f", "query=query($o:String!,$n:String!){repository(owner:$o,name:$n){projectsV2(first:50){nodes{number title}}}}",
        "-f", `o=${owner}`,
        "-f", `n=${name}`,
      ],
      { cwd: root, maxBuffer: 16 * 1024 * 1024 },
    );
    const nodes = JSON.parse(stdout)?.data?.repository?.projectsV2?.nodes;
    return Array.isArray(nodes) ? nodes.map((n: { number: number; title: string }) => ({ number: n.number, title: n.title })) : null;
  } catch {
    return null;
  }
}

async function collectGithub(
  root: string,
  slug: string,
  verbs: string[] = DEFAULT_CLOSING_VERBS,
  board?: string,
): Promise<GhData> {
  const [owner] = slug.split("/");

  const issues = await ghJson<GhIssue[]>(
    [
      "issue", "list", "--repo", slug, "--state", "all", "--limit", "1000",
      "--json", "number,title,state,labels,milestone,assignees,createdAt,updatedAt",
    ],
    root,
  );

  const prs = await ghJson<GhPr[]>(
    [
      "pr", "list", "--repo", slug, "--state", "all", "--limit", "500",
      "--json", "number,title,state,headRefName,headRefOid,baseRefName,isDraft,mergedAt,createdAt,updatedAt,body",
    ],
    root,
  );

  const milestones = await ghJson<unknown[]>(
    ["api", `repos/${slug}/milestones?state=all&per_page=100`],
    root,
  );

  let projects: unknown[] = [];
  try {
    const res = await ghJson<{ projects: unknown[] }>(
      ["project", "list", "--owner", owner, "--format", "json"],
      root,
    );
    projects = res.projects ?? [];
  } catch {
    projects = [];
  }

  // Candidates are the boards LINKED TO THIS REPO, not every board the owner has.
  // Counting the owner's boards made a personal repo with no board read as
  // "ambiguous, ask which board" (two unrelated user boards), and auto-selected an
  // owner's single unrelated board, flagging every open issue as not on it.
  // The owner listing is the fallback only when the link query itself fails.
  const linked = await repoLinkedBoards(root, slug);
  const candidates: { number: number; title: string }[] =
    linked ??
    (projects as { number?: number; title?: string }[])
      .filter((p) => p?.number != null)
      .map((p) => ({ number: p.number as number, title: p.title ?? "" }));
  const source: "repo" | "owner" = linked ? "repo" : "owner";
  const warnings: string[] = [];
  if (!linked) warnings.push("could not read the boards linked to this repo; candidates are every board the owner has.");

  // With one linked board and no explicit choice, reading it is unambiguous. With
  // several, the caller must name one: the tool never picks. `--board none`
  // declares that the repo has no board, so the board rules stay off without a question.
  const none = board === "none";
  let selected: number | null = null;
  let items: BoardItem[] | null = null;
  if (board && !none) {
    selected = Number(board);
    items = await collectBoardItems(root, owner, board);
    if (linked && !linked.some((b) => b.number === selected)) {
      warnings.push(`board ${selected} is not linked to ${slug}; its absence of an issue says nothing about the issue.`);
    }
  } else if (!none && candidates.length === 1) {
    selected = candidates[0].number;
    items = await collectBoardItems(root, owner, String(selected));
  }
  // A board can span several repos: only this repo's items join to its issue numbers.
  if (items) {
    const own = slug.toLowerCase();
    items = items.filter((it) => !it.repository || it.repository.toLowerCase().replace(/^https:\/\/github\.com\//, "") === own);
    // A board that holds none of this repo's OPEN issues is not its working board:
    // hREA's linked "MMR" board is a finished milestone board (every item Done, every
    // issue closed), and reading it flagged all 116 open issues as missing from it.
    // Auto-selection drops it; an explicit --board keeps it, with the warning.
    const openNumbers = new Set(issues.filter((i) => i.state === "OPEN").map((i) => i.number));
    if (openNumbers.size && !items.some((it) => it.issueNumber !== null && openNumbers.has(it.issueNumber))) {
      const note = `board ${selected} holds no open issue from ${slug}, so "not on the board" would flag every open issue.`;
      if (board) warnings.push(note);
      else {
        warnings.push(`${note} Board rules are off; pass --board ${selected} to read it anyway.`);
        selected = null;
        items = null;
      }
    }
  }

  return {
    slug,
    issues: issues.map((i) => ({ ...i, ageDays: ageDays(i.createdAt) })),
    prs: prs.map((p) => ({
      ...p,
      issueRefs: refsInText(p.body ?? "", slug),
      closesRefs: closesInText(p.body ?? "", verbs),
    })),
    milestones,
    boards: {
      ambiguous: !none && candidates.length > 1 && selected === null,
      found: candidates.length,
      source,
      candidates,
      none,
      projects,
      selected,
      items,
      warnings,
    },
  };
}

async function cmdGithub(root: string, args: Args): Promise<void> {
  const slug = await repoSlug(root, args.value("slug"));
  const { verbs, source: verbsSource } = await resolveClosingVerbs(root, args);
  const data = await collectGithub(root, slug, verbs, args.value("board"));

  const openIssues = data.issues.filter((i) => i.state === "OPEN");
  emit({
    ...data,
    closingVerbs: { verbs, source: verbsSource },
    counts: {
      issuesOpen: openIssues.length,
      issuesClosed: data.issues.length - openIssues.length,
      prsOpen: data.prs.filter((p) => p.state === "OPEN").length,
      prsMerged: data.prs.filter((p) => p.mergedAt).length,
      milestones: data.milestones.length,
      issuesNoMilestone: openIssues.filter((i) => !i.milestone).length,
      issuesNoAssignee: openIssues.filter((i) => i.assignees.length === 0).length,
      boardItems: data.boards.items?.length ?? 0,
    },
  });
}

/* ----------------------------------------------------------------- docs ----- */

interface DocEntry {
  path: string;
  lastCommit: { sha: string; date: string; author: string } | null;
  issueRefs: number[];
}

/**
 * The doc-to-issue join.
 *
 * The inventory comes from `DocSync.ts scan`, which already owns doc discovery and
 * per-doc git recency: reimplementing it here is how the two skills drift apart.
 * What this adds is the part DocSync does not do, extracting `#N` references from
 * the doc text so a doc can be tied to the issue it documents.
 *
 * `#N` only. Matching issue titles against doc headings was considered and cut:
 * it is fuzzy, and fuzzy matching is precisely the false-positive class this tool
 * exists to avoid. A doc that never cites an issue number simply does not join,
 * and the output says how many did not.
 */
async function collectDocs(root: string, subpath?: string): Promise<{ docs: DocEntry[]; scanned: number; warning: string | null }> {
  const script = join(import.meta.dir, DOCSYNC_REL);
  if (!existsSync(script)) {
    return { docs: [], scanned: 0, warning: `DocSync.ts not found at ${script}; --docs produced no join.` };
  }

  interface ScanDoc {
    path: string;
    lastCommit: { sha: string; date: string; author: string } | null;
  }
  let scan: { docs: ScanDoc[]; warnings?: string[] };
  try {
    const { stdout } = await exec("bun", [script, "scan", "--repo", root, ...(subpath ? ["--path", subpath] : [])], {
      cwd: root,
      maxBuffer: 256 * 1024 * 1024,
    });
    scan = JSON.parse(stdout) as { docs: ScanDoc[]; warnings?: string[] };
  } catch (e) {
    return { docs: [], scanned: 0, warning: `DocSync scan failed: ${(e as Error).message.split("\n")[0]}` };
  }

  const docs: DocEntry[] = [];
  for (const d of scan.docs ?? []) {
    let text: string;
    try {
      text = await readFile(join(root, d.path), "utf8");
    } catch {
      continue;
    }
    const refs = refsInText(text);
    if (refs.length) docs.push({ path: d.path, lastCommit: d.lastCommit ?? null, issueRefs: refs });
  }

  // DocSync's own warnings (the >500-docs one above all) are carried, not swallowed.
  const own = (scan.warnings ?? []).map((w) => `DocSync: ${w}`).join(" ");
  return { docs, scanned: (scan.docs ?? []).length, warning: own || null };
}

/* ------------------------------------------------------------- crosswalk ---- */

/**
 * Mechanical labels from the join. Never recommendations.
 *
 * The landed-* split is load-bearing. A merged PR that used a closing keyword for an
 * issue is strong evidence the issue should be closed; a merged PR that merely says
 * "#45" in prose is not evidence of anything. Collapsing the two manufactures false
 * positives, which is the one thing that makes a sync report worthless.
 */
type Signal =
  | "work-in-flight"
  | "inflight-mentioned"
  | "landed-closing"
  | "landed-mentioned"
  | "no-activity"
  | "untracked-work"
  | "orphan-branch"
  | "pr-closed-unmerged";

async function cmdCrosswalk(root: string, args: Args): Promise<void> {
  emit((await collectCrosswalk(root, args)).payload);
}

/**
 * The crosswalk join, returned rather than printed so `sweep` can reduce it to a
 * verdict without a second GitHub dump. `prs` is the enriched PR list the join used.
 */
async function collectCrosswalk(root: string, args: Args) {
  const slug = await repoSlug(root, args.value("slug"));
  const { verbs, source: verbsSource } = await resolveClosingVerbs(root, args);
  const gh = await collectGithub(root, slug, verbs, args.value("board"));

  // One base answer for every subcommand, refined by PR consensus. The PRs are
  // already in hand, so this costs nothing extra here.
  const { base, baseSource, warnings, parents } = await resolveBaseSmart(root, args, gh.prs);

  let since = args.value("since") ?? null;
  if (!since) since = (await readManifest(root))?.baseline?.sha ?? null;

  await maybeFetch(root, args, warnings);
  const fresh = await remoteFreshness(root, base);
  if (fresh.baseDrifted) {
    warnings.push(
      `STALE: local ${base} is ${fresh.baseLocal?.slice(0, 7)} but origin has ${fresh.baseOrigin?.slice(0, 7)}. Re-run with --fetch.`,
    );
  }
  if (fresh.deletedUpstream.length) {
    warnings.push(
      `STALE: ${fresh.deletedUpstream.length} remote-tracking ref(s) no longer exist upstream (${fresh.deletedUpstream.join(", ")}). ` +
        `Branches deleted after merge are reported as orphans until you prune. Re-run with --fetch.`,
    );
  }
  if (fresh.movedUpstream.length) {
    warnings.push(`STALE: ${fresh.movedUpstream.length} branch head(s) moved upstream since your last fetch. Re-run with --fetch.`);
  }
  warnings.push(...gh.boards.warnings);

  // The forge can lag the local base (factorio-advisor: master 16 commits ahead of
  // origin on a public repo). The sweep measures against origin, so say so.
  if (base.startsWith("origin/")) {
    const bareBase = base.slice("origin/".length);
    if (await gitOrNull(["rev-parse", "--verify", "--quiet", `refs/heads/${base}`], root)) {
      warnings.push(`a local branch named "${base}" shadows the remote-tracking ref; git resolves "${base}" to the local branch. Rename it.`);
    }
    if (await gitOrNull(["rev-parse", "--verify", "--quiet", `refs/heads/${bareBase}`], root)) {
      const n = Number(((await gitOrNull(["rev-list", "--count", `refs/remotes/${base}..refs/heads/${bareBase}`], root)) ?? "0").trim());
      if (n > 0) warnings.push(`local ${bareBase} is ${n} commit(s) ahead of ${base}: unpushed work the forge cannot see.`);
    }
  }

  const branches = await collectBranches(root, base, parents);
  const { commits } = await collectHistory(root, base, since, Number(args.value("limit") ?? DEFAULT_LOG_LIMIT), verbs);

  const openPrByHead = new Map<string, EnrichedPr[]>();
  // A PR closed WITHOUT being merged leaves its branch stranded. That is a different
  // and sharper signal than a branch that never had a PR, so it is tracked separately.
  const deadPrByHead = new Map<string, EnrichedPr[]>();
  // A MERGED PR by head name is how a squash-merged branch is recognised: its
  // commits never reach the base, so it reads as ahead forever, and without this check
  // most orphan findings on a squash-merging repository are false.
  const mergedPrByHead = new Map<string, EnrichedPr[]>();
  for (const pr of gh.prs) {
    if (pr.state === "OPEN") {
      openPrByHead.set(pr.headRefName, [...(openPrByHead.get(pr.headRefName) ?? []), pr]);
    } else if (pr.mergedAt) {
      mergedPrByHead.set(pr.headRefName, [...(mergedPrByHead.get(pr.headRefName) ?? []), pr]);
    } else {
      deadPrByHead.set(pr.headRefName, [...(deadPrByHead.get(pr.headRefName) ?? []), pr]);
    }
  }

  // Branch-level: fill hasOpenPr, and backfill issueRef from the PR body when the
  // branch name carries none. This is the precedence one real repo's data forced:
  // its linkage lives in PR bodies, not in commit messages.
  for (const b of branches) {
    const bare = b.name.replace(/^origin\//, "");
    const prs = openPrByHead.get(bare) ?? [];
    b.hasOpenPr = prs.length > 0;
    // A closed PR's body still names the issue the branch was for, which is exactly
    // what you need to triage a stranded branch.
    const source = prs.length ? prs : (deadPrByHead.get(bare) ?? []);
    if (b.issueRef === null && source.length) {
      const refs = source[0].closesRefs.length ? source[0].closesRefs : source[0].issueRefs;
      if (refs.length) {
        b.issueRef = refs[0];
        b.issueRefSource = "pr-body";
      }
    }
  }

  const branchesByIssue = new Map<number, string[]>();
  for (const b of branches) {
    if (b.issueRef === null || b.ahead === 0) continue;
    const arr = branchesByIssue.get(b.issueRef) ?? [];
    arr.push(b.name);
    branchesByIssue.set(b.issueRef, arr);
  }

  const openPrsByIssue = new Map<number, number[]>();
  const mergedPrsByIssue = new Map<number, number[]>();
  const closingPrsByIssue = new Map<number, number[]>();
  const inflightClosingPrsByIssue = new Map<number, number[]>();
  const readyClosingPrsByIssue = new Map<number, number[]>();
  for (const pr of gh.prs) {
    for (const n of new Set([...pr.issueRefs, ...pr.closesRefs])) {
      if (pr.state === "OPEN") {
        openPrsByIssue.set(n, [...(openPrsByIssue.get(n) ?? []), pr.number]);
      } else if (pr.mergedAt) {
        mergedPrsByIssue.set(n, [...(mergedPrsByIssue.get(n) ?? []), pr.number]);
      }
    }
    // Closing keywords are tracked separately on BOTH sides. The merged side split
    // shipped first; the open side did not, so every issue an open PR named in
    // prose read as actively-worked. Measured on one real PR: it declares
    // #43 out of scope and says it WIDENS #85's surface, yet both read identically
    // to #136, which the same PR closes.
    for (const n of pr.closesRefs) {
      if (pr.state === "OPEN") {
        inflightClosingPrsByIssue.set(n, [...(inflightClosingPrsByIssue.get(n) ?? []), pr.number]);
        if (!pr.isDraft) readyClosingPrsByIssue.set(n, [...(readyClosingPrsByIssue.get(n) ?? []), pr.number]);
      } else if (pr.mergedAt) {
        closingPrsByIssue.set(n, [...(closingPrsByIssue.get(n) ?? []), pr.number]);
      }
    }
  }

  const commitsByIssue = new Map<number, number>();
  for (const c of commits) {
    for (const n of new Set([...c.issueRefs, ...c.closesRefs])) {
      commitsByIssue.set(n, (commitsByIssue.get(n) ?? 0) + 1);
    }
  }

  const docJoin = args.flag("docs") ? await collectDocs(root, args.value("docs-path")) : null;
  if (docJoin?.warning) warnings.push(docJoin.warning);

  if (gh.boards.ambiguous) {
    warnings.push(
      `${gh.boards.found} boards linked and none selected: no board state was read. ` +
        `Candidates: ${gh.boards.candidates.map((b) => `#${b.number} "${b.title}"`).join(", ")}. ` +
        `Re-run with --board <number>, or --board none when the repo has no board.`,
    );
  }

  const boardByIssue = new Map<number, BoardItem>();
  for (const it of gh.boards.items ?? []) {
    if (it.issueNumber != null) boardByIssue.set(it.issueNumber, it);
  }

  const docsByIssue = new Map<number, string[]>();
  for (const d of docJoin?.docs ?? []) {
    for (const n of d.issueRefs) docsByIssue.set(n, [...(docsByIssue.get(n) ?? []), d.path]);
  }

  const issues = gh.issues
    .filter((i) => i.state === "OPEN")
    .map((i) => {
      const openPrs = [...new Set(openPrsByIssue.get(i.number) ?? [])];
      const mergedPrs = [...new Set(mergedPrsByIssue.get(i.number) ?? [])];
      const closingPrs = [...new Set(closingPrsByIssue.get(i.number) ?? [])];
      const inflightClosingPrs = [...new Set(inflightClosingPrsByIssue.get(i.number) ?? [])];
      const readyClosingPrs = [...new Set(readyClosingPrsByIssue.get(i.number) ?? [])];
      const brs = branchesByIssue.get(i.number) ?? [];
      const commitCount = commitsByIssue.get(i.number) ?? 0;

      // Strength order. `work-in-flight` means someone is demonstrably working THIS
      // issue: an open PR that closes it, or a live branch that names it. A bare
      // prose mention in an open PR body is `inflight-mentioned`, which is a review
      // prompt in exactly the way `landed-mentioned` is.
      let signal: Signal = "no-activity";
      if (closingPrs.length) signal = "landed-closing";
      else if (inflightClosingPrs.length || brs.length) signal = "work-in-flight";
      else if (openPrs.length) signal = "inflight-mentioned";
      else if (mergedPrs.length) signal = "landed-mentioned";

      const boardItem = boardByIssue.get(i.number);

      return {
        number: i.number,
        title: i.title,
        state: i.state,
        ageDays: i.ageDays,
        updatedAt: i.updatedAt,
        milestone: i.milestone?.title ?? null,
        assignees: i.assignees.map((a) => a.login),
        labels: i.labels.map((l) => l.name),
        branches: brs,
        openPrs,
        mergedPrs,
        closingPrs,
        inflightClosingPrs,
        readyClosingPrs,
        commits: commitCount,
        boardStatus: boardItem ? (boardItem.status ?? "(no status)") : null,
        onBoard: gh.boards.items ? Boolean(boardItem) : null,
        docs: docJoin ? (docsByIssue.get(i.number) ?? []) : null,
        signal,
      };
    })
    .sort((a, b) => b.ageDays - a.ageDays);

  // Integration branches are ahead of each other by design. They are not orphans.
  const integration = new Set([base.replace(/^origin\//, ""), ...BASE_CANDIDATES]);

  const aheadNoPr = branches
    .filter((b) => b.ahead > 0 && b.remote && !b.hasOpenPr)
    .filter((b) => !integration.has(b.name.replace(/^origin\//, "")));

  // PR head names are origin's branches. A ref under another remote (a fork, or a
  // remote no longer configured, for instance) cannot be
  // matched to a PR, so it is counted and named, never classified as an orphan.
  const otherRemoteBranches = aheadNoPr.filter((b) => b.remoteName !== "origin").map((b) => b.name);
  if (otherRemoteBranches.length) {
    warnings.push(
      `${otherRemoteBranches.length} branch(es) ahead of the base on remotes other than origin were not classified: ${otherRemoteBranches.slice(0, 10).join(", ")}${otherRemoteBranches.length > 10 ? ", ..." : ""}.`,
    );
  }

  const landedBranches: { name: string; mergedPrs: number[] }[] = [];
  const orphanBranches: {
    name: string;
    ahead: number;
    lastCommit: string;
    openPr: null;
    closedUnmergedPrs: number[];
    mergedPrs: number[];
    issueRef: number | null;
    issueRefSource: string;
    signal: Signal;
  }[] = [];
  for (const b of aheadNoPr.filter((x) => x.remoteName === "origin")) {
    const bare = b.name.replace(/^origin\//, "");
    const merged = mergedPrByHead.get(bare) ?? [];
    // Landed when a merged PR's head is this branch's head, or contains it. A
    // branch that moved past its merged head holds post-merge work and stays.
    let landed = false;
    for (const p of merged) {
      if (!p.headRefOid) continue;
      if (p.headRefOid === b.head || (await gitOrNull(["merge-base", "--is-ancestor", b.head, p.headRefOid], root)) !== null) {
        landed = true;
        break;
      }
    }
    if (landed) {
      landedBranches.push({ name: b.name, mergedPrs: merged.map((p) => p.number) });
      continue;
    }
    const dead = deadPrByHead.get(bare) ?? [];
    const signal: Signal = dead.length && !merged.length
      ? "pr-closed-unmerged"
      : b.issueRef === null
        ? "untracked-work"
        : "orphan-branch";
    orphanBranches.push({
      name: b.name,
      ahead: b.ahead,
      lastCommit: b.lastCommit.date.slice(0, 10),
      openPr: null,
      closedUnmergedPrs: dead.map((p) => p.number),
      mergedPrs: merged.map((p) => p.number),
      issueRef: b.issueRef,
      issueRefSource: b.issueRefSource,
      signal,
    });
  }

  // Local branches with commits and no remote counterpart: outside the forge's
  // view, so never drift here, but counted so a clean verdict is not a blind one.
  const remoteBare = new Set(branches.filter((b) => b.remote).map((b) => b.name.slice(b.name.indexOf("/") + 1)));
  const localOnlyBranches = branches
    .filter((b) => !b.remote && b.ahead > 0 && !remoteBare.has(b.name) && !integration.has(b.name))
    .map((b) => ({ name: b.name, ahead: b.ahead, lastCommit: b.lastCommit.date.slice(0, 10), worktreePath: b.worktreePath }));

  const byMilestone: Record<string, { open: number; ids: number[] }> = {};
  for (const i of issues) {
    const key = i.milestone ?? "(none)";
    byMilestone[key] ??= { open: 0, ids: [] };
    byMilestone[key].open++;
    byMilestone[key].ids.push(i.number);
  }

  // Board reconciliation: the two questions a board raises that issues alone cannot
  // answer, which items have no issue behind them, and which open issues the board
  // has never heard of.
  const closedIssueNumbers = new Set(gh.issues.filter((i) => i.state !== "OPEN").map((i) => i.number));
  const boardReconciliation = gh.boards.items
    ? {
        selected: gh.boards.selected,
        items: gh.boards.items.length,
        byStatus: gh.boards.items.reduce<Record<string, number>>((acc, it) => {
          const k = it.status ?? "(no status)";
          acc[k] = (acc[k] ?? 0) + 1;
          return acc;
        }, {}),
        itemsWithoutIssue: gh.boards.items
          .filter((it) => it.issueNumber === null)
          .map((it) => ({ id: it.id, title: it.title, type: it.type, status: it.status })),
        itemsForClosedIssues: gh.boards.items
          .filter((it) => it.issueNumber !== null && closedIssueNumbers.has(it.issueNumber))
          .map((it) => ({ issue: it.issueNumber, status: it.status, title: it.title })),
        openIssuesNotOnBoard: issues.filter((i) => i.onBoard === false).map((i) => i.number),
      }
    : null;

  // Doc reconciliation. A doc citing a closed issue is the cheapest available
  // signal that the doc describes work that has since moved.
  const docReconciliation = docJoin
    ? {
        scanned: docJoin.scanned,
        withIssueRefs: docJoin.docs.length,
        withoutIssueRefs: docJoin.scanned - docJoin.docs.length,
        openIssuesWithDocs: issues.filter((i) => (i.docs?.length ?? 0) > 0).length,
        openIssuesWithoutDocs: issues.filter((i) => (i.docs?.length ?? 0) === 0).length,
        docsCitingClosedIssues: docJoin.docs
          .map((d) => ({
            path: d.path,
            lastCommit: d.lastCommit?.date?.slice(0, 10) ?? null,
            closedIssues: d.issueRefs.filter((n) => closedIssueNumbers.has(n)),
          }))
          .filter((d) => d.closedIssues.length > 0)
          .sort((a, b) => b.closedIssues.length - a.closedIssues.length),
      }
    : null;

  const payload = {
    slug,
    base,
    baseSource,
    since,
    mode: since ? "incremental" : "full",
    closingVerbs: { verbs, source: verbsSource },
    summary: {
      openIssues: issues.length,
      workInFlight: issues.filter((i) => i.signal === "work-in-flight").length,
      inflightMentioned: issues.filter((i) => i.signal === "inflight-mentioned").length,
      landedClosing: issues.filter((i) => i.signal === "landed-closing").length,
      landedMentioned: issues.filter((i) => i.signal === "landed-mentioned").length,
      noActivity: issues.filter((i) => i.signal === "no-activity").length,
      orphanBranches: orphanBranches.length,
      unmergedCommits: branches.reduce((n, b) => n + (b.remote ? b.ahead : 0), 0),
      mergedCommitsInWindow: commits.filter((c) => c.merged).length,
      issuesNoAssignee: issues.filter((i) => i.assignees.length === 0).length,
      issuesNoMilestone: issues.filter((i) => !i.milestone).length,
      oldestIssueAgeDays: issues[0]?.ageDays ?? 0,
    },
    remote: fresh,
    // Raw items are omitted: per-issue `boardStatus` and the `board` block below
    // carry everything the workflow needs, and 500 item bodies would drown them.
    boards: {
      ambiguous: gh.boards.ambiguous,
      found: gh.boards.found,
      selected: gh.boards.selected,
      source: gh.boards.source,
      none: gh.boards.none,
      candidates: gh.boards.candidates,
      projects: gh.boards.projects,
    },
    board: boardReconciliation,
    docs: docReconciliation,
    byMilestone,
    issues,
    orphanBranches,
    landedBranches,
    otherRemoteBranches,
    localOnlyBranches,
    branches,
    warnings,
  };
  return { payload, prs: gh.prs, base };
}

/* ------------------------------------------------------------------- sweep --- */

/**
 * The maintenance verdict: one JSON answer to "how far has this repo's board
 * drifted", reduced from the crosswalk so a timer or the Maintain workflow can
 * read counts instead of re-deriving them.
 *
 * The classes are MECHANICAL and provisional. They sort each open issue into the
 * bucket its evidence points at; confirming a class, and deciding what to do about
 * it, stays the workflow's job. Rules, in precedence order:
 *
 * - landed:  a merged PR used a closing keyword on it (`landed-closing`).
 * - drifted: the board disagrees with the evidence. Open issue in Done, on the
 *            board with no Status, a ready closing PR while the board is not In
 *            Review, a draft closing PR while the board is neither In Progress nor
 *            In Review, In Progress or In Review with no activity at all, or an
 *            open issue missing from the board. Status names compare
 *            case-insensitively, since boards spell `In progress` both ways.
 * - fog:     the only evidence is a prose mention (`landed-mentioned`,
 *            `inflight-mentioned`): in scope, undecidable without reading.
 * - stale:   no activity anywhere and not updated for `staleIssueDays`.
 * - live:    work in flight, or quiet but recently touched.
 */
export type IssueClass = "live" | "landed" | "stale" | "drifted" | "fog";

export interface SweepIssue {
  number: number;
  title: string;
  updatedAt: string;
  signal: string;
  openPrs: number[];
  closingPrs: number[];
  inflightClosingPrs: number[];
  /** Open closing PRs that are not drafts. Absent means every closing PR counts as ready. */
  readyClosingPrs?: number[];
  /** Merged PRs naming the issue in any form. */
  mergedPrs?: number[];
  boardStatus: string | null;
  onBoard: boolean | null;
  milestone?: string | null;
  labels?: string[];
}

export interface SweepPr {
  number: number;
  title: string;
  state: string;
  isDraft: boolean;
  mergedAt: string | null;
  updatedAt: string;
  issueRefs: number[];
  closesRefs: number[];
  headRefName?: string;
  baseRefName?: string;
}

export interface SweepOptions {
  now: number;
  staleIssueDays: number;
  stalePrDays: number;
  /** Merged PRs count as "since the anchor" when merged after this ISO date; null means no anchor. */
  anchorDate: string | null;
  /** With no anchor, the merged-PR window in days (default 90), so a first run does not replay 2019. */
  mergedWindowDays?: number;
}

export const SWEEP_DEFAULTS = { staleIssueDays: 90, stalePrDays: 30, mergedWindowDays: 90 } as const;

/** How a judgment settled a finding. `deferred` means an unapproved plan already covers it. */
export const DISPOSITIONS = ["overturned", "deliberate", "deferred"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

/**
 * The judged ledger: findings a judgment pass settled, each pinned to the
 * fingerprint of the evidence it judged. A finding whose key and fingerprint both
 * match is acknowledged and leaves `drift`; any change in its evidence (a new PR, a
 * merge, a board move that matters to its class) changes the fingerprint and brings
 * it back. Time-varying fields such as idle-day counts are kept out of fingerprints
 * on purpose, or every acknowledgement would expire overnight.
 */
export type JudgedLedger = Record<string, { fingerprint: string; note: string; judgedAt: string; disposition?: Disposition }>;

const fp = (parts: unknown[]): string => JSON.stringify(parts);
const sorted = (ns: number[]): number[] => [...ns].sort((a, b) => a - b);
const status = (s: string | null): string | null => (s === null ? null : s.trim().toLowerCase());
const prList = (ns: number[]): string => ns.map((n) => `#${n}`).join(", ");

function daysSince(iso: string, now: number): number {
  return Math.floor((now - new Date(iso).getTime()) / 86_400_000);
}

export function driftReasons(i: SweepIssue): string[] {
  const reasons: string[] = [];
  const st = status(i.boardStatus);
  if (i.onBoard === false) reasons.push("open issue not on the board");
  if (i.onBoard !== false && (st === "(no status)" || st === "")) reasons.push("on the board with no Status");
  if (st === "done") reasons.push("board says Done, issue is open");
  if (i.inflightClosingPrs.length && st !== null && st !== "(no status)") {
    const ready = i.readyClosingPrs ?? i.inflightClosingPrs;
    if (ready.length && st !== "in review") {
      reasons.push(`open closing PR #${ready[0]}, board says ${i.boardStatus} (expected In Review)`);
    } else if (!ready.length && st !== "in progress" && st !== "in review") {
      reasons.push(`draft closing PR #${i.inflightClosingPrs[0]}, board says ${i.boardStatus} (expected In Progress)`);
    }
  }
  if ((st === "in progress" || st === "in review") && i.signal === "no-activity") {
    reasons.push(`board says ${i.boardStatus}, no branch, PR or commit references it`);
  }
  return reasons;
}

export function classifyIssue(i: SweepIssue, opts: SweepOptions): { class: IssueClass; reasons: string[] } {
  if (i.signal === "landed-closing") return { class: "landed", reasons: [`merged ${prList(i.closingPrs)} closes it`] };
  const drift = driftReasons(i);
  if (drift.length) return { class: "drifted", reasons: drift };
  if (i.signal === "landed-mentioned") {
    return { class: "fog", reasons: [`landed-mentioned: prose mention only, in merged ${prList(i.mergedPrs ?? [])}`] };
  }
  if (i.signal === "inflight-mentioned") {
    return { class: "fog", reasons: [`inflight-mentioned: prose mention only, in open ${prList(i.openPrs)}`] };
  }
  if (i.signal === "no-activity" && daysSince(i.updatedAt, opts.now) > opts.staleIssueDays) {
    return { class: "stale", reasons: [`no activity, untouched for ${daysSince(i.updatedAt, opts.now)} days`] };
  }
  return { class: "live", reasons: [] };
}

/**
 * The evidence each class actually rests on, and nothing else. A fog finding is
 * about PR mentions, so a board move does not reopen it (R&O: applying a staged
 * STATUS fix re-flagged ten acknowledged fog issues); a drifted one is about the
 * board, so a board move does.
 */
function issueFingerprint(i: SweepIssue, cls: IssueClass): string {
  switch (cls) {
    case "landed":
      return fp([cls, sorted(i.closingPrs)]);
    case "drifted":
      return fp([cls, i.signal, status(i.boardStatus), i.onBoard, sorted(i.inflightClosingPrs), sorted(i.readyClosingPrs ?? i.inflightClosingPrs)]);
    case "fog":
      return fp([cls, i.signal, sorted(i.openPrs), sorted(i.mergedPrs ?? [])]);
    default:
      return fp([cls, i.signal]);
  }
}

export function sweepVerdict(
  input: {
    issues: SweepIssue[];
    orphanBranches: { name: string; ahead: number; lastCommit: string; issueRef: number | null; signal: string }[];
    prs: SweepPr[];
    board: { itemsForClosedIssues: { issue: number | null; status: string | null; title: string }[]; itemsWithoutIssue: unknown[] } | null;
    remoteStale: boolean;
    judged?: JudgedLedger;
    /** Several candidate boards and none chosen: the board rules did not run. */
    boardsAmbiguous?: boolean;
    /** Branches whose merged PR already carries their head: landed by squash, not drift. */
    landedBranches?: number;
  },
  opts: SweepOptions,
) {
  const openIssues = new Set(input.issues.map((i) => i.number));
  const ledger = input.judged ?? {};

  const issues = input.issues.map((i) => {
    const c = classifyIssue(i, opts);
    return {
      number: i.number,
      title: i.title,
      ...c,
      updatedAt: i.updatedAt,
      milestone: i.milestone ?? null,
      labels: i.labels ?? [],
      boardStatus: i.boardStatus,
      openPrs: i.openPrs,
      mergedPrs: i.mergedPrs ?? [],
      closingPrs: i.closingPrs,
      key: `issue:${i.number}`,
      fingerprint: issueFingerprint(i, c.class),
    };
  });
  const byClass: Record<IssueClass, number> = { live: 0, landed: 0, stale: 0, drifted: 0, fog: 0 };
  for (const i of issues) byClass[i.class]++;
  const issueFindings = new Set(issues.filter((i) => i.class !== "live").map((i) => i.number));

  const orphanBranches = input.orphanBranches.map((b) => ({
    ...b,
    key: `branch:${b.name}`,
    fingerprint: fp([b.signal, b.ahead, b.lastCommit, b.issueRef]),
  }));
  const orphanByKind: Record<string, number> = { "orphan-branch": 0, "untracked-work": 0, "pr-closed-unmerged": 0 };
  for (const b of input.orphanBranches) orphanByKind[b.signal] = (orphanByKind[b.signal] ?? 0) + 1;

  const anchorMs = opts.anchorDate
    ? new Date(opts.anchorDate).getTime()
    : opts.now - (opts.mergedWindowDays ?? SWEEP_DEFAULTS.mergedWindowDays) * 86_400_000;
  const mergedSinceAnchor = input.prs.filter((p) => p.mergedAt && new Date(p.mergedAt).getTime() > anchorMs);
  const unreconciledAll = mergedSinceAnchor
    .map((p) => {
      const closes = p.closesRefs.filter((n) => openIssues.has(n));
      const mentions = p.issueRefs.filter((n) => openIssues.has(n) && !closes.includes(n));
      return {
        number: p.number,
        title: p.title,
        mergedAt: p.mergedAt,
        closesOpen: closes,
        mentionsOpen: mentions,
        key: `merged-pr:${p.number}`,
        // The refs as written in the body, not the still-open subset: closing one
        // of its issues is not new evidence about the PR (hREA merged-pr:410).
        fingerprint: fp([sorted(p.closesRefs), sorted(p.issueRefs)]),
      };
    })
    .filter((p) => p.closesOpen.length || p.mentionsOpen.length);
  // A merged PR every one of whose open issues is already an issue finding is the
  // evidence for those findings, not a second finding: R&O's docs PR #202 counted
  // eleven times, and judging one side needed both keys.
  const covered = (p: { closesOpen: number[]; mentionsOpen: number[] }) =>
    [...p.closesOpen, ...p.mentionsOpen].every((n) => issueFindings.has(n));
  const unreconciled = unreconciledAll.filter((p) => !covered(p));

  const openHeads = new Map<string, number>();
  for (const p of input.prs) if (p.state === "OPEN" && p.headRefName) openHeads.set(p.headRefName, p.number);
  const stalePrs = input.prs
    .filter((p) => p.state === "OPEN" && daysSince(p.updatedAt, opts.now) > opts.stalePrDays)
    .map((p) => ({
      number: p.number,
      title: p.title,
      isDraft: p.isDraft,
      idleDays: daysSince(p.updatedAt, opts.now),
      baseRefName: p.baseRefName ?? null,
      headRefName: p.headRefName ?? null,
      stackedOn: p.baseRefName ? (openHeads.get(p.baseRefName) ?? null) : null,
      key: `stale-pr:${p.number}`,
      fingerprint: fp([p.isDraft, p.updatedAt]),
    }));

  const boardClosedNotDone = (input.board ? input.board.itemsForClosedIssues.filter((it) => status(it.status) !== "done") : []).map(
    (it) => ({ ...it, key: `board-closed:${it.issue}`, fingerprint: fp([it.status]) }),
  );

  // Partition every non-live finding by the ledger. `changed` names judged keys whose
  // evidence moved since the judgment, so the report can say why they are back.
  const acknowledged: { key: string; note: string; judgedAt: string; disposition: Disposition }[] = [];
  const changed: string[] = [];
  const open = <T extends { key: string; fingerprint: string }>(xs: T[]): T[] =>
    xs.filter((x) => {
      const j = ledger[x.key];
      if (!j) return true;
      if (j.fingerprint === x.fingerprint) {
        acknowledged.push({ key: x.key, note: j.note, judgedAt: j.judgedAt, disposition: j.disposition ?? "overturned" });
        return false;
      }
      changed.push(x.key);
      return true;
    });
  const issuesOpen = open(issues.filter((i) => i.class !== "live"));
  const orphansOpen = open(orphanBranches);
  const unreconciledOpen = open(unreconciled);
  const stalePrsOpen = open(stalePrs);
  const boardOpen = open(boardClosedNotDone);

  const counts = {
    issues: { open: issues.length, ...byClass },
    orphanBranches: { total: input.orphanBranches.length, ...orphanByKind, landedByMergedPr: input.landedBranches ?? 0 },
    mergedPrs: {
      sinceAnchor: mergedSinceAnchor.length,
      unreconciled: unreconciledAll.length,
      unreconciledClosing: unreconciledAll.filter((p) => p.closesOpen.length).length,
      unreconciledMentionOnly: unreconciledAll.filter((p) => !p.closesOpen.length).length,
      coveredByIssues: unreconciledAll.length - unreconciled.length,
    },
    stalePrs: stalePrs.length,
    board: input.board
      ? { closedIssuesNotDone: boardClosedNotDone.length, itemsWithoutIssue: input.board.itemsWithoutIssue.length }
      : null,
    acknowledged: acknowledged.length,
  };

  // Live issues, board drafts, covered merged PRs and acknowledged findings are not
  // drift. Everything else is something to judge. `counts` stays the raw evidence;
  // `drift` is what is left once the ledger has spoken.
  const drift =
    issuesOpen.length + orphansOpen.length + unreconciledOpen.length + stalePrsOpen.length + boardOpen.length;

  // Clean means every rule ran and found nothing. With an ambiguous board the board
  // rules never ran, so a timer reading exit 0 would take a blind pass for health.
  const overall = drift > 0 ? ("drift" as const) : input.boardsAmbiguous ? ("incomplete" as const) : ("clean" as const);

  return {
    overall,
    drift,
    remoteStale: input.remoteStale,
    counts,
    issues: issuesOpen,
    orphanBranches: orphansOpen,
    unreconciledMergedPrs: unreconciledOpen,
    stalePrs: stalePrsOpen,
    boardClosedNotDone: boardOpen,
    judged: { acknowledged, changed },
  };
}

/** A whole number of days, or exit 1. NaN would silently switch a rule off. */
function daysOption(args: Args, name: string, fallback: number): number {
  if (!args.has(name)) return fallback;
  const raw = args.value(name);
  if (raw === undefined || !/^\d+$/.test(raw)) die(`--${name} needs a whole number of days, got "${raw ?? ""}".`);
  return Number(raw);
}

function judgedPath(root: string, args: Args): string {
  return resolve(root, args.value("judged") ?? JUDGED_REL);
}

async function readJudged(path: string): Promise<JudgedLedger> {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(await readFile(path, "utf8")) as JudgedLedger;
  } catch {
    die(`judged ledger is not valid JSON: ${path}`);
  }
}

async function cmdSweep(root: string, args: Args): Promise<void> {
  // Validate before any network call, so a bad timer entry fails fast.
  const staleIssueDays = daysOption(args, "stale-issue-days", SWEEP_DEFAULTS.staleIssueDays);
  const stalePrDays = daysOption(args, "stale-pr-days", SWEEP_DEFAULTS.stalePrDays);

  const mergedWindowDays = daysOption(args, "merged-window-days", SWEEP_DEFAULTS.mergedWindowDays);
  const ledgerPath = judgedPath(root, args);
  const judged = await readJudged(ledgerPath);

  const { payload, prs, base } = await collectCrosswalk(root, args);
  const anchor = await findAnchor(root, base);

  const verdict = sweepVerdict(
    {
      issues: payload.issues,
      orphanBranches: payload.orphanBranches,
      prs,
      board: payload.board,
      remoteStale: payload.remote.stale,
      judged,
      boardsAmbiguous: payload.boards.ambiguous,
      landedBranches: payload.landedBranches.length,
    },
    { now: Date.now(), staleIssueDays, stalePrDays, anchorDate: anchor.date, mergedWindowDays },
  );

  emit({
    slug: payload.slug,
    generatedAt: new Date().toISOString(),
    base: payload.base,
    baseSource: payload.baseSource,
    anchor,
    thresholds: { staleIssueDays, stalePrDays, mergedWindowDays: anchor.date ? null : mergedWindowDays },
    closingVerbs: payload.closingVerbs,
    boards: {
      found: payload.boards.found,
      source: payload.boards.source,
      candidates: payload.boards.candidates,
      selected: payload.boards.selected,
      ambiguous: payload.boards.ambiguous,
      none: payload.boards.none,
    },
    docsJoined: payload.docs !== null,
    // What the doc join found, so --docs is visible in the verdict. A doc citing a
    // closed issue is a docs proposal, never board drift.
    docs: payload.docs
      ? {
          scanned: payload.docs.scanned,
          withIssueRefs: payload.docs.withIssueRefs,
          openIssuesWithDocs: payload.docs.openIssuesWithDocs,
          docsCitingClosedIssues: payload.docs.docsCitingClosedIssues,
        }
      : null,
    ...verdict,
    landedBranches: payload.landedBranches,
    localOnlyBranches: payload.localOnlyBranches,
    judged: { ledger: ledgerPath, ...verdict.judged },
    warnings: payload.warnings,
  });
  // 0 clean, 2 drift, 3 incomplete (board rules could not run). 1 stays reserved
  // for errors, as in every other subcommand.
  process.exitCode = verdict.overall === "clean" ? 0 : verdict.overall === "drift" ? 2 : 3;
}

/* ------------------------------------------------------------------- judge --- */

/**
 * Record overturned findings from a saved sweep verdict into the judged ledger, so
 * the next sweep stops counting them while their evidence holds still. Reads the
 * verdict file rather than re-sweeping: the fingerprint recorded is the one the
 * judgment actually read. Writes only the local ledger file, never the forge or git.
 */
async function cmdJudge(root: string, args: Args): Promise<void> {
  const verdictFile = args.value("verdict");
  const keys = (args.value("keys") ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  const cls = args.value("class");
  const note = args.value("note");
  const disposition = (args.value("disposition") ?? "overturned") as Disposition;
  if (!DISPOSITIONS.includes(disposition)) die(`--disposition must be one of ${DISPOSITIONS.join(", ")}, got "${disposition}".`);
  if (cls && !["landed", "drifted", "fog", "stale"].includes(cls)) die(`--class must be one of landed, drifted, fog, stale, got "${cls}".`);
  if (!verdictFile || (!keys.length && !cls) || !note) {
    die("judge needs --verdict <sweep.json>, --keys k1,k2 or --class <issue class>, and --note \"why\".");
  }

  let verdict: Record<string, unknown>;
  try {
    verdict = JSON.parse(await readFile(resolve(verdictFile), "utf8"));
  } catch {
    die(`cannot read a sweep verdict from ${verdictFile}`);
  }
  const findings = new Map<string, string>();
  for (const list of ["issues", "orphanBranches", "unreconciledMergedPrs", "stalePrs", "boardClosedNotDone"]) {
    for (const f of (verdict[list] as { key?: string; fingerprint?: string }[] | undefined) ?? []) {
      if (f.key && f.fingerprint) findings.set(f.key, f.fingerprint);
    }
  }
  // --class takes every issue finding of that class in the verdict: the bulk path
  // for a legacy backlog judged by bucket rather than one key at a time.
  if (cls) {
    for (const f of (verdict.issues as { key?: string; class?: string }[] | undefined) ?? []) {
      if (f.class === cls && f.key && !keys.includes(f.key)) keys.push(f.key);
    }
    if (!keys.length) die(`no open ${cls} finding in that verdict.`);
  }
  const missing = keys.filter((k) => !findings.has(k));
  if (missing.length) die(`not an open finding in that verdict: ${missing.join(", ")}`);

  const path = judgedPath(root, args);
  const ledger = await readJudged(path);
  const judgedAt = new Date().toISOString();
  for (const k of keys) ledger[k] = { fingerprint: findings.get(k) as string, note, judgedAt, disposition };

  if (args.flag("dry-run")) {
    emit({ status: "dry_run", ledger: path, disposition, recorded: keys });
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  emit({ status: "applied", ledger: path, disposition, recorded: keys });
}

/* ------------------------------------------------------------------ commit --- */

async function cmdCommit(root: string, args: Args): Promise<void> {
  const dryRun = args.flag("dry-run");
  const changes = args.value("changes") ?? "0";
  // The refined base, not origin/HEAD. Persisting the unrefined one handed the
  // next incremental run the branch the tool had already rejected.
  const { base, baseSource, warnings } = await resolveBaseSmart(root, args);
  const { verbs, source: verbsSource } = await resolveClosingVerbs(root, args);

  const headSha = (await git(["rev-parse", "HEAD"], root)).trim();
  const headDate = (await git(["log", "-1", "--format=%cI"], root)).trim();

  const subject = args.value("message") ?? `${ANCHOR_PREFIX}: reconcile board with ${changes} change(s)`;
  const body = [`base: ${base} (${baseSource})`, `anchor: ${headSha}`, `changes: ${changes}`].join("\n");

  // A repo that ignores `.local/` (some do) refuses `git add` on the manifest.
  // The anchor lookup reads the commit subject first, so there the anchor is an
  // empty commit and the manifest stays a local file, respecting the repo's choice.
  const manifestTracked = (await gitOrNull(["check-ignore", "-q", "--", MANIFEST_REL], root)) === null;

  if (dryRun) {
    emit({ status: "dry_run", subject, body, manifest: MANIFEST_REL, manifestTracked, anchor: headSha, base, baseSource, warnings });
    return;
  }

  // Safety gate: `git commit` takes the whole index, so anything another session
  // staged would ride along inside the anchor.
  if ((await gitOrNull(["diff", "--cached", "--quiet"], root)) === null) {
    die("the index has staged changes; the anchor commit would carry them. Commit or unstage them first.");
  }

  const manifest: Manifest = (await readManifest(root)) ?? { version: 1, baseline: { sha: null, date: null } };
  manifest.version = 1;
  manifest.baseline = { sha: headSha, date: headDate };
  manifest.base = base;
  manifest.baseSource = baseSource;
  // Persisted only when non-default, so the manifest never freezes a default that
  // later changes upstream.
  if (verbsSource !== "default") manifest.closingVerbs = verbs;
  await writeManifest(root, manifest);

  if (manifestTracked) {
    await git(["add", "--", MANIFEST_REL], root);
    await git(["commit", "-m", subject, "-m", body], root);
  } else {
    await git(["commit", "--allow-empty", "-m", subject, "-m", body], root);
  }
  const sha = (await git(["rev-parse", "HEAD"], root)).trim();

  emit({ status: "applied", anchor: sha, subject, manifest: MANIFEST_REL, manifestTracked, base, baseSource, warnings });
}

/* ------------------------------------------------------------------ cli ----- */

class Args {
  positional: string[] = [];
  private opts = new Map<string, string | true>();

  constructor(argv: string[]) {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a.startsWith("--")) {
        const [key, inline] = a.slice(2).split("=");
        if (inline !== undefined) this.opts.set(key, inline);
        else if (argv[i + 1] && !argv[i + 1].startsWith("--")) this.opts.set(key, argv[++i]);
        else this.opts.set(key, true);
      } else {
        this.positional.push(a);
      }
    }
  }

  has(name: string): boolean {
    return this.opts.has(name);
  }

  names(): string[] {
    return [...this.opts.keys()];
  }

  flag(name: string): boolean {
    return this.opts.get(name) === true || this.opts.get(name) === "true";
  }

  value(name: string): string | undefined {
    const v = this.opts.get(name);
    return typeof v === "string" ? v : undefined;
  }
}

function emit(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function die(message: string): never {
  process.stderr.write(`BoardSync: ${message}\n`);
  process.exit(1);
}

const USAGE = `BoardSync.ts - git + GitHub plumbing for the ProjectManagement BoardSync workflow

  bun BoardSync.ts baseline  [--repo <dir>] [common]
  bun BoardSync.ts branches  [--repo <dir>] [common] [--fetch]
  bun BoardSync.ts history   [--repo <dir>] [common] [--fetch] [--since <sha>] [--limit N]
  bun BoardSync.ts github    [--repo <dir>] [common] [--board <number>|none]
  bun BoardSync.ts crosswalk [--repo <dir>] [common] [--fetch] [--since <sha>] [--board <number>|none] [--docs [--docs-path <subdir>]]
  bun BoardSync.ts sweep     [--repo <dir>] [common] [--fetch] [--board <number>|none] [--docs [--docs-path <subdir>]]
                             [--stale-issue-days N] [--stale-pr-days N] [--merged-window-days N] [--judged <file>]
                             (exit 0 clean, 2 drift, 3 incomplete: several linked boards and none chosen)
  bun BoardSync.ts judge     [--repo <dir>] --verdict <sweep.json> (--keys k1,k2 | --class <landed|drifted|fog|stale>)
                             --note "..." [--disposition overturned|deliberate|deferred] [--judged <file>] [--dry-run]
  bun BoardSync.ts commit    [--repo <dir>] [common] [--changes N] [--message "..."] [--dry-run]

  common: [--base <ref>] [--no-consensus] [--slug owner/name] [--closing-verbs a,b,c]

Every subcommand resolves the SAME base: local resolution refined by open-PR
consensus, because origin/HEAD lies on any repo whose default branch moved.
--base wins over everything; --no-consensus skips the network step.
--closing-verbs replaces GitHub's close/fix/resolve set for this run.
Unknown flags exit 1.

Read-only against GitHub. The only writes are the anchor commit in \`commit\` and
the local judged ledger in \`judge\`.
Full contract: BoardSync.help.md
`;

/**
 * The flags each subcommand reads. Anything else exits 1: a misspelled flag
 * (`--stale-pr-day 5`) used to be ignored, which switched a rule to its default as
 * silently as the NaN threshold that `daysOption` already refuses.
 */
const COMMON_FLAGS = ["repo", "base", "no-consensus", "slug", "closing-verbs"];
const FLAGS: Record<string, string[]> = {
  baseline: COMMON_FLAGS,
  branches: [...COMMON_FLAGS, "fetch"],
  history: [...COMMON_FLAGS, "fetch", "since", "limit"],
  github: [...COMMON_FLAGS, "board"],
  crosswalk: [...COMMON_FLAGS, "fetch", "since", "limit", "board", "docs", "docs-path"],
  sweep: [...COMMON_FLAGS, "fetch", "since", "limit", "board", "docs", "docs-path", "stale-issue-days", "stale-pr-days", "merged-window-days", "judged"],
  judge: ["repo", "verdict", "keys", "class", "note", "disposition", "judged", "dry-run"],
  commit: [...COMMON_FLAGS, "changes", "message", "dry-run"],
};

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const args = new Args(argv.slice(1));

  if (!command || command === "--help" || command === "-h") {
    process.stdout.write(USAGE);
    process.exit(command ? 0 : 1);
  }

  const allowed = FLAGS[command];
  if (allowed) {
    const unknown = args.names().filter((n) => !allowed.includes(n));
    if (unknown.length) die(`unknown flag(s) for ${command}: ${unknown.map((n) => `--${n}`).join(", ")}. See --help.`);
    // A board is a project number or `none`; anything else fails before any network call.
    if (args.has("board")) {
      const b = args.value("board");
      if (b === undefined || !(b === "none" || /^\d+$/.test(b))) die(`--board needs a project number or "none", got "${b ?? ""}".`);
    }
  }

  const root = await repoRoot(resolve(args.value("repo") ?? process.cwd()));

  switch (command) {
    case "baseline":
      return cmdBaseline(root, args);
    case "branches":
      return cmdBranches(root, args);
    case "history":
      return cmdHistory(root, args);
    case "github":
      return cmdGithub(root, args);
    case "crosswalk":
      return cmdCrosswalk(root, args);
    case "sweep":
      return cmdSweep(root, args);
    case "judge":
      return cmdJudge(root, args);
    case "commit":
      return cmdCommit(root, args);
    default:
      die(`unknown subcommand "${command}"\n\n${USAGE}`);
  }
}

// Guarded so the pure helpers (issueFromBranch, refsInText, closesInText,
// slugFromRemote) can be imported and tested without the CLI running.
if (import.meta.main) {
  main().catch((e) => die((e as Error).message));
}
