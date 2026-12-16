// One plan, several repositories, one project board: each issue is created and each edit read and written in its own
// repository, a dependency across repositories names its repository, and a milestone is looked up where the item lives.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, bodyOf, describe as describePlan, dryRun, parsePlan, PlanError } from "./IssuesBoard.ts";

const ISSUE = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Title ${id}`, body: `Body ${id}.`, epic: "E1", kind: "feature", size: "S", milestone: null, depends_on: [], verdict: "create", reworded: false, ...over });
const EDIT = (id: string, over: Record<string, unknown> = {}) => ({ id, issue: 5, title: `Renamed ${id}`, reworded: false, ...over });
/** WI1 at home, GA1 in gadgets after it, WI2 at home after GA1: the dependency line crosses the repositories twice. */
const PLAN = (over: Record<string, unknown> = {}) => ({
  repo: "acme/widgets", board: 3, parent: null,
  issues: [ISSUE("WI1", { milestone: "v1" }), ISSUE("GA1", { repo: "acme/gadgets", milestone: "g1", depends_on: ["WI1"] }), ISSUE("WI2", { milestone: "v1", depends_on: ["GA1", "WI1"], verdict: "later" })],
  edits: [EDIT("X-1", { repo: "acme/gadgets" }), EDIT("X-2")],
  ...over,
});

/** A fake gh holding two repositories, each with its own milestones and its own issue 5, and recording every call. */
function fakeGh(opts: { milestones?: Record<string, string[]>; unreachable?: string; noAssignee?: Record<string, string> } = {}) {
  const calls: string[][] = [];
  const bodies: Record<string, string> = {};
  const patches: Record<string, unknown> = {};
  const next: Record<string, number> = { "acme/widgets": 100, "acme/gadgets": 200 };
  const milestones: Record<string, string[]> = opts.milestones ?? { "acme/widgets": ["v1"], "acme/gadgets": ["g1"] };
  const run = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [a, b] = args;
    if (a === "repo" && b === "view") { if (args[2] === opts.unreachable) throw new Error("not found"); return "{}"; }
    const path = args[1] ?? "";
    const repoIn = /^repos\/([^/]+\/[^/]+)\//.exec(path)?.[1];
    if (a === "api" && path.includes("/milestones")) return (milestones[repoIn!] ?? []).map((t, n) => JSON.stringify({ number: n + 1, title: t, description: "" })).join("\n") + "\n";
    if (a === "api" && /\/assignees\//.test(path)) { if (opts.noAssignee?.[repoIn!] && path.endsWith(`/${opts.noAssignee[repoIn!]}`)) throw new Error("Not Found"); return ""; }
    if (a === "api" && /\/issues\/\d+$/.test(path) && args[1] !== "-X") {
      const n = Number(path.split("/").pop());
      return JSON.stringify({ id: 9000 + n, number: n, title: `${repoIn} five`, body: "old body", state: "open", labels: [], assignees: [], milestone: null, html_url: `https://github.com/${repoIn}/issues/${n}` });
    }
    if (a === "api" && args[1] === "-X" && args[2] === "PATCH") { const where = args[3]!; patches[where] = JSON.parse(readFileSync(args[args.indexOf("--input") + 1]!, "utf8")); return "{}"; }
    if (a === "issue" && b === "create") {
      const repo = args[args.indexOf("--repo") + 1]!;
      bodies[args[args.indexOf("--title") + 1]!] = readFileSync(args[args.indexOf("--body-file") + 1]!, "utf8");
      return `https://github.com/${repo}/issues/${next[repo]!++}\n`;
    }
    if (a === "project" && b === "item-add") return JSON.stringify({ id: "ITEM" });
    if (a === "project" && b === "view") return JSON.stringify({ id: "PROJ" });
    if (a === "project" && b === "field-list") return JSON.stringify({ fields: [{ name: "Status", id: "F", options: [{ name: "Ready", id: "R" }, { name: "Backlog", id: "B" }] }] });
    if (a === "project" && b === "item-edit") return "{}";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { run, calls, bodies, patches };
}

const planFile = (plan: unknown = PLAN()) => {
  const p = join(mkdtempSync(join(tmpdir(), "issuesboard-multi-")), "plan.json");
  writeFileSync(p, JSON.stringify(plan, null, 2));
  return p;
};
const quiet = () => {};

