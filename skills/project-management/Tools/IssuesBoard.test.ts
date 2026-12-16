import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { apply, bodyOf, describe as describePlan, dryRun, inspect, parsePlan, PlanError } from "./IssuesBoard.ts";

const ISSUE = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Title ${id}`, body: `Body ${id}.`, epic: "E1", kind: "feature", size: "S", milestone: null, depends_on: [], verdict: "create", reworded: false, ...over });
const PLAN = (over: Record<string, unknown> = {}) => ({ repo: "acme/widgets", board: 3, parent: 10, issues: [ISSUE("I1"), ISSUE("I2", { depends_on: ["I1"], verdict: "later", milestone: "v1" })], ...over });

/** A fake gh: answers reads, numbers each created issue from 100, and records every call. */
function fakeGh(opts: { noAssignee?: string; milestones?: string[]; parentState?: string; failCreateAt?: number; start?: number; failLink?: boolean; failStatus?: boolean; createReply?: string } = {}) {
  const calls: string[][] = [];
  /** each created issue's body, read when gh is called: apply deletes its temp files before it returns */
  const bodies: string[] = [];
  const start = opts.start ?? 100;
  let next = start;
  const run = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [a, b] = args;
    if (a === "repo" && b === "view") return "{}";
    if (a === "issue" && b === "view") {
      if (opts.parentState === "missing") throw new Error("not found");
      return JSON.stringify({ state: opts.parentState ?? "OPEN" });
    }
    if (a === "api" && args[1]!.includes("/milestones")) return (opts.milestones ?? ["v1"]).join("\n") + "\n";
    if (a === "issue" && b === "create") {
      if (opts.failCreateAt !== undefined && next - start === opts.failCreateAt) throw new Error("gh: network down");
      bodies.push(readFileSync(args[args.indexOf("--body-file") + 1]!, "utf8"));
      if (opts.createReply !== undefined) return opts.createReply;
      return `https://github.com/acme/widgets/issues/${next++}\n`;
    }
    if (a === "api" && args[1]!.startsWith("repos/acme/widgets/assignees/")) {
      if (args[1]!.endsWith(`/${opts.noAssignee}`)) throw new Error("gh: Not Found");
      return "";
    }
    if (a === "api" && /issues\/\d+$/.test(args[1]!)) return JSON.stringify({ id: 9000 + Number(args[1]!.split("/").pop()) });
    if (a === "api" && args[1] === "-X") { if (opts.failLink) throw new Error("gh: sub-issue refused"); return "{}"; }
    if (a === "project" && b === "item-add") { if (opts.failStatus) throw new Error("gh: board unreachable"); return JSON.stringify({ id: "ITEM" }); }
    if (a === "project" && b === "view") return JSON.stringify({ id: "PROJ" });
    if (a === "project" && b === "field-list") return JSON.stringify({ fields: [{ name: "Status", id: "F", options: [{ name: "Ready", id: "R" }, { name: "Backlog", id: "B" }] }] });
    if (a === "project" && b === "item-edit") return "{}";
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const writes = () => calls.filter((c) => (c[0] === "issue" && c[1] === "create") || (c[0] === "api" && c[1] === "-X") || (c[0] === "project" && (c[1] === "item-add" || c[1] === "item-edit")));
  return { run, calls, writes, bodies };
}

const planFile = (plan: unknown = PLAN()) => {
  const dir = mkdtempSync(join(tmpdir(), "issuesboard-"));
  const p = join(dir, "plan.json");
  writeFileSync(p, typeof plan === "string" ? plan : JSON.stringify(plan, null, 2));
  return p;
};
const quiet = () => {};

