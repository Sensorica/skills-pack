#!/usr/bin/env bun
/**
 * IssuesBoard.ts - files the plan the Issues Niceboard exports (plan.json) as GitHub issues.
 * Workflow: ../Workflows/IssuesBoard.md.
 *
 *   bun IssuesBoard.ts apply <plan.json> --dry-run   read GitHub, print every write, record a receipt; writes nothing
 *   bun IssuesBoard.ts apply <plan.json>             the writes, only after a dry run of these exact bytes passed
 *
 * The plan is the whole authority. A key the format does not know, a dependency on an issue the plan does
 * not file, a milestone the repository does not have: each refuses the plan before anything is written.
 * Issues are filed in the plan's order (dependency order), so every "Depends on #N" line names an issue
 * that already exists. Each goes under the plan's parent as a sub-issue, and onto the board as Ready
 * (verdict create) or Backlog (verdict later).
 *
 * Two files sit beside the plan. `<plan>.dryrun.json` holds the digest of the bytes the dry run read; a
 * real run refuses any other bytes. `<plan>.applied.json` records each write as it lands, so a run cut
 * short resumes where it stopped and never files an issue twice.
 *
 * Shell safety: execFile with argument arrays only (Gh.ts), never string interpolation.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gh, setStatus, type Runner } from "./Gh.ts";

export type Verdict = "create" | "later";
export interface PlanIssue {
  id: string;
  title: string;
  body: string;
  epic: string | null;
  kind: string | null;
  size: string | null;
  milestone: string | null;
  depends_on: string[];
  verdict: Verdict;
  reworded: boolean;
}
export interface Plan {
  repo: string;
  board: number | null;
  parent: number | null;
  issues: PlanIssue[];
}
/** What has landed for each issue id: its number, and whether the sub-issue link and the board status are done.
 * `number: null` marks a create that was sent and never confirmed: GitHub may hold the issue, so a rerun stops. */
export interface Applied {
  digest: string;
  issues: Record<string, { number: number | null; linked: boolean; status: boolean }>;
}

const TOP_KEYS = ["repo", "board", "parent", "issues"];
const ISSUE_KEYS = ["id", "title", "body", "epic", "kind", "size", "milestone", "depends_on", "verdict", "reworded"];
const STATUS: Record<Verdict, "Ready" | "Backlog"> = { create: "Ready", later: "Backlog" };

export class PlanError extends Error {}

export const digest = (bytes: string): string => createHash("sha256").update(bytes).digest("hex");

