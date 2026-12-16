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
 * The plan may also change what exists, and a real run applies it in this order: milestone renames first (an
 * issue filed next may name the new title), then the new issues, then the edits to existing issues (title, body,
 * labels, assignees, milestone, a comment, a close), then the project board (add, set a field, archive), and the
 * transfers last, since a transfer changes the issue's URL; the new number is recorded and printed beside the old.
 * The dry run reads the current state of each and prints every write as before and after.
 *
 * One plan may span several repositories that share the one project board named by `board`: an issue or an edit
 * with its own `repo` is read and written in that repository (milestone, labels, assignees, the issue number), a
 * dependency across repositories is written `Depends on owner/name#N`, and every issue lands on the board whatever
 * its repository. An item with no `repo` is in the plan's `repo`. A milestone is looked up in the item's own
 * repository, and a plan that names one the repository lacks is refused.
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
import { type FieldDesc, fieldProblem, gh, projectFields, setField, setStatus, type Runner } from "./Gh.ts";

export type Verdict = "create" | "later";
export interface PlanIssue {
  id: string;
  /** owner/name the issue is filed in when it is not the plan's `repo`; absent means the plan's */
  repo?: string;
  title: string;
  body: string;
  epic: string | null;
  kind: string | null;
  size: string | null;
  milestone: string | null;
  /** GitHub logins the issue is created with; empty when the plan names none */
  assignees: string[];
  depends_on: string[];
  verdict: Verdict;
  reworded: boolean;
}
export interface PlanMilestone { id: string; milestone: string; title: string | null; description: string | null; reworded: boolean }
export type CloseReason = "completed" | "not planned";
/** A change to an existing issue. An absent field changes nothing; `milestone: null` clears the milestone. */
export interface PlanEdit {
  id: string; issue: number;
  /** owner/name the issue is read and changed in when it is not the plan's `repo`; absent means the plan's */
  repo?: string;
  title?: string; body?: string; append?: string; replace: { from: string; to: string }[];
  labels_add: string[]; labels_remove: string[]; assignees_add: string[]; assignees_remove: string[];
  milestone?: string | null; transfer?: string; close?: CloseReason; close_comment?: string; comment?: string;
  reworded: boolean;
}
export interface PlanProjectOp { id: string; op: "add" | "set" | "archive"; issue?: number; pull?: number; set: Record<string, string> }
/** A plan with the repository of every issue and edit made explicit: what every step below works on. */
export type ResolvedPlan = Omit<Plan, "issues" | "edits"> & { issues: (PlanIssue & { repo: string })[]; edits: (PlanEdit & { repo: string })[] };
export function resolve(plan: Plan | ResolvedPlan): ResolvedPlan {
  return { ...plan, issues: plan.issues.map((i) => ({ ...i, repo: i.repo ?? plan.repo })), edits: plan.edits.map((e) => ({ ...e, repo: e.repo ?? plan.repo })) };
}
export interface Plan {
  repo: string;
  board: number | null;
  parent: number | null;
  issues: PlanIssue[];
  milestones: PlanMilestone[];
  edits: PlanEdit[];
  project: PlanProjectOp[];
}
/** Where a write that is not idempotent stands: sent and never confirmed, or done. */
type Step = "sent" | "done";
export interface AppliedEdit { edited?: boolean; comment?: Step; close?: Step;
  /** the issue's digest after this apply's own last write to it: what the next step expects to find */
  seen?: string; transfer?: { state: "sent" } | { state: "done"; repo: string; number: number; url: string } }
/** What has landed for each issue id: its number, and whether the sub-issue link and the board status are done.
 * `number: null` marks a create that was sent and never confirmed: GitHub may hold the issue, so a rerun stops. */
export interface Applied {
  digest: string;
  issues: Record<string, { number: number | null; linked: boolean; status: boolean }>;
  milestones?: Record<string, true>;
  edits?: Record<string, AppliedEdit>;
  project?: Record<string, true>;
}

const TOP_KEYS = ["repo", "board", "parent", "issues", "milestones", "edits", "project"];
const MILESTONE_KEYS = ["id", "milestone", "title", "description", "reworded"];
const EDIT_KEYS = ["id", "issue", "repo", "title", "body", "append", "replace", "labels_add", "labels_remove", "assignees_add", "assignees_remove", "milestone", "transfer", "close", "close_comment", "comment", "reworded"];
const PROJECT_KEYS = ["id", "op", "issue", "pull", "set"];
/** owner/name, each segment GitHub's characters, none starting with a hyphen, none `.` or `..` */
export const isRepo = (s: unknown): s is string => typeof s === "string" && s.split("/").length === 2 && s.split("/").every((p) => /^[\w.-]+$/.test(p) && !p.startsWith("-") && p !== "." && p !== "..");
/** A dry run older than this no longer stands for what GitHub holds: the real run asks for a new one. */
export const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const ISSUE_KEYS = ["id", "repo", "title", "body", "epic", "kind", "size", "milestone", "assignees", "depends_on", "verdict", "reworded"];
const STATUS: Record<Verdict, "Ready" | "Backlog"> = { create: "Ready", later: "Backlog" };

export class PlanError extends Error {}

export const digest = (bytes: string): string => createHash("sha256").update(bytes).digest("hex");

