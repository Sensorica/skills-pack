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
  const item = JSON.parse(await run(["project", "item-add", String(board.number), "--owner", board.owner, "--url", url, "--format", "json"]));
  const project = JSON.parse(await run(["project", "view", String(board.number), "--owner", board.owner, "--format", "json"]));
  const fields = JSON.parse(await run(["project", "field-list", String(board.number), "--owner", board.owner, "--format", "json"]));
  const field = fields.fields.find((f: { name: string }) => f.name === "Status");
  const option = field?.options?.find((o: { name: string }) => o.name.toLowerCase() === status.toLowerCase());
  if (!option) throw new Error(`board ${board.owner}/${board.number} has no Status option "${status}"; run BoardConvention.ts apply first`);
  await run(["project", "item-edit", "--id", item.id, "--field-id", field.id, "--project-id", project.id, "--single-select-option-id", option.id]);
}
