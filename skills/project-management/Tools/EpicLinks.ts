#!/usr/bin/env bun
/**
 * EpicLinks.ts - check that epic links agree in all four places (BoardConvention.md § Epic):
 *   1. the member is a native sub-issue of its "Epic: <name>" issue (its `parent`);
 *   2. the epic issue's body lists it under `## Members`;
 *   3. its body carries one `Epic: #N` line under `## Related`;
 *   4. the board's Epic field holds the epic's name.
 *
 *   bun EpicLinks.ts check --repo <owner/name> --board <number> [--json]
 *
 * The checker is pure (issues in, findings out). Read-only: one GraphQL query per page.
 * Exit 0 when nothing disagrees (the first output line says what was read, so an empty check is visible), 2 when any finding exists, 1 on error. Maintain.md reports findings as drift.
 */

import { execFile } from "node:child_process";

export interface EpicIssue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  /** Number of the native parent issue, or null. */
  parent: number | null;
  /** The board's Epic field value for this issue, or null when unset or off the board. */
  fieldEpic: string | null;
}

export type FindingKind =
  | "no-sub-issue-link"
  | "not-listed"
  | "missing-epic-line"
  | "field-differs"
  /** A board Epic value names an epic that has no `Epic: <name>` issue. */
  | "no-epic-issue"
  /** An `Epic: <name>` issue without the `epic` label. */
  | "epic-unlabelled";

export interface EpicFinding {
  kind: FindingKind;
  issue: number;
  epic: number;
  message: string;
}

const EPIC_TITLE = /^Epic:\s*(.+)$/i;

/** An `Epic: <name>` title makes an epic; the `epic` label is checked separately, so a missing one is reported, not ignored. */
export const isEpic = (i: EpicIssue): boolean => EPIC_TITLE.test(i.title);
export const epicName = (i: EpicIssue): string => EPIC_TITLE.exec(i.title)?.[1].trim() ?? i.title;

