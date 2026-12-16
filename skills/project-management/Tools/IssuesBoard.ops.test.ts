// IssuesBoard.ts on the changes to what exists: milestone renames, edits to existing issues, project changes and
// transfers. Every run here goes through a fake gh that holds a small repository in memory; nothing reaches GitHub.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, bodyAfter, DryRunFailure, diffLines, dryRun, parsePlan } from "./IssuesBoard.ts";

const PLAN = (over: Record<string, unknown> = {}) => ({
  repo: "acme/widgets", board: 3, parent: null,
  issues: [{ id: "N1", title: "New one", body: "Body.", epic: "E1", kind: "feature", size: "S", milestone: "v1", depends_on: [], verdict: "create", reworded: false }],
  milestones: [{ id: "M1", milestone: "v1", title: "v1 community", description: "The first community release.", reworded: false }],
  edits: [
    { id: "X-1", issue: 1, title: "New title", replace: [{ from: "old line", to: "new line" }], labels_add: ["docs"], comment: "Retitled.", reworded: false },
    { id: "X-2", issue: 2, milestone: "v1", close: "not planned", close_comment: "Out of scope.", reworded: false },
    { id: "X-3", issue: 3, transfer: "acme/fleet", comment: "Moving.", reworded: false },
  ],
  project: [
    { id: "B1", op: "add", pull: 76, set: { Status: "In Review" } },
    { id: "B2", op: "archive", issue: 3 },
  ],
  ...over,
});

type Issue = { number: number; title: string; body: string; state: string; labels: { name: string }[]; assignees: { login: string }[]; milestone: { number: number; title: string } | null; html_url: string; pull_request?: unknown };