/** The issues board's own id rule (Niceboard issues/parse.ts): a letter, then letters, digits, _ or inner hyphens. */
const ID = /^[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** An issue as a person writes it: the bare `#n` in the plan's own repository, `owner/name#n` in another. */
const refIn = (repo: string, home: string, n: number | string) => (sameRepo(repo, home) ? `#${n}` : `${repo}#${n}`);
const optText = (v: unknown): v is string | null => v === null || typeof v === "string";

/** Reads plan.json strictly: every refusal names the field, and nothing the format does not define gets through. */
export function parsePlan(text: string): Plan {
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { throw new PlanError(`plan.json is not JSON: ${(e as Error).message}`); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PlanError("plan.json must be an object");
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) throw new PlanError(`unknown key "${k}": the plan names only ${TOP_KEYS.join(", ")}`);
  if (!isRepo(raw.repo)) throw new PlanError(`repo must be owner/name (got ${JSON.stringify(raw.repo)})`);
  if (raw.board !== null && raw.board !== undefined && !isInt(raw.board)) throw new PlanError(`board must be a project number or null`);
  if (raw.parent !== null && raw.parent !== undefined && !isInt(raw.parent)) throw new PlanError(`parent must be an issue number or null`);
  if (!Array.isArray(raw.issues)) throw new PlanError("issues must be a list");
  for (const k of ["milestones", "edits", "project"]) if (raw[k] !== undefined && !Array.isArray(raw[k])) throw new PlanError(`${k} must be a list`);
  if (!raw.issues.length && !raw.milestones?.length && !raw.edits?.length && !raw.project?.length) throw new PlanError("the plan files nothing and changes nothing: it has nothing to apply");
  const seen = new Set<string>();
  const list = (at: string, v: unknown, what: string, re?: RegExp): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim() && (!re || re.test(x)))) throw new PlanError(`${at}: ${what} must be a list of ${re ? "logins" : "names"}`);
    return v.map((x) => x.trim());
  };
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
    const assignees = list(at, i.assignees, "assignees", LOGIN);
    if (i.repo !== undefined && !isRepo(i.repo)) throw new PlanError(`${at}: repo must be owner/name (got ${JSON.stringify(i.repo)})`);
    seen.add(i.id);
    return { id: i.id, ...(i.repo && !sameRepo(i.repo, raw.repo) ? { repo: i.repo } : {}), title: i.title.trim(), body: i.body, epic: i.epic ?? null, kind: i.kind ?? null, size: i.size ?? null, milestone: i.milestone?.trim() || null, assignees, depends_on: deps, verdict: i.verdict, reworded: i.reworded === true };
  });
  const ids = new Set(seen);
  const fresh = (at: string, id: unknown) => {
    if (typeof id !== "string" || !ID.test(id)) throw new PlanError(`${at}: id must be a letter, then letters, digits, _ or inner hyphens (got ${JSON.stringify(id)})`);
    if (ids.has(id)) throw new PlanError(`${at}: id ${id} appears twice`);
    ids.add(id);
    return id;
  };
  const keys = (at: string, o: any, allowed: string[]) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) throw new PlanError(`${at} must be an object`);
    for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new PlanError(`${at}: unknown key "${k}"`);
  };
  const reworded = (at: string, v: unknown) => { if (v !== undefined && typeof v !== "boolean") throw new PlanError(`${at}: reworded must be true or false`); return v === true; };
  const milestones = (raw.milestones ?? []).map((m: any, n: number): PlanMilestone => {
    const at = `milestones[${n}]${typeof m?.id === "string" ? ` (${m.id})` : ""}`;
    keys(at, m, MILESTONE_KEYS);
    const id = fresh(at, m.id);
    if (typeof m.milestone !== "string" || !m.milestone.trim()) throw new PlanError(`${at}: milestone is required, the title it has today`);
    for (const k of ["title", "description"]) if (m[k] !== undefined && m[k] !== null && typeof m[k] !== "string") throw new PlanError(`${at}: ${k} must be text`);
    if (typeof m.title === "string" && !m.title.trim()) throw new PlanError(`${at}: title cannot be empty`);
    if (typeof m.title !== "string" && typeof m.description !== "string") throw new PlanError(`${at}: a milestone change needs a title or a description`);
    return { id, milestone: m.milestone.trim(), title: typeof m.title === "string" ? m.title.trim() : null, description: typeof m.description === "string" ? m.description : null, reworded: reworded(at, m.reworded) };
  });
  const edited = new Map<string, string>();
  const edits = (raw.edits ?? []).map((e: any, n: number): PlanEdit => {
    const at = `edits[${n}]${typeof e?.id === "string" ? ` (${e.id})` : ""}`;
    keys(at, e, EDIT_KEYS);
    const id = fresh(at, e.id);
    if (!isInt(e.issue)) throw new PlanError(`${at}: issue must be an issue number`);
    if (e.repo !== undefined && !isRepo(e.repo)) throw new PlanError(`${at}: repo must be owner/name (got ${JSON.stringify(e.repo)})`);
    const home = (e.repo ?? raw.repo) as string;
    const at2 = `${home.toLowerCase()}#${e.issue}`;
    if (edited.has(at2)) throw new PlanError(`${at}: issue ${refIn(home, raw.repo, e.issue)} is already changed by ${edited.get(at2)}`);
    edited.set(at2, id);
    for (const k of ["title", "body", "append", "close_comment", "comment"]) if (e[k] !== undefined && (typeof e[k] !== "string" || !e[k].trim())) throw new PlanError(`${at}: ${k} must be non-empty text`);
    const replace = e.replace ?? [];
    if (!Array.isArray(replace) || !replace.every((r: any) => r && typeof r === "object" && !Array.isArray(r) && Object.keys(r).every((k) => k === "from" || k === "to") && typeof r.from === "string" && r.from.length > 0 && typeof r.to === "string")) throw new PlanError(`${at}: replace must be a list of {from, to}, from non-empty`);
    if (e.body !== undefined && (e.append !== undefined || replace.length)) throw new PlanError(`${at}: body replaces the whole text, so it goes alone`);
    if (e.milestone !== undefined && e.milestone !== null && (typeof e.milestone !== "string" || !e.milestone.trim())) throw new PlanError(`${at}: milestone must be a title, or null to clear it`);
    if (e.transfer !== undefined && (!isRepo(e.transfer) || e.transfer.toLowerCase() === home.toLowerCase())) throw new PlanError(`${at}: transfer must name another repository as owner/name`);
    if (e.close !== undefined && e.close !== "completed" && e.close !== "not planned") throw new PlanError(`${at}: close must be completed or not planned`);
    if (e.close_comment !== undefined && e.close === undefined) throw new PlanError(`${at}: close_comment needs close`);
    if (e.close !== undefined && e.transfer !== undefined) throw new PlanError(`${at}: an issue is either transferred or closed, not both`);
    const out: PlanEdit = {
      id, issue: e.issue, ...(sameRepo(home, raw.repo) ? {} : { repo: home }), replace: replace.map((r: any) => ({ from: r.from, to: r.to })),
      labels_add: list(at, e.labels_add, "labels_add"), labels_remove: list(at, e.labels_remove, "labels_remove"),
      assignees_add: list(at, e.assignees_add, "assignees_add", LOGIN), assignees_remove: list(at, e.assignees_remove, "assignees_remove", LOGIN),
      reworded: reworded(at, e.reworded),
    };
    for (const k of ["title", "body", "append", "transfer", "close", "close_comment", "comment"] as const) if (e[k] !== undefined) (out as any)[k] = k === "title" ? e[k].trim() : e[k];
    if (e.milestone !== undefined) out.milestone = e.milestone === null ? null : e.milestone.trim();
    const writes = out.title !== undefined || out.body !== undefined || out.append !== undefined || out.replace.length || out.labels_add.length || out.labels_remove.length || out.assignees_add.length || out.assignees_remove.length || out.milestone !== undefined || out.transfer || out.close || out.comment;
    if (!writes) throw new PlanError(`${at}: an edit that changes nothing has nothing to apply`);
    return out;
  });
  const project = (raw.project ?? []).map((o: any, n: number): PlanProjectOp => {
    const at = `project[${n}]${typeof o?.id === "string" ? ` (${o.id})` : ""}`;
    keys(at, o, PROJECT_KEYS);
    const id = fresh(at, o.id);
    if (!["add", "set", "archive"].includes(o.op)) throw new PlanError(`${at}: op must be add, set or archive`);
    if ((o.issue === undefined) === (o.pull === undefined)) throw new PlanError(`${at}: name exactly one item, issue or pull`);
    if (!isInt(o.issue ?? o.pull)) throw new PlanError(`${at}: ${o.issue !== undefined ? "issue" : "pull"} must be a number`);
    const set = o.set ?? {};
    if (typeof set !== "object" || Array.isArray(set) || !Object.values(set).every((v) => typeof v === "string")) throw new PlanError(`${at}: set must map field names to text`);
    if (o.op === "set" && !Object.keys(set).length) throw new PlanError(`${at}: op set needs set`);
    if (o.op === "archive" && Object.keys(set).length) throw new PlanError(`${at}: an archived item takes no field values`);
    return { id, op: o.op, ...(o.issue !== undefined ? { issue: o.issue } : { pull: o.pull }), set: { ...set } };
  });
  if (project.length && (raw.board === null || raw.board === undefined)) throw new PlanError("project changes need board, the project number");
  return { repo: raw.repo, board: raw.board ?? null, parent: raw.parent ?? null, issues, milestones, edits, project };
}