describe("the plan is the whole authority", () => {
  test("a plan the board exports parses as is", () => {
    const p = parsePlan(JSON.stringify(PLAN()));
    expect(p.issues.map((i) => [i.id, i.verdict, i.milestone])).toEqual([["I1", "create", null], ["I2", "later", "v1"]]);
  });

  test("a key the format does not know is refused, at the top and on an issue", () => {
    expect(() => parsePlan(JSON.stringify(PLAN({ labels: ["x"] })))).toThrow(/unknown key "labels"/);
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { assignee: "me" })] })))).toThrow(/I1.*unknown key "assignee"/);
  });

  test("a dependency the plan does not file is refused, and one filed after it too", () => {
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { depends_on: ["I9"] })] })))).toThrow(/depends on I9, which the plan does not file/);
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { depends_on: ["I2"] }), ISSUE("I2")] })))).toThrow(/depends on I2, which the plan files after it/);
  });

  test("a skipped verdict, a duplicate id, a bad repo or an empty plan is refused", () => {
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { verdict: "skip" })] })))).toThrow(/verdict must be create or later/);
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1"), ISSUE("I1")] })))).toThrow(/I1 appears twice/);
    expect(() => parsePlan(JSON.stringify(PLAN({ repo: "acme; rm -rf" })))).toThrow(/repo must be owner\/name/);
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [] })))).toThrow(/files nothing/);
    expect(() => parsePlan("{nope")).toThrow(PlanError);
  });

  test("the filed body ends with the issues it waits on, by number", () => {
    const [i1, i2] = parsePlan(JSON.stringify(PLAN())).issues;
    expect(bodyOf(i1!, {})).toBe("Body I1.\n");
    expect(bodyOf(i2!, { I1: 101 })).toBe("Body I2.\n\nDepends on #101.\n");
    expect(() => bodyOf(i2!, {})).toThrow(/no issue number yet/);
  });

  test("assignees are read as logins, and a plan without them has none", () => {
    const p = parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { assignees: ["alice", "bob-x"] }), ISSUE("I2")] })));
    expect(p.issues.map((i) => i.assignees)).toEqual([["alice", "bob-x"], []]);
    for (const bad of ["alice", [7], ["a b"], [""]]) expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { assignees: bad })] })))).toThrow(/I1.*assignees must be a list of logins/);
  });

  test("the dry run's create line names the assignees", () => {
    expect(describePlan(parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { assignees: ["alice", "bob"], milestone: "v1" })] }))))[0]).toBe('I1: create "Title I1" in milestone v1, assigned to alice, bob');
  });

  test("the dry run's lines name every write a real run makes", () => {
    expect(describePlan(parsePlan(JSON.stringify(PLAN())))).toEqual([
      'I1: create "Title I1"', "I1: sub-issue of #10", "I1: board 3 -> Ready",
      'I2: create "Title I2" in milestone v1, depends on I1', "I2: sub-issue of #10", "I2: board 3 -> Backlog",
    ]);
  });
});