/** A fake gh holding a repository: issues, milestones, labels and a project board. Records every call. */
function fakeGh(opts: { noDest?: boolean; failAt?: string; items?: { id: string; content: { number: number; repository: string | null; type: string }; status?: string }[]; onWrite?: (args: string[], issues: Record<number, Issue>) => void } = {}) {
  const calls: string[][] = [];
  const patches: Record<string, unknown>[] = [];
  const issue = (n: number, over: Partial<Issue> = {}): Issue => ({ number: n, title: `Old title ${n}`, body: "line a\nold line\nline c", state: "open", labels: [{ name: "bug" }], assignees: [], milestone: { number: 1, title: "v1" }, html_url: `https://github.com/acme/widgets/issues/${n}`, ...over });
  const issues: Record<number, Issue> = { 1: issue(1), 2: issue(2, { milestone: null }), 3: issue(3), 76: issue(76, { pull_request: {}, html_url: "https://github.com/acme/widgets/pull/76" }) };
  const milestones = [{ number: 1, title: "v1", description: "The pilot." }];
  const items = opts.items ?? [{ id: "ITEM3", content: { number: 3, repository: "acme/widgets", type: "Issue" }, status: "Backlog" }];
  let next = 100;
  const run = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [a, b] = args;
    const write = a === "issue" && ["create", "comment", "close", "transfer"].includes(b!) || args.includes("-X") || (a === "project" && ["item-add", "item-edit", "item-archive"].includes(b!));
    if (write && opts.failAt && args.join(" ").includes(opts.failAt)) throw new Error(`gh: failed on ${opts.failAt}`);
    if (write) opts.onWrite?.(args, issues);
    if (a === "repo" && b === "view") { if (args[2] === "acme/fleet" && opts.noDest) throw new Error("not found"); return "{}"; }
    if (a === "api" && args[1] === "-X" && args[2] === "PATCH" && /milestones\/\d+$/.test(args[3]!)) {
      const m = milestones.find((x) => x.number === Number(args[3]!.split("/").pop()))!;
      for (const f of args.slice(4)) if (f !== "-f") { const [k, ...v] = f.split("="); (m as any)[k!] = v.join("="); }
      // as on GitHub, every issue in the milestone now shows its new title
      for (const i of Object.values(issues)) if (i.milestone?.number === m.number) i.milestone = { number: m.number, title: m.title };
      return "{}";
    }
    if (a === "api" && args[1]!.includes("/milestones")) return milestones.map((m) => JSON.stringify(m)).join("\n") + "\n";
    if (a === "api" && args[1] === "-X" && args[2] === "PATCH" && /issues\/\d+$/.test(args[3]!)) {
      const n = Number(args[3]!.split("/").pop()), p = JSON.parse(readFileSync(args[args.indexOf("--input") + 1]!, "utf8"));
      patches.push(p);
      const i = issues[n]!;
      if (p.title !== undefined) i.title = p.title;
      if (p.body !== undefined) i.body = p.body;
      if (p.labels) i.labels = p.labels.map((name: string) => ({ name }));
      if ("milestone" in p) i.milestone = p.milestone === null ? null : { number: p.milestone, title: milestones.find((m) => m.number === p.milestone)!.title };
      return "{}";
    }
    if (a === "api" && /^repos\/acme\/widgets\/(issues|pulls)\/\d+$/.test(args[1]!)) {
      const i = issues[Number(args[1]!.split("/").pop())];
      if (!i) throw new Error("Not Found");
      return JSON.stringify(i);
    }
    if (a === "api" && args[1]!.startsWith("repos/acme/widgets/assignees/")) return "";
    if (a === "label" && b === "list") return JSON.stringify([{ name: "bug" }, { name: "docs" }]);
    if (a === "project" && b === "view") return JSON.stringify({ id: "PROJ" });
    if (a === "api" && b === "graphql") return JSON.stringify({ data: { node: { fields: { nodes: [{ id: "FS", name: "Status", dataType: "SINGLE_SELECT", options: [{ id: "OR", name: "In Review" }, { id: "OB", name: "Backlog" }] }, { id: "FT", name: "Title", dataType: "TITLE" }, { id: "FN", name: "Note", dataType: "TEXT" }] } } } });
    if (a === "project" && b === "field-list") return JSON.stringify({ fields: [{ name: "Status", id: "FS", options: [{ name: "Ready", id: "ORd" }, { name: "Backlog", id: "OB" }] }] });
    if (a === "project" && b === "item-list") return JSON.stringify({ items });
    if (a === "project" && b === "item-add") { const id = `ITEM${args[args.indexOf("--url") + 1]!.split("/").pop()}`; return JSON.stringify({ id }); }
    if (a === "project" && (b === "item-edit" || b === "item-archive")) return "{}";
    if (a === "issue" && b === "create") return `https://github.com/acme/widgets/issues/${next++}\n`;
    if (a === "issue" && b === "comment") return `https://github.com/acme/widgets/issues/${args[2]}#issuecomment-${next++}\n`;
    if (a === "issue" && b === "close") { issues[Number(args[2])]!.state = "closed"; return ""; }
    if (a === "issue" && b === "transfer") return `https://github.com/${args[3]}/issues/7\n`;
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const isWrite = (c: string[]) => (c[0] === "issue" && ["create", "comment", "close", "transfer"].includes(c[1]!)) || c.includes("-X") || (c[0] === "project" && ["item-add", "item-edit", "item-archive"].includes(c[1]!));
  const writes = () => calls.filter(isWrite);
  return { run, calls, writes, patches, issues, milestones };
}

const planFile = (plan: unknown = PLAN()) => {
  const p = join(mkdtempSync(join(tmpdir(), "issuesboard-ops-")), "plan.json");
  writeFileSync(p, JSON.stringify(plan, null, 2));
  return p;
};
const quiet = () => {};
const DAY = 24 * 60 * 60 * 1000;
const label = (c: string[]) => (c[0] === "api" ? `api ${c[2]} ${c[3]!.replace("repos/acme/widgets/", "")}` : c[0] === "project" ? `project ${c[1]}` : `issue ${c[1]}${c[2] && /^\d+$/.test(c[2]) ? ` ${c[2]}` : ""}`);