describe("the plan names a repository for an item in another one", () => {
  test("an issue and an edit read their repo; an item with none has none, and a repo equal to the plan's is dropped", () => {
    const p = parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("WI1", { repo: "ACME/widgets" }), ISSUE("GA1", { repo: "acme/gadgets" })] })));
    expect(p.issues.map((i) => i.repo)).toEqual([undefined, "acme/gadgets"]);
    expect(p.edits.map((e) => e.repo)).toEqual(["acme/gadgets", undefined]);
  });

  test("a malformed repo on an issue or an edit is refused, naming the item", () => {
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("GA1", { repo: "gadgets" })] })))).toThrow(/issues\[0\] \(GA1\): repo must be owner\/name/);
    expect(() => parsePlan(JSON.stringify(PLAN({ edits: [EDIT("X-1", { repo: "acme; rm -rf" })] })))).toThrow(/edits\[0\] \(X-1\): repo must be owner\/name/);
  });

  test("two edits of one number in two repositories are two issues; in one repository they are refused with the repository named", () => {
    expect(parsePlan(JSON.stringify(PLAN())).edits).toHaveLength(2);
    expect(() => parsePlan(JSON.stringify(PLAN({ edits: [EDIT("X-1", { repo: "acme/gadgets" }), EDIT("X-2", { repo: "acme/gadgets" })] })))).toThrow(/X-2\): issue acme\/gadgets#5 is already changed by X-1/);
  });

  test("a dependency in another repository is written Depends on owner/name#N, one in the same repository stays #N", () => {
    const [wi1, ga1, wi2] = parsePlan(JSON.stringify(PLAN())).issues;
    const numbers = { WI1: 101, GA1: 201 };
    const repos = { WI1: "acme/widgets", GA1: "acme/gadgets", WI2: "acme/widgets" };
    expect(bodyOf(wi1!, numbers, repos)).toBe("Body WI1.\n");
    expect(bodyOf(ga1!, numbers, repos)).toBe("Body GA1.\n\nDepends on acme/widgets#101.\n");
    expect(bodyOf(wi2!, numbers, repos)).toBe("Body WI2.\n\nDepends on acme/gadgets#201, #101.\n");
  });

  test("the dry run's lines name the repository of an issue and of an edit that is not the plan's", () => {
    const lines = describePlan(parsePlan(JSON.stringify(PLAN())));
    expect(lines).toContain('GA1: create "Title GA1" in acme/gadgets in milestone g1, depends on WI1 (acme/widgets)');
    expect(lines).toContain('WI1: create "Title WI1" in milestone v1');
    expect(lines.some((l) => l.startsWith("X-1: acme/gadgets#5"))).toBe(true);
    expect(lines.some((l) => l.startsWith("X-2: #5"))).toBe(true);
  });
});