/** The same body arithmetic the board shows (Niceboard issues/diff.js): a whole body replaces the text; otherwise
 * each `from` must occur exactly once and is replaced, then `append` follows after a blank line. */
export function bodyAfter(current: string, e: Pick<PlanEdit, "body" | "append" | "replace">): { body: string; missing: string[]; twice: string[] } {
  if (e.body !== undefined) return { body: e.body, missing: [], twice: [] };
  let body = current;
  const missing: string[] = [], twice: string[] = [];
  for (const r of e.replace) {
    const n = body.split(r.from).length - 1;
    if (n === 0) missing.push(r.from);
    else if (n > 1) twice.push(r.from);
    else body = body.replace(r.from, () => r.to);
  }
  if (e.append?.trim()) body = body.replace(/\s+$/, "") + (body.trim() ? "\n\n" : "") + e.append.trim() + "\n";
  return { body, missing, twice };
}

/** A line diff (longest common subsequence), the changed lines with one line of context, for the dry run. */
export function diffLines(a: string, b: string, context = 1): string[] {
  const A = a.replace(/\r\n/g, "\n").split("\n"), B = b.replace(/\r\n/g, "\n").split("\n");
  const n = A.length, m = B.length;
  const d: { t: string; s: string }[] = [];
  if (n * m > 4e6) { for (const s of A) d.push({ t: "-", s }); for (const s of B) d.push({ t: "+", s }); }
  else {
    const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = A[i] === B[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { d.push({ t: " ", s: A[i]! }); i++; j++; }
      else if (L[i + 1]![j]! >= L[i]![j + 1]!) d.push({ t: "-", s: A[i++]! });
      else d.push({ t: "+", s: B[j++]! });
    }
    while (i < n) d.push({ t: "-", s: A[i++]! });
    while (j < m) d.push({ t: "+", s: B[j++]! });
  }
  const keep = d.map((x, k) => d.slice(Math.max(0, k - context), k + context + 1).some((y) => y.t !== " "));
  const out: string[] = [];
  let gap = false;
  d.forEach((x, k) => { if (keep[k]) { if (gap && out.length) out.push("…"); gap = false; out.push(`${x.t} ${x.s}`); } else gap = true; });
  return out;
}

/** The body as filed: the plan's body, then one line naming the issues it waits on. */
export function bodyOf(issue: PlanIssue, numbers: Record<string, number>, repos: Record<string, string> = {}): string {
  const deps = issue.depends_on.map((d) => numbers[d]);
  if (deps.some((n) => !n)) throw new PlanError(`${issue.id}: a dependency has no issue number yet`);
  // a dependency in another repository is named with it (`owner/name#N`), one in this issue's own repository stays `#N`
  const own = issue.repo ?? repos[issue.id];
  const refs = issue.depends_on.map((d, k) => (repos[d] && own ? refIn(repos[d]!, own, deps[k]!) : `#${deps[k]}`));
  return issue.body.trimEnd() + (refs.length ? `\n\nDepends on ${refs.join(", ")}.` : "") + "\n";
}

/** What the forge holds today for everything the plan changes, read by the dry run and again by the real run. */
export interface RepoNow {
  milestones: { number: number | null; title: string; description: string }[];
  issues: Record<number, { title: string; body: string; state: string; labels: string[]; assignees: string[]; milestone: { number: number; title: string } | null; url: string; repo: string; pull: boolean } | null>;
  labels: string[] | null;
}
/** What the plan's own repository holds (the fields of `RepoNow`), and `others` the same for each other repository the plan names, keyed in lower case. */
export interface Now extends RepoNow {
  others: Record<string, RepoNow>;
  project: { projectId: string; fields: FieldDesc[]; items: { id: string; number: number | null; repo: string | null; fields: Record<string, string> }[] } | null;
}

/** The milestone title each title names once the plan's renames ran: a renamed milestone answers to its new title.
 * The renames are the plan's own repository's: an item in another repository names that repository's milestones as they are. */
function renamed(plan: Pick<Plan, "repo" | "milestones">, repo: string = plan.repo): Map<string, string> {
  return sameRepo(repo, plan.repo) ? new Map(plan.milestones.filter((m) => m.title).map((m) => [m.milestone, m.title!])) : new Map();
}

/** What was read of one repository: the plan's own (the fields of `now` itself) or another's, created empty on first use. */
export function nowOf(now: Now, plan: Pick<Plan, "repo">, repo: string): RepoNow {
  return sameRepo(repo, plan.repo) ? now : (now.others[repo.toLowerCase()] ??= { milestones: [], issues: {}, labels: null });
}

/** Every repository the plan names, the plan's own first, each once. */
export function reposOf(plan: ResolvedPlan): string[] {
  const out = [plan.repo];
  for (const x of [...plan.issues, ...plan.edits]) if (!out.some((r) => sameRepo(r, x.repo))) out.push(x.repo);
  return out;
}