describe("the plan's changes to what exists are read strictly", () => {
  test("a plan the board exports parses, with absent fields left absent and null clearing a milestone", () => {
    const p = parsePlan(JSON.stringify(PLAN({ edits: [{ id: "X-9", issue: 9, milestone: null, reworded: false }] })));
    expect(p.milestones[0]).toEqual({ id: "M1", milestone: "v1", title: "v1 community", description: "The first community release.", reworded: false });
    expect(p.edits[0]).toEqual({ id: "X-9", issue: 9, milestone: null, replace: [], labels_add: [], labels_remove: [], assignees_add: [], assignees_remove: [], reworded: false });
    expect(p.project.map((o) => o.op)).toEqual(["add", "archive"]);
  });

  test("a plan of changes alone, with no new issue, is a plan", () => {
    expect(parsePlan(JSON.stringify(PLAN({ issues: [] }))).issues).toEqual([]);
  });

  const refuses: [string, Record<string, unknown>, RegExp][] = [
    ["an unknown key on an edit", { edits: [{ id: "X-1", issue: 1, title: "x", owner: "me" }] }, /edits\[0\] \(X-1\): unknown key "owner"/],
    ["an unknown key on a project change", { project: [{ id: "B1", op: "add", issue: 1, field: "Status" }] }, /project\[0\] \(B1\): unknown key "field"/],
    ["an edit that changes nothing", { edits: [{ id: "X-1", issue: 1 }] }, /changes nothing/],
    ["two edits of one issue", { edits: [{ id: "X-1", issue: 1, title: "a" }, { id: "X-2", issue: 1, title: "b" }] }, /issue #1 is already changed by X-1/],
    ["an id shared by an edit and a new issue", { edits: [{ id: "N1", issue: 1, title: "a" }] }, /id N1 appears twice/],
    ["a close reason GitHub lacks", { edits: [{ id: "X-1", issue: 1, close: "duplicate" }] }, /close must be completed or not planned/],
    ["a transfer and a close", { edits: [{ id: "X-1", issue: 1, close: "completed", transfer: "acme/fleet" }] }, /either transferred or closed/],
    ["a transfer to the plan's own repository", { edits: [{ id: "X-1", issue: 1, transfer: "acme/widgets" }] }, /transfer must name another repository/],
    ["a login that is not a login", { edits: [{ id: "X-1", issue: 1, assignees_add: ["a b"] }] }, /assignees_add must be a list of logins/],
    ["a whole body with an append", { edits: [{ id: "X-1", issue: 1, body: "x", append: "y" }] }, /body replaces the whole text/],
    ["a project op GitHub lacks", { project: [{ id: "B1", op: "move", issue: 1 }] }, /op must be add, set or archive/],
    ["project changes with no board", { board: null, issues: [], milestones: [], edits: [], project: [{ id: "B1", op: "add", issue: 1 }] }, /project changes need board/],
    ["a milestone change with nothing to change", { milestones: [{ id: "M1", milestone: "v1" }] }, /needs a title or a description/],
  ];
  for (const [what, over, why] of refuses) test(`refuses ${what}`, () => {
    expect(() => parsePlan(JSON.stringify(PLAN(over)))).toThrow(why);
  });
});

describe("body arithmetic and the diff the dry run prints", () => {
  test("the same rule as the board: a passage found once replaced, then the appended section; missing and doubled passages reported", () => {
    expect(bodyAfter("a\nold\nc", { replace: [{ from: "old", to: "new" }], append: "## More" })).toEqual({ body: "a\nnew\nc\n\n## More\n", missing: [], twice: [] });
    expect(bodyAfter("x x", { replace: [{ from: "x", to: "y" }, { from: "z", to: "y" }] })).toEqual({ body: "x x", missing: ["z"], twice: ["x"] });
    expect(diffLines("a\nb\nc", "a\nB\nc")).toEqual(["  a", "- b", "+ B", "  c"]);
  });
});

describe("the dry run prints every change as before and after, and writes nothing", () => {
  test("in apply order: milestone renames, new issues, edits, the project, transfers last", async () => {
    const p = planFile(), gh = fakeGh();
    const lines = await dryRun(p, gh.run);
    expect(gh.writes()).toEqual([]);
    expect(lines).toEqual([
      'M1: milestone "v1"',
      '  title: "v1" -> "v1 community"',
      "  description:", "    before:", "      | The pilot.", "    after:", "      | The first community release.",
      'N1: create "New one" in milestone v1 (renamed v1 community first)',
      "N1: board 3 -> Ready",
      'X-1: #1 "Old title 1"',
      '  title: "Old title 1" -> "New title"',
      "  body:", "      line a", "    - old line", "    + new line", "      line c",
      "  labels: bug -> bug, docs",
      "  comment:", "      | Retitled.",
      'X-2: #2 "Old title 2"',
      "  milestone: none -> v1 community (renamed from v1)",
      "  close: open -> closed (not planned), with the comment:", "      | Out of scope.",
      'X-3: #3 "Old title 3"',
      "  comment:", "      | Moving.",
      "B1: project 3, add PR #76 (not on the board -> on the board)",
      "  Status: none -> In Review",
      "B2: project 3, archive issue #3 (on the board -> archived)",
      "X-3: #3 transfer acme/widgets -> acme/fleet (last; the new number is recorded when it lands)",
    ]);
    const receipt = JSON.parse(readFileSync(`${p}.dryrun.json`, "utf8"));
    expect(Object.keys(receipt.seen)).toEqual(["X-1", "X-2", "X-3"]);
  });

  test("a dry run that finds problems still prints what it would write, names each problem, and records no receipt", async () => {
    const plan = PLAN({
      edits: [
        { id: "X-1", issue: 1, replace: [{ from: "not there", to: "x" }], labels_add: ["nope"] },
        { id: "X-3", issue: 3, transfer: "acme/fleet" },
        { id: "X-4", issue: 44, title: "Ghost" },
      ],
      project: [{ id: "B1", op: "set", pull: 76, set: { Status: "Shipped", Title: "x" } }],
    });
    const p = planFile(plan), gh = fakeGh({ noDest: true });
    const err = await dryRun(p, gh.run).catch((e) => e);
    expect(err).toBeInstanceOf(DryRunFailure);
    expect((err as DryRunFailure).problems).toEqual([
      'X-1: #1 body has no passage "not there"',
      'X-1: label "nope" does not exist in acme/widgets; create it first',
      "X-3: transfer destination acme/fleet is not reachable with this gh login",
      "X-4: issue #44 does not exist in acme/widgets",
      "B1: PR #76 is not on project 3; add it first (op add)",
      'B1: project 3 field "Status" has no option "Shipped" (options: In Review, Backlog)',
      'B1: project 3 field "Title" is title, which apply does not write',
    ]);
    expect((err as DryRunFailure).lines).toContain('  body: NOT FOUND, left out: "not there"');
    expect(gh.writes()).toEqual([]);
    expect(() => readFileSync(`${p}.dryrun.json`)).toThrow();
  });
});

describe("the real run", () => {
  test("the run's own milestone rename is never taken for someone else's change: an edit and a close in the renamed milestone apply", async () => {
    // #1 and #3 sit in v1, which M1 renames first; their digest must not see the new title as a change
    const p = planFile(PLAN({ issues: [], project: [], edits: [
      { id: "X-1", issue: 1, title: "New title", comment: "Retitled.", reworded: false },
      { id: "X-3", issue: 3, close: "completed", close_comment: "Done in v1.", reworded: false },
    ] }));
    const gh = fakeGh();
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    expect(gh.writes().map(label)).toEqual(["api PATCH milestones/1", "api PATCH issues/1", "issue comment 1", "issue close 3"]);
    expect(gh.issues[1]!.milestone).toEqual({ number: 1, title: "v1 community" });
    expect(gh.issues[3]!.state).toBe("closed");
  });

  test("writes in apply order, computes each body from today's, files under the renamed milestone, records the transfer's new number", async () => {
    const p = planFile(), gh = fakeGh(), log: string[] = [];
    await dryRun(p, gh.run);
    const a = await apply(p, gh.run, (s) => log.push(s));
    expect(gh.writes().map(label)).toEqual([
      "api PATCH milestones/1",
      "issue create", "project item-add", "project item-edit",
      "api PATCH issues/1", "issue comment 1",
      "api PATCH issues/2", "issue close 2",
      "issue comment 3",
      "project item-add", "project item-edit",
      "project item-archive",
      "issue transfer 3",
    ]);
    const create = gh.calls.find((c) => c[0] === "issue" && c[1] === "create")!;
    expect(create[create.indexOf("--milestone") + 1]).toBe("v1 community");
    expect(gh.patches).toEqual([{ title: "New title", body: "line a\nnew line\nline c", labels: ["bug", "docs"] }, { milestone: 1 }]);
    expect(gh.calls.find((c) => c[1] === "close")).toEqual(["issue", "close", "2", "--repo", "acme/widgets", "--reason", "not planned", "--comment", "Out of scope."]);
    expect(gh.calls.filter((c) => c[1] === "item-edit")[1]).toEqual(["project", "item-edit", "--id", "ITEM76", "--field-id", "FS", "--project-id", "PROJ", "--single-select-option-id", "OR"]);
    expect(gh.calls.find((c) => c[1] === "item-archive")).toEqual(["project", "item-archive", "3", "--owner", "acme", "--id", "ITEM3"]);
    expect(a.edits!["X-3"]!.transfer).toEqual({ state: "done", repo: "acme/fleet", number: 7, url: "https://github.com/acme/fleet/issues/7" });
    expect(log.at(-1)).toBe("X-3: acme/widgets#3 transferred, now acme/fleet#7 (https://github.com/acme/fleet/issues/7)");
  });

  test("an issue that changed on GitHub since the dry run is refused before any write", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    gh.issues[1]!.body = "someone edited it\nold line";
    gh.calls.length = 0;
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/X-1: #1 changed on GitHub since the dry run/);
    expect(gh.writes()).toEqual([]);
  });

  test("a run cut short resumes after the last write it recorded and never repeats a comment", async () => {
    const p = planFile(), gh = fakeGh({ failAt: "pull/76" });
    await dryRun(p, gh.run);
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/failed on pull\/76/);
    const rec = JSON.parse(readFileSync(`${p}.applied.json`, "utf8"));
    expect(rec.milestones).toEqual({ M1: true });
    expect(rec.edits).toEqual({ "X-1": { edited: true, comment: "done", seen: expect.any(String) }, "X-2": { edited: true, close: "done", seen: expect.any(String) }, "X-3": { comment: "done" } });
    const again = fakeGh();
    Object.assign(again.issues, gh.issues);
    again.milestones.splice(0, 1, ...gh.milestones);
    await apply(p, again.run, quiet);
    expect(again.writes().map(label)).toEqual(["project item-add", "project item-edit", "project item-archive", "issue transfer 3"]);
  });

  test("a transfer sent and never confirmed stops the rerun rather than moving the issue twice", async () => {
    const p = planFile(PLAN({ issues: [], milestones: [], project: [], edits: [{ id: "X-3", issue: 3, transfer: "acme/fleet" }] })), gh = fakeGh({ failAt: "transfer" });
    await dryRun(p, gh.run);
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/failed on transfer/);
    expect(JSON.parse(readFileSync(`${p}.applied.json`, "utf8")).edits["X-3"].transfer).toEqual({ state: "sent" });
    const again = fakeGh();
    await expect(apply(p, again.run, quiet)).rejects.toThrow(/transfer of #3 was sent and never confirmed/);
    expect(again.writes()).toEqual([]);
  });
});

