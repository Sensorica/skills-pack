#!/usr/bin/env bun
/**
 * Stack.ts - deterministic PR-graph plumbing for stacked pull requests.
 *
 * Subcommands: graph | chain | base | parent | children | status | restack-plan
 * Every subcommand prints JSON to stdout with --json; `chain` and `status` also
 * render a human tree by default. Errors go to stderr with a non-zero exit.
 *
 * Shell safety: execFile with argument arrays only, never string interpolation.
 *
 * This tool is READ-ONLY. It has no mutation path at all: no push, no rebase, no
 * `pr edit`, no `pr merge`, no commit. `restack-plan` emits the ordered steps a
 * human or a workflow executes; executing them belongs to git/Workflows/Stack.md,
 * behind the approval stop. The tool sweeps deterministically, the skill judges.
 *
 * THE ONE IDEA WORTH KNOWING: the integration base of a repo is a GRAPH ROOT, not
 * a majority vote. It is the base ref that is not itself the head of an open PR.
 * A vote is correct on a flat repo only by accident (with one base it always wins)
 * and wrong the moment a stack exists. Measured on h-REA/hrea 2026-08-17: four open
 * PRs, bases {sprout x1, main-0.6 x2, feat/vf-proposal-purpose x1}. A vote returns
 * main-0.6, which is itself PR #406's head. The graph root returns sprout, correct.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** Integration-base candidates, in preference order, when the graph gives no answer. */
const BASE_CANDIDATES = ["main", "master", "dev", "develop", "trunk"];

/* ------------------------------------------------------------------ types ---- */

interface Pr {
  number: number;
  headRefName: string;
  baseRefName: string;
  isDraft: boolean;
  title: string;
  url: string;
}

interface Node {
  /** Branch name. Present for every ref in the graph, including bare bases. */
  branch: string;
  /** The PR whose head is this branch, or null for a base that has no PR of its own. */
  pr: Pr | null;
  /** Parent branch: this branch's PR base, or null at a root. */
  parent: string | null;
  children: string[];
  /** Depth from the root. Roots are 0. */
  depth: number;
  /** Commits on parent that are not on this branch. Null when a ref is unresolvable. */
  behindParent: number | null;
  /** Commits on this branch that are not on parent. Null when a ref is unresolvable. */
  aheadParent: number | null;
  /** Absolute path of the worktree checked out on this branch, if any. */
  worktree: string | null;
}

interface Graph {
  root: string;
  roots: string[];
  rootSource: string;
  nodes: Record<string, Node>;
  /** Branch names in topological order, roots first. */
  order: string[];
  warnings: string[];
}

interface Args {
  _: string[];
  repo?: string;
  slug?: string;
  branch?: string;
  onto?: string;
  json?: boolean;
  base?: string;
  local?: boolean;
}

/* -------------------------------------------------------------- plumbing ---- */

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

async function gitOrNull(args: string[], cwd: string): Promise<string | null> {
  try {
    return await git(args, cwd);
  } catch {
    return null;
  }
}