const quote = (s: string) => JSON.stringify(s);
const block = (s: string) => s.replace(/\s+$/, "").split("\n").map((l) => `      | ${l}`);
const listOr = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
const after = (now: string[], add: string[], rem: string[]) => [...now.filter((x) => !rem.includes(x)), ...add.filter((x) => !now.includes(x))];
const itemLabel = (o: PlanProjectOp) => (o.pull ? `PR #${o.pull}` : `issue #${o.issue}`);

/** The writes a run would make, in order, as lines a person reads before saying yes. With `now`, each change shows
 * what is there today beside what it writes. */
export function describe(planIn: Plan, applied?: Applied, now?: Now): string[] {
  const plan = resolve(planIn);
  const done = applied?.issues ?? {};
  const out: string[] = [];
  const repoOfId = Object.fromEntries(plan.issues.map((i) => [i.id, i.repo]));
  for (const m of plan.milestones) {
    if (applied?.milestones?.[m.id]) { out.push(`${m.id}: milestone "${m.milestone}" already changed`); continue; }
    const cur = now?.milestones.find((x) => x.title === m.milestone);
    out.push(`${m.id}: milestone ${quote(m.milestone)}${m.reworded ? " (your wording)" : ""}`);
    if (m.title) out.push(`  title: ${quote(m.milestone)} -> ${quote(m.title)}`);
    if (m.description !== null) out.push(`  description:`, `    before:`, ...(cur ? block(cur.description || "(empty)") : ["      (not read)"]), `    after:`, ...block(m.description || "(empty)"));
  }
  for (const i of plan.issues) {
    const d = done[i.id];
    const deps = i.depends_on.length ? `, depends on ${i.depends_on.map((x) => (sameRepo(repoOfId[x] ?? i.repo, i.repo) ? x : `${x} (${repoOfId[x]})`)).join(", ")}` : "";
    const ren = renamed(plan, i.repo);
    const ms = i.milestone && ren.has(i.milestone) ? `${i.milestone} (renamed ${ren.get(i.milestone)} first)` : i.milestone;
    out.push(d ? (d.number === null ? `${i.id}: sent once and never confirmed; find it on GitHub and record it before the real run` : `${i.id}: already filed as #${d.number}`) : `${i.id}: create "${i.title}"${sameRepo(i.repo, plan.repo) ? "" : ` in ${i.repo}`}${ms ? ` in milestone ${ms}` : ""}${i.assignees.length ? `, assigned to ${i.assignees.join(", ")}` : ""}${deps}${i.reworded ? " (your wording)" : ""}`);
    if (plan.parent && !d?.linked) out.push(`${i.id}: sub-issue of #${plan.parent}`);
    if (plan.board && !d?.status) out.push(`${i.id}: board ${plan.board} -> ${STATUS[i.verdict]}`);
  }
  for (const e of plan.edits) {
    const a = applied?.edits?.[e.id] ?? {};
    const cur = now ? nowOf(now, plan, e.repo).issues[e.issue] : undefined;
    const notRead = cur === undefined ? "(not read)" : null;
    const ren = renamed(plan, e.repo);
    out.push(`${e.id}: ${refIn(e.repo, plan.repo, e.issue)}${cur ? ` ${quote(cur.title)}` : ""}${e.reworded ? " (your wording)" : ""}`);
    if (needsEdit(e) && !a.edited) {
      if (e.title !== undefined) out.push(`  title: ${notRead ?? quote(cur?.title ?? "")} -> ${quote(e.title)}`);
      if (e.body !== undefined || e.append !== undefined || e.replace.length) {
        if (!cur) out.push(`  body: ${e.body !== undefined ? "replaced whole" : `${e.replace.length} passage(s) replaced${e.append !== undefined ? ", a section appended" : ""}`} (the current body was not read)`);
        else {
          const b = bodyAfter(cur.body, e);
          out.push(`  body:`, ...diffLines(cur.body, b.body).map((l) => `    ${l}`));
          for (const f of b.missing) out.push(`  body: NOT FOUND, left out: ${quote(f.slice(0, 100))}`);
          for (const f of b.twice) out.push(`  body: FOUND MORE THAN ONCE, left out: ${quote(f.slice(0, 100))}`);
        }
      }
      if (e.labels_add.length || e.labels_remove.length) out.push(`  labels: ${cur ? `${listOr(cur.labels)} -> ${listOr(after(cur.labels, e.labels_add, e.labels_remove))}` : `+${e.labels_add.join(", +")} -${e.labels_remove.join(", -")} (not read)`}`);
      if (e.assignees_add.length || e.assignees_remove.length) out.push(`  assignees: ${cur ? `${listOr(cur.assignees)} -> ${listOr(after(cur.assignees, e.assignees_add, e.assignees_remove))}` : `+${e.assignees_add.join(", +")} -${e.assignees_remove.join(", -")} (not read)`}`);
      if (e.milestone !== undefined) {
        const to = e.milestone === null ? "none" : ren.has(e.milestone) ? `${ren.get(e.milestone)} (renamed from ${e.milestone})` : e.milestone;
        out.push(`  milestone: ${cur ? cur.milestone?.title ?? "none" : "(not read)"} -> ${to}`);
      }
    } else if (needsEdit(e)) out.push(`  edit: already applied`);
    if (e.comment !== undefined) out.push(a.comment === "done" ? `  comment: already posted` : a.comment === "sent" ? `  comment: sent once and never confirmed; look for it on #${e.issue} and record it before the real run` : `  comment:`, ...(a.comment ? [] : block(e.comment)));
    if (e.close) out.push(a.close === "done" ? `  close: already closed` : `  close: ${cur ? cur.state : "(not read)"} -> closed (${e.close})${e.close_comment ? ", with the comment:" : ""}`, ...(a.close === "done" || !e.close_comment ? [] : block(e.close_comment)));
  }
  for (const o of plan.project) {
    if (applied?.project?.[o.id]) { out.push(`${o.id}: project ${plan.board}, ${itemLabel(o)}: already done`); continue; }
    const n = (o.issue ?? o.pull)!;
    const it = now?.project?.items.find((x) => sameItem(x, n, plan.repo));
    const on = !now?.project ? "(not read)" : it ? "on the board" : "not on the board";
    const head = `${o.id}: project ${plan.board}, ${o.op} ${itemLabel(o)}`;
    out.push(o.op === "archive" ? `${head} (${on} -> archived)` : o.op === "add" ? `${head} (${on} -> on the board)` : head);
    for (const [k, v] of Object.entries(o.set)) out.push(`  ${k}: ${now?.project ? (it?.fields[k.toLowerCase()] ?? "none") : "(not read)"} -> ${v}`);
  }
  for (const e of plan.edits.filter((x) => x.transfer)) {
    const t = applied?.edits?.[e.id]?.transfer;
    out.push(t?.state === "done" ? `${e.id}: ${refIn(e.repo, plan.repo, e.issue)} already transferred, now ${t.repo}#${t.number} (${t.url})` : t?.state === "sent" ? `${e.id}: ${refIn(e.repo, plan.repo, e.issue)} transfer sent once and never confirmed; find where it is and record it before the real run` : `${e.id}: ${refIn(e.repo, plan.repo, e.issue)} transfer ${e.repo} -> ${e.transfer} (last; the new number is recorded when it lands)`);
  }
  return out;
}