describe("write safety (review of #488)", () => {
  test("after a partial run, an issue someone changed in between is refused before its remaining close, even though its edit already landed", async () => {
    const p = planFile(PLAN({ issues: [], milestones: [], project: [] })), first = fakeGh({ failAt: "issue close" });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/failed on issue close/);
    expect(JSON.parse(readFileSync(`${p}.applied.json`, "utf8")).edits["X-2"]).toMatchObject({ edited: true, close: "sent" });
    // the close never landed (still open) and someone retitled #2 meanwhile
    const again = fakeGh();
    Object.assign(again.issues, first.issues);
    again.issues[2]!.title = "Someone else's title";
    const rec = JSON.parse(readFileSync(`${p}.applied.json`, "utf8"));
    delete rec.edits["X-2"].close;
    writeFileSync(`${p}.applied.json`, JSON.stringify(rec));
    await expect(apply(p, again.run, quiet)).rejects.toThrow(/X-2: #2 changed on GitHub since the dry run/);
    expect(again.writes()).toEqual([]);
  });

  test("this run's own edit is not mistaken for someone else's: the rerun after it closes and transfers", async () => {
    const p = planFile(PLAN({ issues: [], milestones: [], project: [] })), first = fakeGh({ failAt: "issue comment 3" });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/failed on issue comment 3/);
    const rec = JSON.parse(readFileSync(`${p}.applied.json`, "utf8"));
    delete rec.edits["X-3"].comment;
    writeFileSync(`${p}.applied.json`, JSON.stringify(rec));
    const again = fakeGh();
    Object.assign(again.issues, first.issues);
    await apply(p, again.run, quiet);
    expect(again.writes().map(label)).toEqual(["issue comment 3", "issue transfer 3"]);
  });

  test("an issue changed between the preflight and its edit is read again and refused before the PATCH, never overwritten", async () => {
    const p = planFile(PLAN({ issues: [], milestones: [], project: [], edits: [{ id: "X-1", issue: 1, title: "New title 1" }, { id: "X-2", issue: 2, append: "## Added\n\nMore." }] }))
    // someone edits #2 right after #1's PATCH lands, while the apply still holds #2 as the preflight read it
    const gh = fakeGh({ onWrite: (args, issues) => { if (args[2] === "PATCH" && args[3]!.endsWith("issues/1")) issues[2]!.body = "edited by someone" } })
    await dryRun(p, gh.run)
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/X-2: #2 changed on GitHub since the dry run; stopped before the edit/)
    expect(gh.writes().map(label)).toEqual(["api PATCH issues/1"])
    expect(gh.issues[2]!.body).toBe("edited by someone")
  });

  test("an issue changed between the preflight and the transfer is read again and refused before it moves", async () => {
    const p = planFile(PLAN({ issues: [], milestones: [], project: [], edits: [{ id: "X-3", issue: 3, comment: "Moving.", transfer: "acme/fleet" }] }));
    // the comment is the last write before the transfer: someone edits #3 right after it lands
    const gh = fakeGh({ onWrite: (args, issues) => { if (args[1] === "comment") issues[3]!.body = "edited by someone"; } });
    await dryRun(p, gh.run);
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/X-3: #3 changed on GitHub since the dry run; stopped before the transfer/);
    expect(gh.writes().map(label)).toEqual(["issue comment 3"]);
  });

  test("a milestone whose description changed after the dry run is refused before its PATCH", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    expect(Object.keys(JSON.parse(readFileSync(`${p}.dryrun.json`, "utf8")).milestones)).toEqual(["M1"]);
    gh.milestones[0]!.description = "Rewritten by hand.";
    gh.calls.length = 0;
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/M1: milestone "v1" changed on GitHub since the dry run/);
    expect(gh.writes()).toEqual([]);
  });

  test("on a board spanning repositories, an item with another repository or none is never the plan's item", async () => {
    const items = [
      { id: "OTHER3", content: { number: 3, repository: "acme/other", type: "Issue" }, status: "Backlog" },
      { id: "DRAFT3", content: { number: 3, repository: null, type: "DraftIssue" }, status: "Backlog" },
    ];
    const plan = PLAN({ issues: [], milestones: [], edits: [], project: [{ id: "B2", op: "archive", issue: 3 }] });
    const err = await dryRun(planFile(plan), fakeGh({ items }).run).catch((e) => e);
    expect((err as DryRunFailure).problems).toEqual(["B2: issue #3 is not on project 3; add it first (op add)"]);
    // with the right item there too, the archive lands on it and nothing else
    const p = planFile(plan), gh = fakeGh({ items: [...items, { id: "MINE3", content: { number: 3, repository: "acme/widgets", type: "Issue" }, status: "Backlog" }] });
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    expect(gh.writes()).toEqual([["project", "item-archive", "3", "--owner", "acme", "--id", "MINE3"]]);
  });

  test("a repository segment that starts with a hyphen or is . or .. is refused, in repo and in transfer", () => {
    for (const bad of ["-acme/widgets", "acme/-widgets", "../widgets", "acme/..", "./x", "acme/widgets/x"]) {
      expect(() => parsePlan(JSON.stringify(PLAN({ repo: bad })))).toThrow(/repo must be owner\/name/);
      expect(() => parsePlan(JSON.stringify(PLAN({ edits: [{ id: "X-3", issue: 3, transfer: bad }] })))).toThrow(/transfer must name another repository/);
    }
    expect(() => parsePlan(JSON.stringify(PLAN({ repo: "acme/widgets.js" })))).not.toThrow();
  });

  test("a dry run older than 24 hours is refused, naming its age, and one younger is not", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    const at = Date.parse(JSON.parse(readFileSync(`${p}.dryrun.json`, "utf8")).at);
    await expect(apply(p, gh.run, quiet, () => at + DAY + 3 * 3_600_000)).rejects.toThrow(/the dry run is 27 hours old, older than 24 hours/);
    expect(gh.writes()).toEqual([]);
    await expect(apply(p, gh.run, quiet, () => at + DAY - 1000)).resolves.toBeDefined();
  });
});