/** The text of a `## <heading>` section, up to the next `## ` heading. Empty when absent. */
export function section(body: string, heading: string): string {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

/** Issue numbers listed in an epic's `## Members` section. `owner/repo#3` is another repo's issue, not this one's #3. */
export function listedMembers(body: string): number[] {
  return [...section(body, "Members").matchAll(/(?<![\w./-])#(\d+)/g)].map((m) => Number(m[1]));
}

export interface ReadSummary {
  epics: number;
  listedMembers: number;
  itemsWithEpicValue: number;
}

/** What a check read, so an empty input is told apart from a clean one. */
export function summarize(issues: EpicIssue[]): ReadSummary {
  const epics = issues.filter(isEpic);
  return {
    epics: epics.length,
    listedMembers: epics.reduce((n, e) => n + listedMembers(e.body).length, 0),
    itemsWithEpicValue: issues.filter((i) => i.fieldEpic).length,
  };
}

export function describeRead(r: ReadSummary): string {
  const read = `${r.epics} epics, ${r.listedMembers} listed members, ${r.itemsWithEpicValue} items carrying an Epic value`;
  return r.epics === 0 && r.listedMembers === 0 && r.itemsWithEpicValue === 0 ? `Nothing to check: read ${read}.` : `Read ${read}.`;
}

/** Epic numbers named by `Epic: #N` lines under a member's `## Related`. */
export function epicLines(body: string): number[] {
  return [...section(body, "Related").matchAll(/^\s*(?:[-*]\s*)?Epic:\s*#(\d+)/gim)].map((m) => Number(m[1]));
}

export function checkEpicLinks(issues: EpicIssue[]): EpicFinding[] {
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  const epics = issues.filter(isEpic);
  const epicByName = new Map(epics.map((e) => [epicName(e).toLowerCase(), e]));
  const findings: EpicFinding[] = [];
  const add = (kind: FindingKind, issue: number, epic: number, message: string) => {
    if (!findings.some((f) => f.kind === kind && f.issue === issue && f.epic === epic)) findings.push({ kind, issue, epic, message });
  };

  for (const e of epics) {
    if (!e.labels.includes("epic")) add("epic-unlabelled", e.number, e.number, `epic #${e.number} (${epicName(e)}): the title says Epic but the \`epic\` label is missing`);
  }
  for (const i of issues) {
    if (i.fieldEpic && !isEpic(i) && !epicByName.has(i.fieldEpic.toLowerCase())) {
      add("no-epic-issue", i.number, 0, `#${i.number}: board Epic field is "${i.fieldEpic}" but no \`Epic: ${i.fieldEpic}\` issue exists`);
    }
  }

  // Every epic an issue is claimed by, from any of the four places.
  const claims = new Map<number, Set<number>>();
  const claim = (issue: number, epic: number) => {
    const i = byNumber.get(issue);
    if (issue === epic || !i || isEpic(i)) return;
    claims.set(issue, (claims.get(issue) ?? new Set()).add(epic));
  };
  const isEpicNo = (n: number) => {
    const x = byNumber.get(n);
    return !!x && isEpic(x);
  };
  for (const e of epics) for (const n of listedMembers(e.body)) claim(n, e.number);
  for (const i of issues) {
    if (i.parent !== null && isEpicNo(i.parent)) claim(i.number, i.parent);
    for (const n of epicLines(i.body)) if (isEpicNo(n)) claim(i.number, n);
    const viaField = i.fieldEpic ? epicByName.get(i.fieldEpic.toLowerCase()) : undefined;
    if (viaField) claim(i.number, viaField.number);
  }

  for (const [num, set] of claims) {
    const i = byNumber.get(num);
    if (!i) continue;
    for (const epicNo of set) {
      const e = byNumber.get(epicNo);
      if (!e) continue;
      const who = `#${num} and epic #${epicNo} (${epicName(e)})`;
      if (i.parent !== epicNo) add("no-sub-issue-link", num, epicNo, `${who}: named by the epic, its body or the board, but not a native sub-issue of #${epicNo}`);
      if (!listedMembers(e.body).includes(num)) add("not-listed", num, epicNo, `${who}: not listed under ## Members of #${epicNo}`);
      if (!epicLines(i.body).includes(epicNo)) add("missing-epic-line", num, epicNo, `${who}: no \`Epic: #${epicNo}\` line under ## Related in #${num}`);
      if ((i.fieldEpic ?? "").toLowerCase() !== epicName(e).toLowerCase()) {
        add("field-differs", num, epicNo, `${who}: board Epic field is ${i.fieldEpic ? `"${i.fieldEpic}"` : "empty"}, the parent says "${epicName(e)}"`);
      }
    }
  }
  return findings.sort((a, b) => a.epic - b.epic || a.issue - b.issue || a.kind.localeCompare(b.kind));
}

/* ---------------------------------------------------------------- io ---- */

export const QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $after, states: [OPEN, CLOSED]) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title body
        labels(first: 20) { nodes { name } }
        parent { number }
        projectItems(first: 10) {
          nodes {
            project { number }
            fieldValueByName(name: "Epic") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          }
        }
      }
    }
  }
}`;

function gh(args: string[], input: string): Promise<string> {
  return new Promise((res, rej) => {
    const c = execFile("gh", args, { maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => (err ? rej(new Error((errOut || err.message).trim())) : res(out)));
    c.stdin?.end(input);
  });
}

type Node = Record<string, any>;

/** Raw GraphQL nodes to the checker's input. `board` picks which project's Epic field counts. */
export function toIssues(nodes: Node[], board: number): EpicIssue[] {
  return nodes.map((n) => ({
    number: n.number,
    title: n.title,
    body: n.body ?? "",
    labels: (n.labels?.nodes ?? []).map((l: { name: string }) => l.name),
    parent: n.parent?.number ?? null,
    fieldEpic: (n.projectItems?.nodes ?? []).find((p: Node) => p.project?.number === board)?.fieldValueByName?.name ?? null,
  }));
}

async function fetchIssues(repo: string, board: number): Promise<EpicIssue[]> {
  const [owner, name] = repo.split("/");
  const nodes: Node[] = [];
  let after: string | null = null;
  for (;;) {
    const out = await gh(["api", "graphql", "--input", "-"], JSON.stringify({ query: QUERY, variables: { owner, name, after } }));
    const body = JSON.parse(out);
    if (body.errors?.length) throw new Error(body.errors.map((e: { message: string }) => e.message).join("; "));
    const page = body.data.repository.issues;
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  return toIssues(nodes, board);
}

const arg = (argv: string[], n: string) => (argv.indexOf(`--${n}`) >= 0 ? argv[argv.indexOf(`--${n}`) + 1] : undefined);

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] !== "check") {
    process.stdout.write("usage: bun EpicLinks.ts check --repo <owner/name> --board <number> [--json]\n");
    process.exit(argv[0] ? 1 : 0);
  }
  const repo = arg(argv, "repo");
  const board = Number(arg(argv, "board"));
  if (!repo?.includes("/") || !Number.isInteger(board)) {
    process.stderr.write("EpicLinks: check needs --repo <owner/name> and --board <number>\n");
    process.exit(1);
  }
  const issues = await fetchIssues(repo, board);
  const findings = checkEpicLinks(issues);
  const read = summarize(issues);
  if (argv.includes("--json")) process.stdout.write(`${JSON.stringify({ read, findings }, null, 2)}\n`);
  else {
    process.stdout.write(`${describeRead(read)}\n`);
    process.stdout.write(findings.length ? `${findings.map((f) => `${f.kind}: ${f.message}`).join("\n")}\n` : "No disagreement among the four places.\n");
  }
  process.exitCode = findings.length ? 2 : 0;
}

if (import.meta.main) {
  main().catch((e) => {
    process.stderr.write(`EpicLinks: ${(e as Error).message}\n`);
    process.exit(1);
  });
}