/** A board item is the plan's item only when its repository is named and is the plan's: a board spans
 * repositories, and an item with no repository could be anyone's #N. */
const sameItem = (x: { number: number | null; repo: string | null }, n: number, repo: string) => x.number === n && !!x.repo && x.repo.toLowerCase() === repo.toLowerCase();

/** Whether an edit changes the issue itself (one PATCH), as opposed to only commenting, closing or transferring. */
const needsEdit = (e: PlanEdit) => e.title !== undefined || e.body !== undefined || e.append !== undefined || e.replace.length > 0 || e.labels_add.length > 0 || e.labels_remove.length > 0 || e.assignees_add.length > 0 || e.assignees_remove.length > 0 || e.milestone !== undefined;

/** Read-only checks against GitHub, and the current state of everything the plan changes. `applied` leaves out
 * what a cut-short run already wrote, so a rerun is not refused for the changes it made itself. */
export async function inspect(planIn: Plan, run: Runner, applied?: Applied): Promise<{ problems: string[]; now: Now }> {
  const plan = resolve(planIn);
  const problems: string[] = [];
  const now: Now = { milestones: [], issues: {}, labels: null, others: {}, project: null };
  // every repository the plan names must answer before anything else is read
  for (const r of reposOf(plan)) {
    try { await run(["repo", "view", r, "--json", "name"]); } catch { return { problems: [`repository ${r} is not reachable with this gh login`], now }; }
  }
  if (plan.parent) {
    try {
      const p = JSON.parse(await run(["issue", "view", String(plan.parent), "--repo", plan.repo, "--json", "state"]));
      if (p.state !== "OPEN") problems.push(`parent #${plan.parent} is ${String(p.state).toLowerCase()}`);
    } catch { problems.push(`parent #${plan.parent} does not exist in ${plan.repo}`); }
  }
  const pendingMs = plan.milestones.filter((m) => !applied?.milestones?.[m.id]);
  // each repository's milestones are read once, and an item's milestone is looked up in the item's own repository
  for (const repo of reposOf(plan)) {
    const ren = renamed(plan, repo);
    const home = sameRepo(repo, plan.repo);
    const wanted = [...new Set([...plan.issues.filter((i) => sameRepo(i.repo, repo)).map((i) => i.milestone), ...plan.edits.filter((e) => sameRepo(e.repo, repo)).map((e) => e.milestone)].filter((m): m is string => !!m))];
    if (!wanted.length && !(home && pendingMs.length)) continue;
    const at = nowOf(now, plan, repo);
    // one JSON object a line; a plain title line is read as a title with no number
    at.milestones = (await run(["api", `repos/${repo}/milestones?state=all&per_page=100`, "--paginate", "--jq", ".[] | {number, title, description} | tojson"])).split("\n").map((s) => s.trim()).filter(Boolean)
      .map((l) => { try { const j = JSON.parse(l); return { number: j.number ?? null, title: String(j.title), description: j.description ?? "" }; } catch { return { number: null, title: l, description: "" }; } });
    const have = new Set(at.milestones.map((m) => m.title));
    const doneTitles = new Set(plan.milestones.filter((m) => applied?.milestones?.[m.id] && m.title).map((m) => m.title!));
    if (home) for (const m of pendingMs) {
      if (!have.has(m.milestone)) problems.push(`${m.id}: milestone "${m.milestone}" does not exist in ${repo}`);
      if (m.title && m.title !== m.milestone && have.has(m.title)) problems.push(`${m.id}: a milestone "${m.title}" already exists in ${repo}`);
    }
    for (const m of wanted) if (!have.has(m) && !have.has(ren.get(m) ?? "") && ![...ren.values()].includes(m) && !(home && doneTitles.has(m))) problems.push(`milestone "${m}" does not exist in ${repo}`);
  }
  // an issue already filed keeps the assignees it was created with; only a create still to come is checked
  for (const i of plan.issues) {
    if (applied?.issues?.[i.id]) continue;
    for (const u of i.assignees) {
      try { await run(["api", `repos/${i.repo}/assignees/${u}`]); } catch { problems.push(`${i.id}: ${u} cannot be assigned in ${i.repo}`); }
    }
  }
  for (const e of plan.edits) {
    const a = applied?.edits?.[e.id] ?? {};
    // a transfer that landed moved the issue: nothing of it is left to read here
    if (a.transfer?.state === "done") continue;
    const at = nowOf(now, plan, e.repo);
    const cur = await readIssue(run, e.repo, e.issue);
    at.issues[e.issue] = cur;
    if (!cur) { problems.push(`${e.id}: issue #${e.issue} does not exist in ${e.repo}`); continue; }
    if (cur.pull) problems.push(`${e.id}: #${e.issue} is a pull request; board-edits change issues`);
    if (!sameRepo(cur.repo, e.repo)) problems.push(`${e.id}: #${e.issue} now lives in ${cur.repo} (${cur.url})`);
    if (needsEdit(e) && !a.edited) {
      const b = bodyAfter(cur.body, e);
      for (const f of b.missing) problems.push(`${e.id}: #${e.issue} body has no passage ${quote(f.slice(0, 80))}`);
      for (const f of b.twice) problems.push(`${e.id}: #${e.issue} body holds the passage ${quote(f.slice(0, 80))} more than once`);
    }
    if (e.close && !a.close && cur.state !== "open") problems.push(`${e.id}: #${e.issue} is already ${cur.state}`);
    if (e.labels_add.length && !a.edited) {
      at.labels ??= JSON.parse(await run(["label", "list", "--repo", e.repo, "--json", "name", "--limit", "1000"])).map((l: any) => l.name);
      for (const l of e.labels_add) if (!at.labels!.includes(l)) problems.push(`${e.id}: label "${l}" does not exist in ${e.repo}; create it first`);
    }
    if (!a.edited) for (const u of e.assignees_add) {
      try { await run(["api", `repos/${e.repo}/assignees/${u}`]); } catch { problems.push(`${e.id}: ${u} cannot be assigned in ${e.repo}`); }
    }
    if (e.transfer && !a.transfer) {
      try { await run(["repo", "view", e.transfer, "--json", "name"]); } catch { problems.push(`${e.id}: transfer destination ${e.transfer} is not reachable with this gh login`); }
    }
  }
  const pendingOps = plan.project.filter((o) => !applied?.project?.[o.id]);
  if (pendingOps.length && plan.board) {
    const owner = plan.repo.split("/")[0]!;
    try {
      const { projectId, fields } = await projectFields(run, { owner, number: plan.board });
      const items = (JSON.parse(await run(["project", "item-list", String(plan.board), "--owner", owner, "--format", "json", "--limit", "2000"])).items ?? []).map((it: any) => {
        const f: Record<string, string> = {};
        for (const [k, v] of Object.entries(it)) if (typeof v === "string" || typeof v === "number") f[k.toLowerCase()] = String(v);
        return { id: it.id, number: it.content?.number ?? null, repo: it.content?.repository ?? null, fields: f };
      });
      now.project = { projectId, fields, items };
    } catch { problems.push(`project ${plan.board} of ${owner} is not reachable with this gh login`); }
    const added = new Set<number>();
    for (const o of pendingOps) {
      const n = (o.issue ?? o.pull)!;
      if (!now.project) break;
      const on = now.project.items.some((x) => sameItem(x, n, plan.repo));
      if (o.op === "add") {
        try { await run(["api", `repos/${plan.repo}/${o.pull ? "pulls" : "issues"}/${n}`]); } catch { problems.push(`${o.id}: ${itemLabel(o)} does not exist in ${plan.repo}`); }
        added.add(n);
      } else if (!on && !added.has(n)) problems.push(`${o.id}: ${itemLabel(o)} is not on project ${plan.board}; add it first (op add)`);
      for (const [k, v] of Object.entries(o.set)) {
        const why = fieldProblem(now.project.fields.find((f) => f.name.toLowerCase() === k.toLowerCase()), k, v);
        if (why) problems.push(`${o.id}: project ${plan.board} ${why}`);
      }
    }
  }
  return { problems, now };
}