/** The issues board's own id rule (Niceboard issues/parse.ts): a letter, then letters, digits, _ or inner hyphens. */
const ID = /^[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const optText = (v: unknown): v is string | null => v === null || typeof v === "string";

/** Reads plan.json strictly: every refusal names the field, and nothing the format does not define gets through. */
export function parsePlan(text: string): Plan {
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { throw new PlanError(`plan.json is not JSON: ${(e as Error).message}`); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PlanError("plan.json must be an object");
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) throw new PlanError(`unknown key "${k}": the plan names only ${TOP_KEYS.join(", ")}`);
  if (typeof raw.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(raw.repo)) throw new PlanError(`repo must be owner/name (got ${JSON.stringify(raw.repo)})`);
  if (raw.board !== null && raw.board !== undefined && !isInt(raw.board)) throw new PlanError(`board must be a project number or null`);
  if (raw.parent !== null && raw.parent !== undefined && !isInt(raw.parent)) throw new PlanError(`parent must be an issue number or null`);
  if (!Array.isArray(raw.issues) || raw.issues.length === 0) throw new PlanError("issues must be a non-empty list: a plan that files nothing has nothing to apply");
  const seen = new Set<string>();
  const issues = raw.issues.map((i: any, n: number): PlanIssue => {
    const at = `issues[${n}]${typeof i?.id === "string" ? ` (${i.id})` : ""}`;
    if (!i || typeof i !== "object" || Array.isArray(i)) throw new PlanError(`${at} must be an object`);
    for (const k of Object.keys(i)) if (!ISSUE_KEYS.includes(k)) throw new PlanError(`${at}: unknown key "${k}"`);
    if (typeof i.id !== "string" || !ID.test(i.id)) throw new PlanError(`${at}: id must be a letter, then letters, digits, _ or inner hyphens (got ${JSON.stringify(i.id)})`);
    if (seen.has(i.id)) throw new PlanError(`${at}: id ${i.id} appears twice`);
    if (typeof i.title !== "string" || !i.title.trim()) throw new PlanError(`${at}: title is required`);
    if (typeof i.body !== "string" || !i.body.trim()) throw new PlanError(`${at}: body is required`);
    if (i.verdict !== "create" && i.verdict !== "later") throw new PlanError(`${at}: verdict must be create or later (got ${JSON.stringify(i.verdict)})`);
    if (i.reworded !== undefined && typeof i.reworded !== "boolean") throw new PlanError(`${at}: reworded must be true or false`);
    for (const k of ["epic", "kind", "size", "milestone"]) if (i[k] !== undefined && !optText(i[k])) throw new PlanError(`${at}: ${k} must be text or null`);
    const deps = i.depends_on ?? [];
    if (!Array.isArray(deps) || !deps.every((d: unknown) => typeof d === "string")) throw new PlanError(`${at}: depends_on must be a list of issue ids`);
    // the order is the filing order: a dependency must be filed first, which also makes a cycle impossible
    for (const d of deps) if (!seen.has(d)) throw new PlanError(raw.issues.some((x: any) => x?.id === d) ? `${at} depends on ${d}, which the plan files after it` : `${at} depends on ${d}, which the plan does not file`);
    seen.add(i.id);
    return { id: i.id, title: i.title.trim(), body: i.body, epic: i.epic ?? null, kind: i.kind ?? null, size: i.size ?? null, milestone: i.milestone?.trim() || null, depends_on: deps, verdict: i.verdict, reworded: i.reworded === true };
  });
  return { repo: raw.repo, board: raw.board ?? null, parent: raw.parent ?? null, issues };
}

/** The body as filed: the plan's body, then one line naming the issues it waits on. */
export function bodyOf(issue: PlanIssue, numbers: Record<string, number>): string {
  const deps = issue.depends_on.map((d) => numbers[d]);
  if (deps.some((n) => !n)) throw new PlanError(`${issue.id}: a dependency has no issue number yet`);
  return issue.body.trimEnd() + (deps.length ? `\n\nDepends on ${deps.map((n) => `#${n}`).join(", ")}.` : "") + "\n";
}

/** The writes a run would make, in order, as lines a person reads before saying yes. */
export function describe(plan: Plan, applied?: Applied): string[] {
  const done = applied?.issues ?? {};
  const out: string[] = [];
  for (const i of plan.issues) {
    const d = done[i.id];
    const deps = i.depends_on.length ? `, depends on ${i.depends_on.join(", ")}` : "";
    out.push(d ? (d.number === null ? `${i.id}: sent once and never confirmed; find it on GitHub and record it before the real run` : `${i.id}: already filed as #${d.number}`) : `${i.id}: create "${i.title}"${i.milestone ? ` in milestone ${i.milestone}` : ""}${deps}${i.reworded ? " (your wording)" : ""}`);
    if (plan.parent && !d?.linked) out.push(`${i.id}: sub-issue of #${plan.parent}`);
    if (plan.board && !d?.status) out.push(`${i.id}: board ${plan.board} -> ${STATUS[i.verdict]}`);
  }
  return out;
}

/** Read-only checks against GitHub: the repository, the parent, every milestone the plan names. */
export async function preflight(plan: Plan, run: Runner): Promise<string[]> {
  const problems: string[] = [];
  try { await run(["repo", "view", plan.repo, "--json", "name"]); } catch { return [`repository ${plan.repo} is not reachable with this gh login`]; }
  if (plan.parent) {
    try {
      const p = JSON.parse(await run(["issue", "view", String(plan.parent), "--repo", plan.repo, "--json", "state"]));
      if (p.state !== "OPEN") problems.push(`parent #${plan.parent} is ${String(p.state).toLowerCase()}`);
    } catch { problems.push(`parent #${plan.parent} does not exist in ${plan.repo}`); }
  }
  const wanted = [...new Set(plan.issues.map((i) => i.milestone).filter((m): m is string => !!m))];
  if (wanted.length) {
    const have = new Set((await run(["api", `repos/${plan.repo}/milestones?state=all&per_page=100`, "--paginate", "--jq", ".[].title"])).split("\n").map((s) => s.trim()).filter(Boolean));
    for (const m of wanted) if (!have.has(m)) problems.push(`milestone "${m}" does not exist in ${plan.repo}`);
  }
  return problems;
}

const receiptPath = (planPath: string) => `${planPath}.dryrun.json`;
const appliedPath = (planPath: string) => `${planPath}.applied.json`;

function readApplied(planPath: string, d: string): Applied {
  const p = appliedPath(planPath);
  if (!existsSync(p)) return { digest: d, issues: {} };
  const a = JSON.parse(readFileSync(p, "utf8")) as Applied;
  if (a.digest !== d) throw new PlanError(`${p} records a run of different plan bytes: a plan changed after it was partly filed is a new plan, so move that file aside on purpose`);
  return a;
}

/** The dry run: everything but the writes. Records the digest a real run will require. */
export async function dryRun(planPath: string, run: Runner = gh): Promise<string[]> {
  const bytes = readFileSync(planPath, "utf8");
  const plan = parsePlan(bytes);
  const d = digest(bytes);
  const applied = readApplied(planPath, d);
  const problems = await preflight(plan, run);
  if (problems.length) throw new PlanError(`the dry run fails:\n- ${problems.join("\n- ")}`);
  const lines = describe(plan, applied);
  writeFileSync(receiptPath(planPath), JSON.stringify({ digest: d, at: new Date().toISOString(), writes: lines }, null, 2) + "\n");
  return lines;
}

/** The real run. Refuses unless a dry run passed on these exact bytes; records each write the moment it lands. */
export async function apply(planPath: string, run: Runner = gh, log: (s: string) => void = (s) => process.stdout.write(s + "\n")): Promise<Applied> {
  const bytes = readFileSync(planPath, "utf8");
  const plan = parsePlan(bytes);
  const d = digest(bytes);
  const rp = receiptPath(planPath);
  if (!existsSync(rp)) throw new PlanError(`no dry run for ${planPath}: run apply --dry-run first and read what it would write`);
  if (JSON.parse(readFileSync(rp, "utf8")).digest !== d) throw new PlanError(`the plan changed since its dry run: run apply --dry-run again`);
  const applied = readApplied(planPath, d);
  const problems = await preflight(plan, run);
  if (problems.length) throw new PlanError(`preflight fails, nothing written:\n- ${problems.join("\n- ")}`);
  const save = () => writeFileSync(appliedPath(planPath), JSON.stringify(applied, null, 2) + "\n");
  const numbers = () => Object.fromEntries(Object.entries(applied.issues).map(([id, a]) => [id, a.number ?? 0]));
  const tmp = mkdtempSync(join(tmpdir(), "issuesboard-"));
  const owner = plan.repo.split("/")[0]!;

  try {
  for (const [k, i] of plan.issues.entries()) {
    let a = applied.issues[i.id];
    if (a && a.number === null) throw new PlanError(`${i.id}: a create was sent and never confirmed, so GitHub may already hold it; look for "${i.title}" in ${plan.repo}, then set its number in ${appliedPath(planPath)} (or remove the entry if it is not there) and run again`);
    if (!a) {
      // named by position, never by id: the file name is ours, whatever the plan says
      const file = join(tmp, `issue-${k}.md`);
      writeFileSync(file, bodyOf(i, numbers()));
      const args = ["issue", "create", "--repo", plan.repo, "--title", i.title, "--body-file", file];
      if (i.milestone) args.push("--milestone", i.milestone);
      // recorded before the call: if gh fails after GitHub acted, a rerun stops instead of filing it twice
      a = applied.issues[i.id] = { number: null, linked: false, status: false };
      save();
      const url = (await run(args)).trim();
      const m = /\/issues\/(\d+)$/.exec(url);
      const n = m ? Number(m[1]) : NaN;
      if (!isInt(n)) throw new PlanError(`${i.id}: gh answered ${JSON.stringify(url)}, not an issue URL; stopped, ${appliedPath(planPath)} marks it unconfirmed`);
      a.number = n;
      save();
      log(`${i.id}: created ${url}`);
    }
    if (plan.parent && !a.linked) {
      const id = JSON.parse(await run(["api", `repos/${plan.repo}/issues/${a.number}`])).id;
      await run(["api", "-X", "POST", `repos/${plan.repo}/issues/${plan.parent}/sub_issues`, "-F", `sub_issue_id=${id}`]);
      a.linked = true;
      save();
      log(`${i.id}: #${a.number} under #${plan.parent}`);
    }
    if (plan.board && !a.status) {
      await setStatus(run, plan.repo, a.number!, STATUS[i.verdict], { owner, number: plan.board });
      a.status = true;
      save();
      log(`${i.id}: #${a.number} -> ${STATUS[i.verdict]}`);
    }
  }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return applied;
}

async function main(argv: string[]): Promise<void> {
  const [cmd, planPath, ...rest] = argv;
  if (cmd !== "apply" || !planPath) {
    process.stdout.write("usage: bun IssuesBoard.ts apply <plan.json> [--dry-run]\n");
    process.exit(cmd ? 2 : 0);
  }
  const unknown = rest.filter((a) => a !== "--dry-run");
  if (unknown.length) throw new PlanError(`unknown argument ${unknown.join(" ")}`);
  if (rest.includes("--dry-run")) {
    const lines = await dryRun(planPath);
    process.stdout.write(`dry run passed, nothing written to GitHub. A real run would make these writes:\n${lines.map((l) => `  ${l}`).join("\n")}\n`);
  } else {
    const a = await apply(planPath);
    process.stdout.write(`done: ${Object.keys(a.issues).length} issues filed\n`);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`IssuesBoard: ${(e as Error).message}\n`);
    process.exit(1);
  });
}
