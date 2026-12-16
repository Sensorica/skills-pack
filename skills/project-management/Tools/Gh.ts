/**
 * Gh.ts - the one way the ProjectManagement tools call GitHub: `gh` through execFile with an argument
 * array, never a shell string, and a board's Status set by name. Every tool here that writes to GitHub uses it.
 */

import { execFile } from "node:child_process";

export function gh(args: string[]): Promise<string> {
  return new Promise((ok, fail) => {
    execFile("gh", args, { maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) fail(new Error(`gh ${args.slice(0, 3).join(" ")}: ${stderr || err.message}`));
      else ok(stdout);
    });
  });
}

/** Runs one `gh` command and returns stdout. Injectable so apply's ordering is testable. */
export type Runner = (args: string[]) => Promise<string>;

export async function setStatus(run: Runner, repo: string, issueNumber: number, status: string, board: { owner: string; number: number }): Promise<void> {
  const url = `https://github.com/${repo}/issues/${issueNumber}`;
  const item = await addOrFindItem(run, repo, issueNumber, url, board);
  const project = JSON.parse(await run(["project", "view", String(board.number), "--owner", board.owner, "--format", "json"]));
  const fields = JSON.parse(await run(["project", "field-list", String(board.number), "--owner", board.owner, "--format", "json"]));
  const field = fields.fields.find((f: { name: string }) => f.name === "Status");
  const option = field?.options?.find((o: { name: string }) => o.name.toLowerCase() === status.toLowerCase());
  if (!option) throw new Error(`board ${board.owner}/${board.number} has no Status option "${status}"; run BoardConvention.ts apply first`);
  await run(["project", "item-edit", "--id", item.id, "--field-id", field.id, "--project-id", project.id, "--single-select-option-id", option.id]);
}

/**
 * Adds an issue to the board, or finds its item when it is already there. A board whose built-in
 * auto-add workflow picks the issue up first makes `item-add` fail with "Content already exists in this
 * project"; the item exists, so its id is read from the issue's project items instead of failing
 * (R&O Beta 1 plan, 2026-11-30: #630 was auto-added between create and item-add).
 */
export async function addOrFindItem(run: Runner, repo: string, issueNumber: number, url: string, board: { owner: string; number: number }): Promise<{ id: string }> {
  try {
    return JSON.parse(await run(["project", "item-add", String(board.number), "--owner", board.owner, "--url", url, "--format", "json"]));
  } catch (err) {
    if (!String((err as Error).message).includes("Content already exists")) throw err;
    const [owner, name] = repo.split("/");
    const q = "query($o: String!, $n: String!, $i: Int!) { repository(owner: $o, name: $n) { issue(number: $i) { projectItems(first: 50) { nodes { id project { number owner { ... on Organization { login } ... on User { login } } } } } } } }";
    const r = JSON.parse(await run(["api", "graphql", "-f", `query=${q}`, "-f", `o=${owner}`, "-f", `n=${name}`, "-F", `i=${issueNumber}`]));
    const nodes = (r.data?.repository?.issue?.projectItems?.nodes ?? []) as { id: string; project: { number: number; owner: { login: string } } }[];
    const hit = nodes.find((x) => x.project.number === board.number && x.project.owner.login.toLowerCase() === board.owner.toLowerCase());
    if (!hit) throw err;
    return { id: hit.id };
  }
}

/** A project field as GraphQL describes it: its type decides how a value is written. */
export interface FieldDesc { id: string; name: string; dataType: string; options?: { id: string; name: string }[] }
/** The field types an apply may write; the rest (title, assignees, iteration...) are GitHub's or out of scope. */
export const SETTABLE = ["SINGLE_SELECT", "TEXT", "NUMBER", "DATE"];

export async function projectFields(run: Runner, board: { owner: string; number: number }): Promise<{ projectId: string; fields: FieldDesc[] }> {
  const projectId = JSON.parse(await run(["project", "view", String(board.number), "--owner", board.owner, "--format", "json"])).id as string;
  const q = "query($id: ID!) { node(id: $id) { ... on ProjectV2 { fields(first: 100) { nodes { ... on ProjectV2FieldCommon { id name dataType } ... on ProjectV2SingleSelectField { options { id name } } } } } } }";
  const r = JSON.parse(await run(["api", "graphql", "-f", `query=${q}`, "-f", `id=${projectId}`]));
  const fields = (r.data?.node?.fields?.nodes ?? []).filter((f: FieldDesc) => f && f.name) as FieldDesc[];
  return { projectId, fields };
}

/** Why a value cannot be written to a field, or null when it can. */
export function fieldProblem(field: FieldDesc | undefined, name: string, value: string): string | null {
  if (!field) return `has no field "${name}"`;
  if (!SETTABLE.includes(field.dataType)) return `field "${name}" is ${field.dataType.toLowerCase().replace(/_/g, " ")}, which apply does not write`;
  if (field.dataType === "SINGLE_SELECT" && !field.options?.some((o) => o.name.toLowerCase() === value.toLowerCase())) return `field "${name}" has no option "${value}" (options: ${(field.options ?? []).map((o) => o.name).join(", ")})`;
  if (field.dataType === "NUMBER" && !Number.isFinite(Number(value))) return `field "${name}" takes a number, not "${value}"`;
  if (field.dataType === "DATE" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return `field "${name}" takes a date as YYYY-MM-DD, not "${value}"`;
  return null;
}

export async function setField(run: Runner, projectId: string, itemId: string, field: FieldDesc, value: string): Promise<void> {
  const args = ["project", "item-edit", "--id", itemId, "--field-id", field.id, "--project-id", projectId];
  if (field.dataType === "SINGLE_SELECT") args.push("--single-select-option-id", field.options!.find((o) => o.name.toLowerCase() === value.toLowerCase())!.id);
  else if (field.dataType === "NUMBER") args.push("--number", value);
  else if (field.dataType === "DATE") args.push("--date", value);
  else args.push("--text", value);
  await run(args);
}