/** The checks alone, for a caller that only needs to know whether the plan can run. */
export async function preflight(plan: Plan, run: Runner): Promise<string[]> {
  return (await inspect(plan, run)).problems;
}

/** An issue as GitHub holds it now, over REST (which follows a transfer), or null when it cannot be read. */
async function readIssue(run: Runner, repo: string, n: number): Promise<Now["issues"][number]> {
  try {
    const j = JSON.parse(await run(["api", `repos/${repo}/issues/${n}`]));
    const where = /github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+$/.exec(j.html_url ?? "")?.[1] ?? repo;
    return { title: j.title ?? "", body: j.body ?? "", state: String(j.state ?? ""), labels: (j.labels ?? []).map((l: any) => l.name), assignees: (j.assignees ?? []).map((u: any) => u.login), milestone: j.milestone ? { number: j.milestone.number, title: j.milestone.title } : null, url: j.html_url ?? "", repo: where, pull: !!j.pull_request };
  } catch { return null; }
}

/** What the reader saw of a milestone at the dry run. */
const milestoneDigest = (m: { title: string; description: string }) => digest(JSON.stringify([m.title, m.description ?? ""]));

/** What the reader saw of an issue at the dry run: a real run refuses an issue that changed since. */
// the milestone counts by number, not title: the apply's own step 1 renames milestones, which changes the title every
// issue in them shows, and that rename must not read as someone else's change to the issue (a move to another
// milestone still does, since its number changes)
const seenDigest = (c: NonNullable<Now["issues"][number]>) => digest(JSON.stringify([c.title, c.body, c.state, [...c.labels].sort(), [...c.assignees].sort(), c.milestone?.number ?? null]));