describe("the dry run reads every repository the plan names", () => {
  test("it reads each repository's milestones and each edit in its own repository, and writes nothing", async () => {
    const p = planFile(), gh = fakeGh();
    const lines = await dryRun(p, gh.run);
    const read = (re: RegExp) => gh.calls.filter((c) => re.test(c.join(" "))).map((c) => c.join(" "));
    expect(read(/^repo view/)).toEqual(["repo view acme/widgets --json name", "repo view acme/gadgets --json name"]);
    expect(read(/milestones/).map((c) => /repos\/([^/]+\/[^/]+)\//.exec(c)![1])).toEqual(["acme/widgets", "acme/gadgets"]);
    expect(read(/issues\/5$/).map((c) => /repos\/([^/]+\/[^/]+)\//.exec(c)![1]).sort()).toEqual(["acme/gadgets", "acme/widgets"]);
    expect(gh.calls.filter((c) => c[0] === "issue" || (c[0] === "api" && c[1] === "-X") || (c[0] === "project" && c[1] === "item-add"))).toEqual([]);
    // each edit shows its own repository's title as the "before"
    expect(lines.find((l) => l.startsWith("X-1:"))).toContain('"acme/gadgets five"');
    expect(lines.find((l) => l.startsWith("X-2:"))).toContain('"acme/widgets five"');
    expect(existsSync(`${p}.dryrun.json`)).toBe(true);
  });

  test("a milestone that exists in the plan's repository but not in the item's own is refused, and no receipt is recorded", async () => {
    const p = planFile(PLAN({ issues: [ISSUE("GA1", { repo: "acme/gadgets", milestone: "v1" })], edits: [] })), gh = fakeGh();
    await expect(dryRun(p, gh.run)).rejects.toThrow(/milestone "v1" does not exist in acme\/gadgets/);
    expect(existsSync(`${p}.dryrun.json`)).toBe(false);
  });

  test("a milestone missing from the item's repository is refused for an edit too", async () => {
    const p = planFile(PLAN({ issues: [], edits: [EDIT("X-1", { repo: "acme/gadgets", milestone: "v1" })] })), gh = fakeGh();
    await expect(dryRun(p, gh.run)).rejects.toThrow(/milestone "v1" does not exist in acme\/gadgets/);
  });

  test("an assignee is checked in the issue's own repository, and a repository that cannot be reached is named", async () => {
    const p = planFile(PLAN({ issues: [ISSUE("GA1", { repo: "acme/gadgets", assignees: ["ghost"] })], edits: [] }));
    await expect(dryRun(p, fakeGh({ noAssignee: { "acme/gadgets": "ghost" } }).run)).rejects.toThrow(/GA1: ghost cannot be assigned in acme\/gadgets/);
    await expect(dryRun(planFile(), fakeGh({ unreachable: "acme/gadgets" }).run)).rejects.toThrow(/repository acme\/gadgets is not reachable/);
  });
});

describe("the real run files each issue in its own repository, all on the one board", () => {
  test("each issue is created with its own --repo, the cross-repository dependency is written, and every issue goes on the one board", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    const a = await apply(p, gh.run, quiet);
    const creates = gh.calls.filter((c) => c[0] === "issue" && c[1] === "create").map((c) => [c[c.indexOf("--title") + 1], c[c.indexOf("--repo") + 1]]);
    expect(creates).toEqual([["Title WI1", "acme/widgets"], ["Title GA1", "acme/gadgets"], ["Title WI2", "acme/widgets"]]);
    expect(Object.fromEntries(Object.entries(a.issues).map(([id, x]) => [id, x.number]))).toEqual({ WI1: 100, GA1: 200, WI2: 101 });
    expect(gh.bodies["Title GA1"]).toBe("Body GA1.\n\nDepends on acme/widgets#100.\n");
    expect(gh.bodies["Title WI2"]).toBe("Body WI2.\n\nDepends on acme/gadgets#200, #100.\n");
    const onBoard = gh.calls.filter((c) => c[0] === "project" && c[1] === "item-add").map((c) => [c[2], c[c.indexOf("--url") + 1]]);
    expect(onBoard).toEqual([["3", "https://github.com/acme/widgets/issues/100"], ["3", "https://github.com/acme/gadgets/issues/200"], ["3", "https://github.com/acme/widgets/issues/101"]]);
  });

  test("each edit is read and written in its own repository, and a milestone is the number it has there", async () => {
    const p = planFile(PLAN({ issues: [], edits: [EDIT("X-1", { repo: "acme/gadgets", milestone: "g1" }), EDIT("X-2")] })), gh = fakeGh();
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    expect(Object.keys(gh.patches).sort()).toEqual(["repos/acme/gadgets/issues/5", "repos/acme/widgets/issues/5"]);
    expect(gh.patches["repos/acme/gadgets/issues/5"]).toEqual({ title: "Renamed X-1", milestone: 1 });
    expect(gh.patches["repos/acme/widgets/issues/5"]).toEqual({ title: "Renamed X-2" });
  });

  test("a plan with no per-item repo files everything in the plan's repository, as before", async () => {
    const plan = { repo: "acme/widgets", board: 3, parent: null, issues: [ISSUE("I1"), ISSUE("I2", { depends_on: ["I1"] })] };
    const p = planFile(plan), gh = fakeGh();
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    expect(new Set(gh.calls.filter((c) => c[0] === "issue" && c[1] === "create").map((c) => c[c.indexOf("--repo") + 1]))).toEqual(new Set(["acme/widgets"]));
    expect(gh.bodies["Title I2"]).toBe("Body I2.\n\nDepends on #100.\n");
    expect(() => parsePlan("{nope")).toThrow(PlanError);
  });
});