async function ghJson<T>(args: string[], cwd: string): Promise<T> {
  const { stdout } = await exec("gh", args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(stdout) as T;
}

async function repoRoot(start: string): Promise<string> {
  const out = await gitOrNull(["rev-parse", "--show-toplevel"], start);
  if (!out) die(`not a git repository: ${start}`);
  return out.trim();
}

/**
 * Worktrees are keyed by branch so `chain` can show where each slice is checked
 * out. Parallel stacked work is the whole point: ten slices, ten worktrees, and
 * no way to remember which folder holds which without this.
 */
async function worktreeMap(root: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const out = await gitOrNull(["worktree", "list", "--porcelain"], root);
  if (!out) return map;
  let path: string | null = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice(9).trim();
    else if (line.startsWith("branch ") && path) {
      map.set(line.slice(7).trim().replace(/^refs\/heads\//, ""), path);
      path = null;
    }
  }
  return map;
}

/**
 * Resolve a branch name to a ref this clone can actually count commits against.
 * Prefers the remote-tracking ref: a stack is a shared object and the local copy
 * of a slice you are not working on is whatever it was at last fetch.
 */
async function resolveRef(root: string, branch: string): Promise<string | null> {
  for (const cand of [`origin/${branch}`, branch]) {
    const ok = await gitOrNull(["rev-parse", "--verify", "--quiet", `${cand}^{commit}`], root);
    if (ok && ok.trim()) return cand;
  }
  return null;
}

async function countRange(root: string, from: string, to: string): Promise<number | null> {
  const out = await gitOrNull(["rev-list", "--count", `${from}..${to}`], root);
  if (out === null) return null;
  const n = Number(out.trim());
  return Number.isFinite(n) ? n : null;
}

/* ------------------------------------------------------------- the graph ---- */

async function repoSlug(root: string, override?: string): Promise<string> {
  if (override) return override;
  try {
    const j = await ghJson<{ nameWithOwner: string }>(
      ["repo", "view", "--json", "nameWithOwner"],
      root,
    );
    return j.nameWithOwner;
  } catch {
    die("could not resolve the repo slug. Pass --slug <owner/repo>, or authenticate gh.");
  }
}

async function openPrs(root: string, slug: string): Promise<Pr[]> {
  try {
    return await ghJson<Pr[]>(
      [
        "pr", "list",
        "--repo", slug,
        "--state", "open",
        "--limit", "200",
        "--json", "number,headRefName,baseRefName,isDraft,title,url",
      ],
      root,
    );
  } catch {
    die(`could not list open PRs for ${slug}. Is gh authenticated and the remote reachable?`);
  }
}

/**
 * The integration base is the graph root: a base ref that is no open PR's head.
 *
 * Multiple roots are legitimate and common - a repo taking PRs into both `main`
 * and `dev` has two. The primary is the most-targeted one, and every root is
 * reported so a caller can see the shape rather than trust a single string.
 *
 * Zero roots means every base is also a head, which is a cycle. That cannot
 * happen through the GitHub UI, so it means the fetch is partial or a base
 * branch was retargeted mid-flight. Fall back to origin/HEAD and warn loudly.
 */
function findRoots(prs: Pr[]): { roots: string[]; primary: string | null } {
  const heads = new Set(prs.map((p) => p.headRefName));
  const targeted = new Map<string, number>();
  for (const p of prs) targeted.set(p.baseRefName, (targeted.get(p.baseRefName) ?? 0) + 1);

  const roots = [...targeted.keys()].filter((b) => !heads.has(b));
  roots.sort((a, b) => (targeted.get(b) ?? 0) - (targeted.get(a) ?? 0) || a.localeCompare(b));
  return { roots, primary: roots[0] ?? null };
}

async function fallbackBase(root: string, warnings: string[]): Promise<string> {
  const head = await gitOrNull(["symbolic-ref", "refs/remotes/origin/HEAD"], root);
  if (head && head.trim()) {
    const name = head.trim().replace("refs/remotes/origin/", "");
    warnings.push(`no graph root from open PRs; fell back to origin/HEAD (${name}).`);
    return name;
  }
  for (const cand of BASE_CANDIDATES) {
    const ok = await gitOrNull(["rev-parse", "--verify", "--quiet", `origin/${cand}`], root);
    if (ok && ok.trim()) {
      warnings.push(`no graph root and origin/HEAD unset; fell back to "${cand}".`);
      return cand;
    }
  }
  die("could not resolve an integration base. Pass --base <ref>.");
}

async function buildGraph(root: string, args: Args): Promise<Graph> {
  const warnings: string[] = [];
  const slug = await repoSlug(root, args.slug);
  const prs = await openPrs(root, slug);

  const { roots, primary } = findRoots(prs);
  let rootBranch: string;
  let rootSource: string;

  if (args.base) {
    rootBranch = args.base;
    rootSource = "override";
  } else if (primary) {
    rootBranch = primary;
    rootSource = "graph-root";
    if (roots.length > 1) {
      warnings.push(
        `${roots.length} integration bases in this repo (${roots.join(", ")}); ` +
          `"${rootBranch}" is the most-targeted. Pass --base to pick another.`,
      );
    }
  } else {
    rootBranch = await fallbackBase(root, warnings);
    rootSource = "fallback";
    if (prs.length > 0) {
      warnings.push(
        "every open PR base is also an open PR head, which is a cycle. " +
          "The graph below is unreliable; check for a retargeted base.",
      );
    }
  }

  // Every ref that appears anywhere becomes a node, so bare bases are drawn too.
  const byHead = new Map(prs.map((p) => [p.headRefName, p]));
  const nodes: Record<string, Node> = {};
  const ensure = (branch: string): Node => {
    if (!nodes[branch]) {
      const pr = byHead.get(branch) ?? null;
      nodes[branch] = {
        branch,
        pr,
        parent: pr ? pr.baseRefName : null,
        children: [],
        depth: 0,
        behindParent: null,
        aheadParent: null,
        worktree: null,
      };
    }
    return nodes[branch];
  };

  for (const p of prs) {
    ensure(p.headRefName);
    ensure(p.baseRefName);
  }
  ensure(rootBranch);
  for (const b of roots) ensure(b);

  for (const node of Object.values(nodes)) {
    if (node.parent && nodes[node.parent]) nodes[node.parent].children.push(node.branch);
  }
  for (const node of Object.values(nodes)) {
    node.children.sort((a, b) => (nodes[a].pr?.number ?? 0) - (nodes[b].pr?.number ?? 0));
  }

  // Topological order by walking down from every root. A branch reachable from no
  // root (only possible in the cycle case) is appended so nothing is silently lost.
  const order: string[] = [];
  const seen = new Set<string>();
  const walk = (branch: string, depth: number) => {
    if (seen.has(branch)) return;
    seen.add(branch);
    nodes[branch].depth = depth;
    order.push(branch);
    for (const c of nodes[branch].children) walk(c, depth + 1);
  };
  for (const r of roots.length ? roots : [rootBranch]) if (nodes[r]) walk(r, 0);
  for (const b of Object.keys(nodes)) if (!seen.has(b)) { walk(b, 0); warnings.push(`"${b}" is unreachable from any root.`); }

  const wt = await worktreeMap(root);
  for (const node of Object.values(nodes)) {
    node.worktree = wt.get(node.branch) ?? null;
    if (!node.parent) continue;
    const self = await resolveRef(root, node.branch);
    const par = await resolveRef(root, node.parent);
    if (!self || !par) {
      warnings.push(`cannot measure "${node.branch}" against "${node.parent}": ref not in this clone. Fetch first.`);
      continue;
    }
    node.behindParent = await countRange(root, self, par);
    node.aheadParent = await countRange(root, par, self);
  }

  return { root: rootBranch, roots, rootSource, nodes, order, warnings };
}

/* ------------------------------------------------------------- rendering ---- */

function renderTree(g: Graph, opts: { status: boolean }): string {
  const lines: string[] = [];
  lines.push(`integration base: ${g.root}  (${g.rootSource})`);
  lines.push("");

  const draw = (branch: string, prefix: string, last: boolean, isRoot: boolean) => {
    const n = g.nodes[branch];
    const stem = isRoot ? "" : `${prefix}${last ? "└─ " : "├─ "}`;
    const pr = n.pr ? `#${n.pr.number}${n.pr.isDraft ? " (draft)" : ""} ` : "";
    let suffix = "";
    if (opts.status && n.parent) {
      if (n.behindParent === null) suffix = "  [unmeasured]";
      else if (n.behindParent > 0) suffix = `  [behind parent by ${n.behindParent}]`;
      else suffix = "  [current]";
      if (n.aheadParent !== null) suffix += ` [+${n.aheadParent}]`;
    }
    if (n.worktree) suffix += `  ${n.worktree.replace(process.env.HOME ?? "~", "~")}`;
    lines.push(`${stem}${pr}${branch}${suffix}`);
    const childPrefix = isRoot ? "" : `${prefix}${last ? "   " : "│  "}`;
    n.children.forEach((c, i) => draw(c, childPrefix, i === n.children.length - 1, false));
  };

  for (const r of g.roots.length ? g.roots : [g.root]) {
    if (g.nodes[r]) draw(r, "", true, true);
  }
  if (g.warnings.length) {
    lines.push("");
    for (const w of g.warnings) lines.push(`⚠ ${w}`);
  }
  return lines.join("\n");
}

/* ------------------------------------------------------------ subcommands ---- */

async function cmdGraph(root: string, args: Args): Promise<void> {
  emit(await buildGraph(root, args));
}

async function cmdChain(root: string, args: Args): Promise<void> {
  const g = await buildGraph(root, args);
  if (args.json) return emit(g);
  console.log(renderTree(g, { status: false }));
}

async function cmdStatus(root: string, args: Args): Promise<void> {
  const g = await buildGraph(root, args);
  if (args.json) {
    return emit({
      root: g.root,
      rootSource: g.rootSource,
      slices: g.order
        .filter((b) => g.nodes[b].parent)
        .map((b) => {
          const n = g.nodes[b];
          return {
            branch: b,
            pr: n.pr?.number ?? null,
            parent: n.parent,
            depth: n.depth,
            behindParent: n.behindParent,
            aheadParent: n.aheadParent,
            needsRestack: (n.behindParent ?? 0) > 0,
            worktree: n.worktree,
          };
        }),
      warnings: g.warnings,
    });
  }
  console.log(renderTree(g, { status: true }));
}

async function cmdBase(root: string, args: Args): Promise<void> {
  const g = await buildGraph(root, args);
  if (args.json) return emit({ base: g.root, roots: g.roots, source: g.rootSource, warnings: g.warnings });
  console.log(g.root);
  for (const w of g.warnings) console.error(`⚠ ${w}`);
}

async function cmdParent(root: string, args: Args): Promise<void> {
  const branch = args.branch ?? (await currentBranch(root));
  const g = await buildGraph(root, args);
  const n = g.nodes[branch];
  const parent = n?.parent ?? g.root;
  const source = n?.parent ? "pr-base" : "integration-base";
  if (args.json) return emit({ branch, parent, source, pr: n?.pr?.number ?? null });
  console.log(parent);
}

async function cmdChildren(root: string, args: Args): Promise<void> {
  const branch = args.branch ?? (await currentBranch(root));
  const g = await buildGraph(root, args);
  const children = g.nodes[branch]?.children ?? [];
  if (args.json) {
    return emit({
      branch,
      children: children.map((c) => ({ branch: c, pr: g.nodes[c].pr?.number ?? null })),
    });
  }
  for (const c of children) console.log(c);
}

/**
 * The ordered steps to move a subtree onto a new parent. Emitted, never run.
 *
 * `--onto` is what the branch's parent BECOMES. The default is the branch's
 * current parent, which is the after-the-parent-moved case: the parent advanced
 * (someone pushed to it, or it was itself restacked) and the children have to
 * follow. `git rebase --onto <new-parent> <old-parent> <branch>` is the only
 * correct form here: a plain rebase would replay every commit below the branch.
 */
async function cmdRestackPlan(root: string, args: Args): Promise<void> {
  const g = await buildGraph(root, args);
  const branch = args.branch ?? (await currentBranch(root));
  if (!g.nodes[branch]) die(`"${branch}" is not in the PR graph. Open its PR first, or pass --branch.`);

  const steps: {
    order: number;
    branch: string;
    pr: number | null;
    oldParent: string;
    newParent: string;
    cwd: string | null;
    rebase: string[];
    retarget: string[] | null;
    reason: string;
  }[] = [];

  // Breadth-first from the branch's children so a parent is always restacked
  // before its own children. Restacking top-down would rebase each slice onto a
  // parent that is about to move again.
  //
  // A slice earns a step only when something under it actually moved: its parent
  // is being retargeted, its parent advanced, or an ancestor in this same plan is
  // being rebased (which invalidates every descendant regardless of what the
  // pre-plan drift numbers said). A slice that needs nothing prunes its whole
  // subtree: if it is not rebased, nothing below it went stale from it. Emitting
  // a no-op `rebase --onto X X branch` would rewrite every SHA below for nothing,
  // and on a shared stack that is a force-push everyone else has to recover from.
  const queue: { b: string; newParent: string; ancestorMoved: boolean }[] = [];
  const startParent = args.onto ?? g.nodes[branch].parent ?? g.root;
  if (args.onto) {
    queue.push({ b: branch, newParent: args.onto, ancestorMoved: true });
  } else {
    for (const c of g.nodes[branch].children) {
      queue.push({ b: c, newParent: branch, ancestorMoved: false });
    }
  }

  let i = 0;
  while (queue.length) {
    const { b, newParent, ancestorMoved } = queue.shift()!;
    const n = g.nodes[b];
    const oldParent = n.parent ?? g.root;
    const retargeted = oldParent !== newParent;
    const drifted = (n.behindParent ?? 0) > 0;

    if (!ancestorMoved && !retargeted && !drifted) continue; // subtree is clean, prune it

    steps.push({
      order: ++i,
      branch: b,
      pr: n.pr?.number ?? null,
      oldParent,
      newParent,
      cwd: n.worktree,
      rebase: ["git", "rebase", "--onto", newParent, oldParent, b],
      retarget: retargeted && n.pr ? ["gh", "pr", "edit", String(n.pr.number), "--base", newParent] : null,
      reason: retargeted
        ? `parent changed: ${oldParent} -> ${newParent}`
        : drifted
          ? `parent advanced by ${n.behindParent} commits`
          : "ancestor was rebased, so this slice's base commits no longer exist",
    });
    for (const c of n.children) queue.push({ b: c, newParent: b, ancestorMoved: true });
  }

  const payload = {
    branch,
    onto: startParent,
    stepCount: steps.length,
    steps,
    halt: "Stop at the first conflict. Report the step number and branch; do not continue the plan.",
    warnings: g.warnings,
  };
  if (args.json) return emit(payload);

  if (!steps.length) {
    console.log(`nothing to restack: every slice under "${branch}" is current with its parent.`);
    return;
  }
  console.log(`restack plan for ${branch} (${steps.length} step${steps.length === 1 ? "" : "s"})`);
  console.log("");
  for (const s of steps) {
    console.log(`${s.order}. ${s.branch}${s.pr ? ` (#${s.pr})` : ""}  ${s.reason}`);
    if (s.cwd) console.log(`   cd ${s.cwd.replace(process.env.HOME ?? "~", "~")}`);
    console.log(`   ${s.rebase.join(" ")}`);
    console.log(`   git push --force-with-lease origin ${s.branch}`);
    if (s.retarget) console.log(`   ${s.retarget.join(" ")}`);
  }
  console.log("");
  console.log(`halt: ${payload.halt}`);
}

async function currentBranch(root: string): Promise<string> {
  const out = await gitOrNull(["rev-parse", "--abbrev-ref", "HEAD"], root);
  if (!out || out.trim() === "HEAD") die("detached HEAD and no --branch given.");
  return out.trim();
}

/* ------------------------------------------------------------------ main ---- */

function emit(payload: unknown): void {
  console.log(JSON.stringify(payload, null, 2));
}

function die(message: string): never {
  console.error(`Stack.ts: ${message}`);
  process.exit(1);
}

const USAGE = `Stack.ts - PR-graph plumbing for stacked pull requests (READ-ONLY)

Usage: bun Stack.ts <subcommand> [options]

Subcommands:
  graph            Full PR graph as JSON (nodes, parents, children, depth, drift)
  chain            Render the chain as a tree
  status           Render the chain with per-slice drift against its own parent
  base             Print the integration base: the graph root, not a majority vote
  parent           Print a branch's parent (its PR base), or the integration base
  children         Print a branch's direct children
  restack-plan     Emit the ordered rebase + retarget steps. Never executes them.

Options:
  --repo <path>    Repository to inspect (default: cwd)
  --slug <o/r>     GitHub slug override (default: gh repo view)
  --branch <name>  Target branch (default: current branch)
  --onto <ref>     restack-plan: what the branch's parent becomes
  --base <ref>     Override the integration base
  --json           JSON output (always on for graph)

Examples:
  bun Stack.ts chain                                  # tree of the whole PR graph
  bun Stack.ts status                                 # same, plus drift per slice
  bun Stack.ts base --json                            # integration base + how it was found
  bun Stack.ts children --branch feat/slice-3         # empty output means safe to squash/delete
  bun Stack.ts restack-plan --branch feat/slice-3     # its parent moved: fix the subtree
  bun Stack.ts restack-plan --branch feat/slice-3 --onto dev   # reparent it (e.g. parent landed)
`;

function parseArgs(argv: string[]): Args {
  const args: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--local") args.local = true;
    else if (a === "--repo") args.repo = argv[++i];
    else if (a === "--slug") args.slug = argv[++i];
    else if (a === "--branch") args.branch = argv[++i];
    else if (a === "--onto") args.onto = argv[++i];
    else if (a === "--base") args.base = argv[++i];
    else if (a === "-h" || a === "--help") { console.log(USAGE); process.exit(0); }
    else if (a.startsWith("--")) die(`unknown option: ${a}`);
    else args._.push(a);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sub = args._[0];
  if (!sub) { console.log(USAGE); process.exit(0); }

  const root = await repoRoot(args.repo ?? process.cwd());

  switch (sub) {
    case "graph": return cmdGraph(root, args);
    case "chain": return cmdChain(root, args);
    case "status": return cmdStatus(root, args);
    case "base": return cmdBase(root, args);
    case "parent": return cmdParent(root, args);
    case "children": return cmdChildren(root, args);
    case "restack-plan": return cmdRestackPlan(root, args);
    default: die(`unknown subcommand: ${sub}\n\n${USAGE}`);
  }
}

main().catch((e) => die(e?.message ?? String(e)));