/** A dry run that found problems: the writes it would make once they are fixed, and the problems. */
export class DryRunFailure extends PlanError {
  constructor(readonly problems: string[], readonly lines: string[]) {
    super(`the dry run fails:\n- ${problems.join("\n- ")}`);
  }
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

/** The fields of `applied` a plan with changes to what exists needs, created empty when absent. */
function withOps(a: Applied, plan: Plan): Applied {
  if (plan.milestones.length) a.milestones ??= {};
  if (plan.edits.length) a.edits ??= {};
  if (plan.project.length) a.project ??= {};
  return a;
}

/** The dry run: everything but the writes. Records the digest a real run will require. */
export async function dryRun(planPath: string, run: Runner = gh): Promise<string[]> {
  const bytes = readFileSync(planPath, "utf8");
  const plan = resolve(parsePlan(bytes));
  const d = digest(bytes);
  const applied = readApplied(planPath, d);
  const { problems, now } = await inspect(plan, run, applied);
  const lines = describe(plan, applied, now);
  if (problems.length) throw new DryRunFailure(problems, lines);
  const seen = Object.fromEntries(plan.edits.flatMap((e) => { const c = nowOf(now, plan, e.repo).issues[e.issue]; return c ? [[e.id, seenDigest(c)]] : []; }));
  const seenMs = Object.fromEntries(plan.milestones.flatMap((m) => { const c = now.milestones.find((x) => x.title === m.milestone); return c ? [[m.id, milestoneDigest(c)]] : []; }));
  writeFileSync(receiptPath(planPath), JSON.stringify({ digest: d, at: new Date().toISOString(), writes: lines, ...(Object.keys(seen).length ? { seen } : {}), ...(Object.keys(seenMs).length ? { milestones: seenMs } : {}) }, null, 2) + "\n");
  return lines;
}

/** The real run. Refuses unless a dry run passed on these exact bytes; records each write the moment it lands. */
export async function apply(planPath: string, run: Runner = gh, log: (s: string) => void = (s) => process.stdout.write(s + "\n"), clock: () => number = Date.now): Promise<Applied> {
  const bytes = readFileSync(planPath, "utf8");
  const plan = resolve(parsePlan(bytes));
  const d = digest(bytes);
  const rp = receiptPath(planPath);
  if (!existsSync(rp)) throw new PlanError(`no dry run for ${planPath}: run apply --dry-run first and read what it would write`);
  const receipt = JSON.parse(readFileSync(rp, "utf8"));
  if (receipt.digest !== d) throw new PlanError(`the plan changed since its dry run: run apply --dry-run again`);
  const age = clock() - Date.parse(receipt.at);
  if (!(age <= RECEIPT_MAX_AGE_MS)) throw new PlanError(`the dry run is ${Number.isFinite(age) ? `${Math.floor(age / 3_600_000)} hours old` : "undated"}, older than 24 hours: run apply --dry-run again and read it`);
  const applied = withOps(readApplied(planPath, d), plan);
  const { problems, now } = await inspect(plan, run, applied);
  // what a step expects to find: the state the reader saw at the dry run, or the one this apply's own last write left
  const expected = (e: PlanEdit) => applied.edits?.[e.id]?.seen ?? receipt.seen?.[e.id];
  // an issue changed since the reader saw its before and after is a before nobody approved, at every step not yet done
  for (const e of plan.edits) {
    const c = nowOf(now, plan, e.repo).issues[e.issue], a = applied.edits?.[e.id] ?? {};
    const pending = (needsEdit(e) && !a.edited) || (e.comment !== undefined && a.comment !== "done") || (e.close && a.close !== "done") || (e.transfer && a.transfer?.state !== "done");
    if (c && pending && expected(e) && expected(e) !== seenDigest(c)) problems.push(`${e.id}: ${refIn(e.repo, plan.repo, e.issue)} changed on GitHub since the dry run; run apply --dry-run again and read it`);
  }
  for (const m of plan.milestones) {
    if (applied.milestones?.[m.id]) continue;
    const c = now.milestones.find((x) => x.title === m.milestone);
    if (c && receipt.milestones?.[m.id] && receipt.milestones[m.id] !== milestoneDigest(c)) problems.push(`${m.id}: milestone "${m.milestone}" changed on GitHub since the dry run; run apply --dry-run again and read it`);
  }
  if (problems.length) throw new PlanError(`preflight fails, nothing written:\n- ${problems.join("\n- ")}`);
  // read again right before an edit, a close or a transfer: nothing between the check above and the write is trusted,
  // and the edit is built from this read, so it never writes back a field someone changed in between
  const unchanged = async (e: ResolvedPlan["edits"][number], what: string) => {
    const c = await readIssue(run, e.repo, e.issue);
    if (!c || (expected(e) && expected(e) !== seenDigest(c))) throw new PlanError(`${e.id}: ${refIn(e.repo, plan.repo, e.issue)} changed on GitHub since the dry run; stopped before the ${what}, run apply --dry-run again and read it`);
    return c;
  };
  const save = () => writeFileSync(appliedPath(planPath), JSON.stringify(applied, null, 2) + "\n");
  const numbers = () => Object.fromEntries(Object.entries(applied.issues).map(([id, a]) => [id, a.number ?? 0]));
  const tmp = mkdtempSync(join(tmpdir(), "issuesboard-"));
  const owner = plan.repo.split("/")[0]!;

  try {
  // 1. milestone renames, so an issue filed next can name the new title
  for (const m of plan.milestones) {
    if (applied.milestones![m.id]) continue;
    const cur = now.milestones.find((x) => x.title === m.milestone);
    if (!cur?.number) throw new PlanError(`${m.id}: milestone "${m.milestone}" has no number on GitHub; stopped before changing it`);
    const args = ["api", "-X", "PATCH", `repos/${plan.repo}/milestones/${cur.number}`];
    if (m.title) args.push("-f", `title=${m.title}`);
    if (m.description !== null) args.push("-f", `description=${m.description}`);
    await run(args);
    applied.milestones![m.id] = true;
    save();
    log(`${m.id}: milestone "${m.milestone}"${m.title ? ` is now "${m.title}"` : ""}${m.description !== null ? ", description written" : ""}`);
  }
  // 2. the new issues, in dependency order
  const repoOfId = Object.fromEntries(plan.issues.map((i) => [i.id, i.repo]));
  for (const [k, i] of plan.issues.entries()) {
    let a = applied.issues[i.id];
    const ren = renamed(plan, i.repo);
    if (a && a.number === null) throw new PlanError(`${i.id}: a create was sent and never confirmed, so GitHub may already hold it; look for "${i.title}" in ${i.repo}, then set its number in ${appliedPath(planPath)} (or remove the entry if it is not there) and run again`);
    if (!a) {
      // named by position, never by id: the file name is ours, whatever the plan says
      const file = join(tmp, `issue-${k}.md`);
      writeFileSync(file, bodyOf(i, numbers(), repoOfId));
      const args = ["issue", "create", "--repo", i.repo, "--title", i.title, "--body-file", file];
      if (i.milestone) args.push("--milestone", ren.get(i.milestone) ?? i.milestone);
      for (const u of i.assignees) args.push("--assignee", u);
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
      const id = JSON.parse(await run(["api", `repos/${i.repo}/issues/${a.number}`])).id;
      await run(["api", "-X", "POST", `repos/${plan.repo}/issues/${plan.parent}/sub_issues`, "-F", `sub_issue_id=${id}`]);
      a.linked = true;
      save();
      log(`${i.id}: #${a.number} under #${plan.parent}`);
    }
    if (plan.board && !a.status) {
      await setStatus(run, i.repo, a.number!, STATUS[i.verdict], { owner, number: plan.board });
      a.status = true;
      save();
      log(`${i.id}: #${a.number} -> ${STATUS[i.verdict]}`);
    }
  }
  // 3. the edits to existing issues: one PATCH for the issue itself, then the comment, then the close
  const msNumber = async (title: string, repo: string): Promise<number> => {
    const t = renamed(plan, repo).get(title) ?? title;
    const all = (await run(["api", `repos/${repo}/milestones?state=all&per_page=100`, "--paginate", "--jq", ".[] | {number, title} | tojson"])).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const m = all.find((x: any) => x.title === t);
    if (!m) throw new PlanError(`milestone "${t}" does not exist in ${repo}; stopped`);
    return m.number;
  };
  for (const [k, e] of plan.edits.entries()) {
    const a = (applied.edits![e.id] ??= {});
    if (needsEdit(e) && !a.edited && nowOf(now, plan, e.repo).issues[e.issue]) {
      const cur = await unchanged(e, "edit");
      const patch: Record<string, unknown> = {};
      if (e.title !== undefined) patch.title = e.title;
      if (e.body !== undefined || e.append !== undefined || e.replace.length) patch.body = bodyAfter(cur.body, e).body;
      if (e.labels_add.length || e.labels_remove.length) patch.labels = after(cur.labels, e.labels_add, e.labels_remove);
      if (e.assignees_add.length || e.assignees_remove.length) patch.assignees = after(cur.assignees, e.assignees_add, e.assignees_remove);
      if (e.milestone !== undefined) patch.milestone = e.milestone === null ? null : await msNumber(e.milestone, e.repo);
      const file = join(tmp, `edit-${k}.json`);
      writeFileSync(file, JSON.stringify(patch));
      await run(["api", "-X", "PATCH", `repos/${e.repo}/issues/${e.issue}`, "--input", file]);
      a.edited = true;
      const left = await readIssue(run, e.repo, e.issue);
      if (left) a.seen = seenDigest(left);
      save();
      log(`${e.id}: ${refIn(e.repo, plan.repo, e.issue)} edited (${Object.keys(patch).join(", ")})`);
    }
    if (e.comment !== undefined && a.comment !== "done") {
      if (a.comment === "sent") throw new PlanError(`${e.id}: a comment on #${e.issue} was sent and never confirmed; look for it there, then set its comment to "done" in ${appliedPath(planPath)} (or remove it if it is not there) and run again`);
      const file = join(tmp, `comment-${k}.md`);
      writeFileSync(file, e.comment.trimEnd() + "\n");
      a.comment = "sent";
      save();
      const url = (await run(["issue", "comment", String(e.issue), "--repo", e.repo, "--body-file", file])).trim();
      if (!/#issuecomment-\d+$/.test(url)) throw new PlanError(`${e.id}: gh answered ${JSON.stringify(url)}, not a comment URL; stopped, ${appliedPath(planPath)} marks it unconfirmed`);
      a.comment = "done";
      save();
      log(`${e.id}: commented ${url}`);
    }
    if (e.close && a.close !== "done") {
      if (a.close === "sent") {
        // a close can be checked: done if GitHub shows it closed, otherwise unconfirmed, since its comment may be posted
        const state = JSON.parse(await run(["api", `repos/${e.repo}/issues/${e.issue}`])).state;
        if (state !== "closed") throw new PlanError(`${e.id}: closing #${e.issue} was sent and never confirmed, and it is still open; its closing comment may be posted, so look there, then remove its close from ${appliedPath(planPath)} and run again`);
      } else {
        await unchanged(e, "close");
        a.close = "sent";
        save();
        const args = ["issue", "close", String(e.issue), "--repo", e.repo, "--reason", e.close];
        if (e.close_comment) args.push("--comment", e.close_comment);
        await run(args);
      }
      a.close = "done";
      const left = await readIssue(run, e.repo, e.issue);
      if (left) a.seen = seenDigest(left);
      save();
      log(`${e.id}: ${refIn(e.repo, plan.repo, e.issue)} closed as ${e.close}`);
    }
  }
  // 4. the project board: add an item, set its fields, archive it
  if (plan.project.length && now.project) {
    const owner = plan.repo.split("/")[0]!;
    for (const o of plan.project) {
      if (applied.project![o.id]) continue;
      const n = (o.issue ?? o.pull)!;
      const url = `https://github.com/${plan.repo}/${o.pull ? "pull" : "issues"}/${n}`;
      let item = now.project.items.find((x) => sameItem(x, n, plan.repo))?.id;
      if (o.op === "add" || !item) {
        item = JSON.parse(await run(["project", "item-add", String(plan.board), "--owner", owner, "--url", url, "--format", "json"])).id as string;
        now.project.items.push({ id: item, number: n, repo: plan.repo, fields: {} });
      }
      if (o.op === "archive") await run(["project", "item-archive", String(plan.board), "--owner", owner, "--id", item]);
      for (const [k, v] of Object.entries(o.set)) await setField(run, now.project.projectId, item, now.project.fields.find((f) => f.name.toLowerCase() === k.toLowerCase())!, v);
      applied.project![o.id] = true;
      save();
      log(`${o.id}: project ${plan.board}, ${o.op} ${itemLabel(o)}${Object.keys(o.set).length ? ` (${Object.entries(o.set).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}`);
    }
  }
  // 5. the transfers, last: each changes the issue's URL, so the new one is recorded beside the old
  for (const e of plan.edits.filter((x) => x.transfer)) {
    const a = applied.edits![e.id] ??= {};
    if (a.transfer?.state === "done") continue;
    if (a.transfer?.state === "sent") throw new PlanError(`${e.id}: the transfer of #${e.issue} was sent and never confirmed; find where the issue is, then record it in ${appliedPath(planPath)} as {"state":"done","repo","number","url"} (or remove the entry if it did not move) and run again`);
    await unchanged(e, "transfer");
    a.transfer = { state: "sent" };
    save();
    const url = (await run(["issue", "transfer", String(e.issue), e.transfer!, "--repo", e.repo])).trim();
    const m = /github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(url);
    if (!m) throw new PlanError(`${e.id}: gh answered ${JSON.stringify(url)}, not an issue URL; stopped, ${appliedPath(planPath)} marks the transfer unconfirmed`);
    a.transfer = { state: "done", repo: m[1]!, number: Number(m[2]), url };
    save();
    log(`${e.id}: ${e.repo}#${e.issue} transferred, now ${m[1]}#${m[2]} (${url})`);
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
    try {
      const lines = await dryRun(planPath);
      process.stdout.write(`dry run passed, nothing written to GitHub. A real run would make these writes:\n${lines.map((l) => `  ${l}`).join("\n")}\n`);
    } catch (e) {
      if (!(e instanceof DryRunFailure)) throw e;
      process.stdout.write(`dry run FAILED, nothing written to GitHub and no receipt recorded. Once the problems below are fixed, a real run would make these writes:\n${e.lines.map((l) => `  ${l}`).join("\n")}\n`);
      throw e;
    }
  } else {
    const a = await apply(planPath);
    const moved = Object.entries(a.edits ?? {}).flatMap(([id, x]) => (x.transfer?.state === "done" ? [`  ${id}: now ${x.transfer.repo}#${x.transfer.number} ${x.transfer.url}`] : []));
    process.stdout.write(`done: ${Object.keys(a.issues).length} issues filed, ${Object.keys(a.milestones ?? {}).length} milestones changed, ${Object.values(a.edits ?? {}).filter((x) => x.edited || x.comment || x.close).length} issues edited, ${Object.keys(a.project ?? {}).length} project changes, ${moved.length} transfers\n${moved.join("\n")}${moved.length ? "\n" : ""}`);
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((e) => {
    process.stderr.write(`IssuesBoard: ${(e as Error).message}\n`);
    process.exit(1);
  });
}