describe("dry run first, then the writes", () => {
  test("a dry run reads GitHub, writes nothing to it, and records the digest of the bytes it read", async () => {
    const p = planFile(), gh = fakeGh();
    const lines = await dryRun(p, gh.run);
    expect(lines).toHaveLength(6);
    expect(gh.writes()).toEqual([]);
    expect(JSON.parse(readFileSync(`${p}.dryrun.json`, "utf8")).digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test("a dry run fails on a milestone the repository lacks or a closed or missing parent, and records no receipt", async () => {
    for (const [opts, msg] of [[{ milestones: ["v2"] }, /milestone "v1" does not exist/], [{ parentState: "CLOSED" }, /parent #10 is closed/], [{ parentState: "missing" }, /parent #10 does not exist/]] as const) {
      const p = planFile(), gh = fakeGh(opts);
      await expect(dryRun(p, gh.run)).rejects.toThrow(msg);
      expect(existsSync(`${p}.dryrun.json`)).toBe(false);
      expect(gh.writes()).toEqual([]);
    }
  });

  test("a dry run refuses a login that cannot be assigned in the repository, and records no receipt", async () => {
    const p = planFile(PLAN({ issues: [ISSUE("I1", { assignees: ["alice", "ghost"] })] })), gh = fakeGh({ noAssignee: "ghost" });
    await expect(dryRun(p, gh.run)).rejects.toThrow(/I1: ghost cannot be assigned in acme\/widgets/);
    expect(existsSync(`${p}.dryrun.json`)).toBe(false);
    expect(gh.writes()).toEqual([]);
  });

  test("the dry run's assignee check skips an issue already recorded in applied.json", async () => {
    const plan = parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { assignees: ["ghost"] }), ISSUE("I2", { assignees: ["ghost"] })] })));
    const gh = fakeGh({ noAssignee: "ghost" });
    const { problems } = await inspect(plan, gh.run, { issues: { I1: { number: 100, linked: true, status: true } } } as any);
    expect(problems.filter((x) => /cannot be assigned/.test(x))).toEqual(["I2: ghost cannot be assigned in acme/widgets"]);
  });

  test("the real run creates the issue with each assignee as its own --assignee", async () => {
    const p = planFile(PLAN({ issues: [ISSUE("I1", { assignees: ["alice", "bob"] }), ISSUE("I2")] })), gh = fakeGh();
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    const creates = gh.calls.filter((c) => c[0] === "issue" && c[1] === "create");
    const flags = (c: string[]) => c.flatMap((x, k) => (x === "--assignee" ? [c[k + 1]] : []));
    expect([flags(creates[0]!), flags(creates[1]!)]).toEqual([["alice", "bob"], []]);
  });

  test("a real run without a dry run writes nothing", async () => {
    const p = planFile(), gh = fakeGh();
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/no dry run/);
    expect(gh.calls).toEqual([]);
  });

  test("a plan edited after its dry run is refused before any call", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    writeFileSync(p, JSON.stringify(PLAN({ parent: 11 })));
    gh.calls.length = 0;
    await expect(apply(p, gh.run, quiet)).rejects.toThrow(/changed since its dry run/);
    expect(gh.calls).toEqual([]);
  });

  test("the real run files in dependency order, links each under the parent, and sets status from the verdict", async () => {
    const p = planFile(), gh = fakeGh();
    await dryRun(p, gh.run);
    const a = await apply(p, gh.run, quiet);
    expect(a.issues).toEqual({ I1: { number: 100, linked: true, status: true }, I2: { number: 101, linked: true, status: true } });
    const creates = gh.calls.filter((c) => c[1] === "create");
    expect(creates.map((c) => c[c.indexOf("--title") + 1])).toEqual(["Title I1", "Title I2"]);
    expect(creates[1]).toContain("--milestone");
    expect(gh.bodies).toEqual(["Body I1.\n", "Body I2.\n\nDepends on #100.\n"]);
    expect(gh.calls.filter((c) => c[1] === "-X").map((c) => c.slice(3))).toEqual([["repos/acme/widgets/issues/10/sub_issues", "-F", "sub_issue_id=9100"], ["repos/acme/widgets/issues/10/sub_issues", "-F", "sub_issue_id=9101"]]);
    expect(gh.calls.filter((c) => c[1] === "item-edit").map((c) => c[c.length - 1])).toEqual(["R", "B"]);
  });

  test("a run cut short resumes where it stopped and never files an issue twice", async () => {
    const p = planFile(), first = fakeGh({ failCreateAt: 1 });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/network down/);
    const rec = JSON.parse(readFileSync(`${p}.applied.json`, "utf8"));
    expect(rec.issues).toEqual({ I1: { number: 100, linked: true, status: true }, I2: { number: null, linked: false, status: false } });
    // the reader looked: I2 is not on GitHub, so they remove its entry, as the refusal tells them to
    delete rec.issues.I2;
    writeFileSync(`${p}.applied.json`, JSON.stringify(rec));
    // the second run numbers from 200, so a dependency line naming #100 can only come from the record
    const second = fakeGh({ start: 200 });
    const a = await apply(p, second.run, quiet);
    expect(second.calls.filter((c) => c[1] === "create").map((c) => c[c.indexOf("--title") + 1])).toEqual(["Title I2"]);
    expect(a.issues.I2!.number).toBe(200);
    expect(second.bodies).toEqual(["Body I2.\n\nDepends on #100.\n"]);
  });

  test("a plan with no parent and no board only creates", async () => {
    const p = planFile(PLAN({ parent: null, board: null })), gh = fakeGh();
    await dryRun(p, gh.run);
    await apply(p, gh.run, quiet);
    expect(gh.writes().map((c) => c.slice(0, 2).join(" "))).toEqual(["issue create", "issue create"]);
  });

  test("a create whose link then fails is recorded unlinked, and the rerun links it without filing it again", async () => {
    const p = planFile(), first = fakeGh({ failLink: true });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/sub-issue refused/);
    expect(JSON.parse(readFileSync(`${p}.applied.json`, "utf8")).issues).toEqual({ I1: { number: 100, linked: false, status: false } });
    const second = fakeGh({ start: 200 });
    const a = await apply(p, second.run, quiet);
    expect(second.calls.filter((c) => c[1] === "create").map((c) => c[c.indexOf("--title") + 1])).toEqual(["Title I2"]);
    expect(second.calls.filter((c) => c[1] === "-X").map((c) => c[c.length - 1])).toEqual(["sub_issue_id=9100", "sub_issue_id=9200"]);
    expect(a.issues).toEqual({ I1: { number: 100, linked: true, status: true }, I2: { number: 200, linked: true, status: true } });
  });

  test("a create gh never confirmed stops the rerun instead of filing the issue twice", async () => {
    for (const first of [fakeGh({ failCreateAt: 0 }), fakeGh({ createReply: "something went wrong" })]) {
      const p = planFile();
      await dryRun(p, first.run);
      await expect(apply(p, first.run, quiet)).rejects.toThrow();
      expect(JSON.parse(readFileSync(`${p}.applied.json`, "utf8")).issues).toEqual({ I1: { number: null, linked: false, status: false } });
      const second = fakeGh();
      await expect(apply(p, second.run, quiet)).rejects.toThrow(/sent and never confirmed/);
      expect(second.writes()).toEqual([]);
    }
  });

  test("an id the board would refuse never names a file, and the run leaves no temp file behind", async () => {
    for (const bad of ["../../escaped", "a/b", "I 1", ""]) {
      expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE(bad)] })))).toThrow(/id must be a letter/);
    }
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("G-A1")] })))).not.toThrow();
    const p = planFile(), gh = fakeGh();
    let dir = "";
    const spy = async (args: string[]) => { if (args[1] === "create") dir = dirname(args[args.indexOf("--body-file") + 1]!); return gh.run(args); };
    await dryRun(p, spy);
    await apply(p, spy, quiet);
    expect(basename(gh.calls.find((c) => c[1] === "create")!.at(-1)!)).not.toContain("I1");
    expect(existsSync(dir)).toBe(false);
  });

  test("reworded is true or false, never a word", () => {
    expect(() => parsePlan(JSON.stringify(PLAN({ issues: [ISSUE("I1", { reworded: "yes" })] })))).toThrow(/reworded must be true or false/);
  });

  test("a link that landed before the board failed is recorded, and the rerun does not link it again", async () => {
    const p = planFile(), first = fakeGh({ failStatus: true });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/board unreachable/);
    expect(JSON.parse(readFileSync(`${p}.applied.json`, "utf8")).issues).toEqual({ I1: { number: 100, linked: true, status: false } });
    const second = fakeGh({ start: 200 });
    await apply(p, second.run, quiet);
    expect(second.calls.filter((c) => c[1] === "-X").map((c) => c[c.length - 1])).toEqual(["sub_issue_id=9200"]);
  });

  test("a plan edited after a partial run is a new plan: its dry run and its apply both refuse", async () => {
    const p = planFile(), first = fakeGh({ failLink: true });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/sub-issue refused/);
    // the reader changes I1's title: the record still says I1 is #100, which is now a different issue
    writeFileSync(p, JSON.stringify(PLAN({ issues: [ISSUE("I1", { title: "Add export" }), ISSUE("I2", { depends_on: ["I1"], verdict: "later", milestone: "v1" })] })));
    const second = fakeGh({ start: 200 });
    await expect(dryRun(p, second.run)).rejects.toThrow(/records a run of different plan bytes/);
    await expect(apply(p, second.run, quiet)).rejects.toThrow(/changed since its dry run|different plan bytes/);
    expect(second.writes()).toEqual([]);
  });

  test("GitHub changing between the dry run and the apply stops the apply before any write", async () => {
    const p = planFile();
    await dryRun(p, fakeGh().run);
    const later = fakeGh({ milestones: [] });
    await expect(apply(p, later.run, quiet)).rejects.toThrow(/preflight fails, nothing written:[\s\S]*milestone "v1" does not exist/);
    expect(later.writes()).toEqual([]);
  });

  test("a reply that is not an issue URL is named as such, never read as a number", async () => {
    for (const reply of ["something went wrong", "https://github.com/acme/widgets/pull/7\n", "https://github.com/acme/widgets/issues/\n"]) {
      const p = planFile(), gh = fakeGh({ createReply: reply });
      await dryRun(p, gh.run);
      await expect(apply(p, gh.run, quiet)).rejects.toThrow(/not an issue URL/);
    }
  });

  test("a dry run after an unconfirmed create says so, never #null", async () => {
    const p = planFile(), first = fakeGh({ failCreateAt: 0 });
    await dryRun(p, first.run);
    await expect(apply(p, first.run, quiet)).rejects.toThrow(/network down/);
    const lines = await dryRun(p, fakeGh().run);
    expect(lines[0]).toBe("I1: sent once and never confirmed; find it on GitHub and record it before the real run");
    expect(lines.join("\n")).not.toContain("#null");
  });
});
