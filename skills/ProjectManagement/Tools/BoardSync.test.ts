import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type IssueClass,
  type JudgedLedger,
  type SweepIssue,
  type SweepOptions,
  type SweepPr,
  SWEEP_DEFAULTS,
  classifyIssue,
  driftReasons,
  sweepVerdict,
} from "./BoardSync.ts";

/**
 * Computed fixtures: each generator builds issues that belong to one class by
 * construction, in a count drawn from the table below. Expectations are the table,
 * never a number read back from the function under test, so removing any rule in
 * `classifyIssue` or `sweepVerdict` moves a count off its expected value.
 */
const NOW = Date.parse("2026-09-29T12:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const OPTS: SweepOptions = { now: NOW, ...SWEEP_DEFAULTS, anchorDate: day(20) };

let seq = 0;
function issue(over: Partial<SweepIssue>): SweepIssue {
  seq++;
  return {
    number: seq,
    title: `issue ${seq}`,
    updatedAt: day(1),
    signal: "no-activity",
    openPrs: [],
    closingPrs: [],
    inflightClosingPrs: [],
    boardStatus: "Backlog",
    onBoard: true,
    ...over,
  };
}

const MAKERS: Record<IssueClass, (() => SweepIssue)[]> = {
  landed: [
    () => issue({ signal: "landed-closing", closingPrs: [900] }),
    // landed outranks board drift: the close is the fix, not the board.
    () => issue({ signal: "landed-closing", closingPrs: [901], boardStatus: "Done" }),
  ],
  drifted: [
    () => issue({ onBoard: false, boardStatus: null }),
    () => issue({ boardStatus: "Done" }),
    () => issue({ signal: "work-in-flight", inflightClosingPrs: [50], openPrs: [50], boardStatus: "Backlog" }),
    () => issue({ boardStatus: "In Progress" }),
    // drift outranks fog: the board disagreement is the firmer finding.
    () => issue({ signal: "landed-mentioned", boardStatus: "Done" }),
  ],
  fog: [
    () => issue({ signal: "landed-mentioned" }),
    () => issue({ signal: "inflight-mentioned", openPrs: [51] }),
  ],
  stale: [
    () => issue({ updatedAt: day(SWEEP_DEFAULTS.staleIssueDays + 1) }),
    () => issue({ updatedAt: day(400), onBoard: null, boardStatus: null }),
  ],
  live: [
    () => issue({ signal: "work-in-flight", inflightClosingPrs: [52], openPrs: [52], boardStatus: "In Review" }),
    () => issue({ signal: "work-in-flight", boardStatus: "In Progress" }),
    () => issue({ updatedAt: day(SWEEP_DEFAULTS.staleIssueDays - 1) }),
    // no board at all: board rules must not fire.
    () => issue({ onBoard: null, boardStatus: null }),
  ],
};

const PLAN: Record<IssueClass, number> = { landed: 3, drifted: 7, fog: 4, stale: 5, live: 6 };

function build(): { issues: SweepIssue[]; expected: Map<number, IssueClass> } {
  const issues: SweepIssue[] = [];
  const expected = new Map<number, IssueClass>();
  for (const cls of Object.keys(PLAN) as IssueClass[]) {
    for (let k = 0; k < PLAN[cls]; k++) {
      const i = MAKERS[cls][k % MAKERS[cls].length]();
      issues.push(i);
      expected.set(i.number, cls);
    }
  }
  return { issues, expected };
}

function pr(over: Partial<SweepPr>): SweepPr {
  seq++;
  return {
    number: 1000 + seq,
    title: `pr ${seq}`,
    state: "MERGED",
    isDraft: false,
    mergedAt: day(1),
    updatedAt: day(1),
    issueRefs: [],
    closesRefs: [],
    ...over,
  };
}

describe("classifyIssue", () => {
  test("every generated issue lands in the class it was built for", () => {
    const { issues, expected } = build();
    for (const i of issues) expect(classifyIssue(i, OPTS).class).toBe(expected.get(i.number) as IssueClass);
  });

  test("the stale threshold is a strict boundary, read from options", () => {
    const i = issue({ updatedAt: day(10) });
    expect(classifyIssue(i, { ...OPTS, staleIssueDays: 9 }).class).toBe("stale");
    expect(classifyIssue(i, { ...OPTS, staleIssueDays: 10 }).class).toBe("live");
  });

  test("a drifted issue names every reason, not just the first", () => {
    const i = issue({ boardStatus: "Done", onBoard: false });
    expect(driftReasons(i).length).toBe(2);
  });
});

describe("sweepVerdict", () => {
  const { issues } = build();
  const openNums = issues.map((i) => i.number);
  const closedIssue = 99_999;

  const prs: SweepPr[] = [
    // since the anchor, closes an open issue: unreconciled, closing
    pr({ closesRefs: [openNums[0]], issueRefs: [openNums[0]] }),
    // since the anchor, mentions an open issue only: unreconciled, mention-only
    pr({ issueRefs: [openNums[1]] }),
    // since the anchor, references only a closed issue: reconciled
    pr({ closesRefs: [closedIssue], issueRefs: [closedIssue] }),
    // before the anchor: outside the window even though it closes an open issue
    pr({ mergedAt: day(30), closesRefs: [openNums[2]] }),
    // open and idle past the threshold: stale
    pr({ state: "OPEN", mergedAt: null, updatedAt: day(SWEEP_DEFAULTS.stalePrDays + 5) }),
    pr({ state: "OPEN", mergedAt: null, isDraft: true, updatedAt: day(200) }),
    // open and recent: not stale
    pr({ state: "OPEN", mergedAt: null, updatedAt: day(2) }),
  ];
  const orphans = [
    { name: "origin/feat/12-x", ahead: 3, lastCommit: "2026-09-01", issueRef: 12, signal: "orphan-branch" },
    { name: "origin/spike", ahead: 1, lastCommit: "2026-09-01", issueRef: null, signal: "untracked-work" },
    { name: "origin/spike2", ahead: 2, lastCommit: "2026-09-01", issueRef: null, signal: "untracked-work" },
    { name: "origin/fix/9", ahead: 4, lastCommit: "2026-09-01", issueRef: 9, signal: "pr-closed-unmerged" },
  ];
  const board = {
    itemsForClosedIssues: [
      { issue: 500, status: "In Review", title: "a" },
      { issue: 501, status: "Done", title: "b" },
    ],
    itemsWithoutIssue: [{}, {}, {}],
  };

  const v = sweepVerdict({ issues, orphanBranches: orphans, prs, board, remoteStale: false }, OPTS);

  test("open issues are counted by class exactly as planned", () => {
    const { open, ...byClass } = v.counts.issues;
    expect(byClass).toEqual(PLAN);
    expect(open).toBe(Object.values(PLAN).reduce((a, b) => a + b, 0));
  });

  test("live issues are omitted from the detail list, every other class is kept", () => {
    expect(v.issues.length).toBe(v.counts.issues.open - PLAN.live);
    expect(v.issues.every((i) => i.class !== "live")).toBe(true);
  });

  test("orphan branches are counted by kind", () => {
    expect(v.counts.orphanBranches).toEqual({
      total: orphans.length,
      "orphan-branch": 1,
      "untracked-work": 2,
      "pr-closed-unmerged": 1,
      landedByMergedPr: 0,
    });
  });

  test("merged PRs are windowed by the anchor and reconciled against open issues", () => {
    // Both open issues it names are landed findings themselves, so both PRs are
    // their evidence (coveredByIssues) rather than findings of their own.
    expect(v.counts.mergedPrs).toEqual({ sinceAnchor: 3, unreconciled: 2, unreconciledClosing: 1, unreconciledMentionOnly: 1, coveredByIssues: 2 });
    expect(v.unreconciledMergedPrs.length).toBe(0);
  });

  test("with no anchor every merged PR is in the window", () => {
    const all = sweepVerdict({ issues, orphanBranches: [], prs, board: null, remoteStale: false }, { ...OPTS, anchorDate: null });
    expect(all.counts.mergedPrs.sinceAnchor).toBe(4);
    expect(all.counts.mergedPrs.unreconciled).toBe(3);
  });

  test("stale PRs are open and idle past the threshold, drafts included", () => {
    expect(v.counts.stalePrs).toBe(2);
    expect(v.stalePrs.filter((p) => p.isDraft).length).toBe(1);
  });

  test("board items for closed issues are drift only when not Done; drafts are not drift", () => {
    expect(v.counts.board).toEqual({ closedIssuesNotDone: 1, itemsWithoutIssue: 3 });
  });

  test("drift total is the sum of every non-live finding", () => {
    // Unreconciled merged PRs add nothing here: both are covered by landed findings.
    const expected = PLAN.landed + PLAN.drifted + PLAN.fog + PLAN.stale + orphans.length + 0 + 2 + 1;
    expect(v.drift).toBe(expected);
    expect(v.overall).toBe("drift");
  });

  test("a repo with only live issues and nothing else is clean", () => {
    const live = Array.from({ length: PLAN.live }, (_, k) => MAKERS.live[k % MAKERS.live.length]());
    const clean = sweepVerdict({ issues: live, orphanBranches: [], prs: [], board: null, remoteStale: false }, OPTS);
    expect(clean.overall).toBe("clean");
    expect(clean.drift).toBe(0);
    expect(clean.counts.board).toBeNull();
  });
});

describe("judged ledger", () => {
  const fogIssue = issue({ signal: "inflight-mentioned", openPrs: [7] });
  // The PR also names a live issue, so it is not merely evidence for the fog one.
  const liveIssue = issue({ signal: "work-in-flight", boardStatus: "In Progress" });
  const mentionPr = pr({ issueRefs: [fogIssue.number, liveIssue.number] });
  const input = { issues: [fogIssue, liveIssue], orphanBranches: [], prs: [mentionPr], board: null, remoteStale: false };
  const first = sweepVerdict(input, OPTS);
  const ledgerFrom = (v: typeof first): JudgedLedger =>
    Object.fromEntries(
      [...v.issues, ...v.unreconciledMergedPrs].map((f) => [f.key, { fingerprint: f.fingerprint, note: "overturned", judgedAt: day(0) }]),
    );

  test("an unjudged fog issue and mention-only PR are drift", () => {
    expect(first.drift).toBe(2);
    expect(first.issues[0].key).toBe(`issue:${fogIssue.number}`);
    expect(first.unreconciledMergedPrs[0].key).toBe(`merged-pr:${mentionPr.number}`);
  });

  test("a judged finding with unchanged evidence leaves drift but stays in the raw counts", () => {
    const v = sweepVerdict({ ...input, judged: ledgerFrom(first) }, OPTS);
    expect(v.overall).toBe("clean");
    expect(v.drift).toBe(0);
    expect(v.counts.issues.fog).toBe(1);
    expect(v.counts.acknowledged).toBe(2);
    expect(v.judged.acknowledged.map((a) => a.key).sort()).toEqual([`issue:${fogIssue.number}`, `merged-pr:${mentionPr.number}`].sort());
  });

  test("a change in the judged evidence brings the finding back and names it as changed", () => {
    const moved = { ...fogIssue, signal: "landed-mentioned", openPrs: [] };
    const v = sweepVerdict({ ...input, issues: [moved, liveIssue], judged: ledgerFrom(first) }, OPTS);
    expect(v.drift).toBe(1);
    expect(v.judged.changed).toEqual([`issue:${fogIssue.number}`]);
  });

  test("an acknowledged stale issue does not expire as the idle days grow", () => {
    const old = issue({ updatedAt: day(200) });
    const v1 = sweepVerdict({ ...input, issues: [old], prs: [] }, OPTS);
    const later = { ...OPTS, now: NOW + 30 * 86_400_000 };
    const v2 = sweepVerdict({ ...input, issues: [old], prs: [], judged: ledgerFrom(v1) }, later);
    expect(v1.drift).toBe(1);
    expect(v2.drift).toBe(0);
  });
});

/**
 * End to end over the assembled CLI: a real git repo with a bare origin, and a stub
 * `gh` on PATH serving fixture JSON. This is what covers the wiring from
 * `collectCrosswalk` into `sweepVerdict`, which the pure tests above cannot see.
 */
describe("CLI end to end", () => {
  const TOOL = join(import.meta.dir, "BoardSync.ts");
  const tmp = mkdtempSync(join(tmpdir(), "boardsync-e2e-"));
  const work = join(tmp, "work");
  const stub = join(tmp, "stub");
  const iso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

  const sh = (cmd: string[], cwd: string) => {
    const r = Bun.spawnSync(cmd, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString();
  };
  const writeFixtures = (prs: unknown[]) => {
    const staleIssue = { number: 1, title: "old", state: "OPEN", labels: [], milestone: null, assignees: [], createdAt: iso(300), updatedAt: iso(200) };
    const liveIssue = { number: 2, title: "fresh", state: "OPEN", labels: [], milestone: null, assignees: [], createdAt: iso(300), updatedAt: iso(1) };
    writeFileSync(join(stub, "issues.json"), JSON.stringify([staleIssue, liveIssue]));
    writeFileSync(join(stub, "prs.json"), JSON.stringify(prs));
  };
  const run = (args: string[]) => {
    // judge reads a saved verdict, so it takes no base or slug.
    const scope = args[0] === "judge" ? [] : ["--base", "origin/master", "--slug", "o/r"];
    const r = Bun.spawnSync(["bun", TOOL, ...args, "--repo", work, ...scope], {
      cwd: work,
      env: { ...process.env, PATH: `${stub}:${process.env.PATH}`, GH_STUB_DIR: stub, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
    });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };

  beforeAll(() => {
    mkdirSync(stub);
    writeFileSync(
      join(stub, "gh"),
      [
        "#!/bin/sh",
        'case "$1 $2" in',
        '  "issue list") cat "$GH_STUB_DIR/issues.json" ;;',
        '  "pr list") cat "$GH_STUB_DIR/prs.json" ;;',
        '  "project list") echo \'{"projects":[]}\' ;;',
        "  api*) echo '[]' ;;",
        "  *) echo \"stub gh: unhandled $*\" >&2; exit 1 ;;",
        "esac",
        "",
      ].join("\n"),
    );
    chmodSync(join(stub, "gh"), 0o755);
    writeFixtures([]);
    sh(["git", "init", "--bare", "-b", "master", join(tmp, "origin.git")], tmp);
    sh(["git", "clone", join(tmp, "origin.git"), work], tmp);
    sh(["git", "checkout", "-b", "master"], work);
    writeFileSync(join(work, ".gitignore"), ".local/\n");
    sh(["git", "add", ".gitignore"], work);
    sh(["git", "commit", "-m", "init"], work);
    sh(["git", "push", "-u", "origin", "master"], work);
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  test("sweep carries updatedAt through the crosswalk, so an idle issue reads stale", () => {
    const r = run(["sweep"]);
    expect(r.code).toBe(2);
    const v = JSON.parse(r.out);
    expect(v.counts.issues).toMatchObject({ open: 2, stale: 1, live: 1 });
    expect(v.issues.map((i: { key: string }) => i.key)).toEqual(["issue:1"]);
  });

  test("a non-numeric or missing threshold exits 1 instead of disabling a rule", () => {
    for (const bad of [["--stale-pr-days", "30d"], ["--stale-issue-days"]]) {
      const r = run(["sweep", ...bad]);
      expect(r.code).toBe(1);
      expect(r.err).toContain("whole number of days");
    }
  });

  test("judge records a finding, the next sweep is clean, and new evidence reopens it", () => {
    const verdictFile = join(tmp, "verdict.json");
    const ledger = join(tmp, "judged.json");
    writeFileSync(verdictFile, run(["sweep"]).out);
    const j = run(["judge", "--verdict", verdictFile, "--keys", "issue:1", "--note", "still wanted", "--judged", ledger]);
    expect(j.code).toBe(0);
    expect(run(["judge", "--verdict", verdictFile, "--keys", "issue:99", "--note", "x", "--judged", ledger]).code).toBe(1);

    const clean = run(["sweep", "--judged", ledger]);
    expect(clean.code).toBe(0);
    expect(JSON.parse(clean.out).judged.acknowledged[0].key).toBe("issue:1");

    writeFixtures([{ number: 5, title: "p", state: "OPEN", headRefName: "x", baseRefName: "master", isDraft: false, mergedAt: null, createdAt: iso(1), updatedAt: iso(1), body: "Part of #1" }]);
    const reopened = run(["sweep", "--judged", ledger]);
    writeFixtures([]);
    expect(reopened.code).toBe(2);
    expect(JSON.parse(reopened.out).judged.changed).toEqual(["issue:1"]);
  });

  test("commit anchors with an empty commit when .local/ is ignored, and refuses a dirty index", () => {
    const ok = run(["commit", "--changes", "1"]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.out).manifestTracked).toBe(false);
    expect(sh(["git", "log", "-1", "--format=%s"], work)).toStartWith("chore(board-sync)");
    expect(sh(["git", "show", "--name-only", "--format=", "HEAD"], work).trim()).toBe("");
    expect(existsSync(join(work, ".local/board-sync.json"))).toBe(true);

    writeFileSync(join(work, "other.txt"), "someone else's work\n");
    sh(["git", "add", "other.txt"], work);
    const refused = run(["commit", "--changes", "1"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("staged changes");
  });
});

/* ------------------------------------------------------------------------------
 * Regression fixes. Each test below was written against the
 * tool before its fix and failed there; the fixture is computed from the rule it
 * guards, never read back from the function under test.
 * ---------------------------------------------------------------------------- */

import * as BS from "./BoardSync.ts";

describe("drift rules, as measured on real boards", () => {
  test("status names match case-insensitively (R&O's option is 'In progress')", () => {
    const i = issue({ boardStatus: "In progress" });
    expect(classifyIssue(i, OPTS).class).toBe("drifted");
  });

  test("an item on the board with no Status is drift", () => {
    const i = issue({ boardStatus: "(no status)" });
    expect(classifyIssue(i, OPTS).class).toBe("drifted");
    expect(driftReasons(i).join(" ")).toContain("no Status");
  });

  test("a draft closing PR expects In Progress, a ready one expects In Review", () => {
    const draftInProgress = issue({ signal: "work-in-flight", inflightClosingPrs: [60], openPrs: [60], readyClosingPrs: [], boardStatus: "In progress" } as Partial<SweepIssue>);
    expect(classifyIssue(draftInProgress, OPTS).class).toBe("live");
    const draftBacklog = issue({ signal: "work-in-flight", inflightClosingPrs: [61], openPrs: [61], readyClosingPrs: [], boardStatus: "Backlog" } as Partial<SweepIssue>);
    expect(driftReasons(draftBacklog).join(" ")).toContain("In Progress");
    const readyInProgress = issue({ signal: "work-in-flight", inflightClosingPrs: [62], openPrs: [62], readyClosingPrs: [62], boardStatus: "In Progress" } as Partial<SweepIssue>);
    expect(classifyIssue(readyInProgress, OPTS).class).toBe("drifted");
  });

  test("fog and landed reasons name the PRs that caused them", () => {
    const i = issue({ signal: "landed-mentioned", mergedPrs: [202, 203] } as Partial<SweepIssue>);
    const r = classifyIssue(i, OPTS).reasons.join(" ");
    expect(r).toContain("#202");
    expect(r).toContain("#203");
  });
});

describe("issue references", () => {
  test("a cross-repo reference is not a local issue", () => {
    expect(BS.refsInText("Docs in h-REA/graphql-developer-docs#9, see #12")).toEqual([12]);
  });

  test("a same-repo qualified reference still counts when the slug is known", () => {
    expect(BS.refsInText("h-REA/hREA#5 and other/repo#6", "h-REA/hREA")).toEqual([5]);
  });
});

describe("verdict shape and dedupe", () => {
  test("a mention-only merged PR whose issues are already findings is evidence, not a second finding", () => {
    const fogIssue = issue({ signal: "landed-mentioned", mergedPrs: [] } as Partial<SweepIssue>);
    const p = pr({ issueRefs: [fogIssue.number] });
    (fogIssue as SweepIssue & { mergedPrs: number[] }).mergedPrs = [p.number];
    const v = sweepVerdict({ issues: [fogIssue], orphanBranches: [], prs: [p], board: null, remoteStale: false }, OPTS);
    expect(v.drift).toBe(1);
    expect(v.counts.mergedPrs.unreconciled).toBe(1);
    expect((v.counts.mergedPrs as Record<string, number>).coveredByIssues).toBe(1);
    expect(v.unreconciledMergedPrs.length).toBe(0);
  });

  test("a merged PR naming a live issue stays a finding", () => {
    const live = issue({ signal: "work-in-flight", boardStatus: "In Progress" });
    const p = pr({ issueRefs: [live.number] });
    const v = sweepVerdict({ issues: [live], orphanBranches: [], prs: [p], board: null, remoteStale: false }, OPTS);
    expect(v.unreconciledMergedPrs.map((x) => x.key)).toEqual([`merged-pr:${p.number}`]);
  });

  test("closing one of a merged PR's issues does not reopen its acknowledgement", () => {
    const a = issue({ signal: "work-in-flight", boardStatus: "In Progress" });
    const b = issue({ signal: "work-in-flight", boardStatus: "In Progress" });
    const p = pr({ issueRefs: [a.number, b.number] });
    const v1 = sweepVerdict({ issues: [a, b], orphanBranches: [], prs: [p], board: null, remoteStale: false }, OPTS);
    const ledger: JudgedLedger = { [`merged-pr:${p.number}`]: { fingerprint: v1.unreconciledMergedPrs[0].fingerprint, note: "x", judgedAt: day(0) } };
    const v2 = sweepVerdict({ issues: [a], orphanBranches: [], prs: [p], board: null, remoteStale: false, judged: ledger }, OPTS);
    expect(v2.drift).toBe(0);
    expect(v2.judged.changed).toEqual([]);
  });

  test("a fog acknowledgement survives a board status move but not a new merged mention", () => {
    const f = issue({ signal: "landed-mentioned", mergedPrs: [300], boardStatus: "Backlog" } as Partial<SweepIssue>);
    const base = { orphanBranches: [], prs: [], board: null, remoteStale: false };
    const v1 = sweepVerdict({ ...base, issues: [f] }, OPTS);
    const ledger: JudgedLedger = { [`issue:${f.number}`]: { fingerprint: v1.issues[0].fingerprint, note: "x", judgedAt: day(0) } };
    const moved = sweepVerdict({ ...base, issues: [{ ...f, boardStatus: "Ready" }], judged: ledger }, OPTS);
    expect(moved.drift).toBe(0);
    const mentioned = sweepVerdict({ ...base, issues: [{ ...f, mergedPrs: [300, 301] } as SweepIssue], judged: ledger }, OPTS);
    expect(mentioned.judged.changed).toEqual([`issue:${f.number}`]);
  });

  test("with no anchor, merged PRs older than the window stay out of the unreconciled list", () => {
    const live = issue({ signal: "work-in-flight", boardStatus: "In Progress" });
    const old = pr({ mergedAt: day(200), issueRefs: [live.number] });
    const input = { issues: [live], orphanBranches: [], prs: [old], board: null, remoteStale: false };
    expect(sweepVerdict(input, { ...OPTS, anchorDate: null }).counts.mergedPrs.sinceAnchor).toBe(0);
    expect(sweepVerdict(input, { ...OPTS, anchorDate: null, mergedWindowDays: 365 } as SweepOptions).counts.mergedPrs.sinceAnchor).toBe(1);
  });

  test("issue findings carry the evidence a judgment needs", () => {
    const f = issue({ signal: "landed-mentioned", mergedPrs: [77], boardStatus: "Backlog", milestone: "v1", labels: ["P1"] } as Partial<SweepIssue>);
    const v = sweepVerdict({ issues: [f], orphanBranches: [], prs: [], board: null, remoteStale: false }, OPTS);
    expect(v.issues[0]).toMatchObject({ updatedAt: f.updatedAt, boardStatus: "Backlog", mergedPrs: [77], milestone: "v1", labels: ["P1"] });
  });

  test("a stale PR names its base, head and the open PR it is stacked on", () => {
    const parent = pr({ state: "OPEN", mergedAt: null, headRefName: "feat/a", baseRefName: "dev" } as Partial<SweepPr>);
    const child = pr({ state: "OPEN", mergedAt: null, updatedAt: day(100), headRefName: "feat/b", baseRefName: "feat/a" } as Partial<SweepPr>);
    const v = sweepVerdict({ issues: [], orphanBranches: [], prs: [parent, child], board: null, remoteStale: false }, OPTS);
    expect(v.stalePrs[0]).toMatchObject({ baseRefName: "feat/a", headRefName: "feat/b", stackedOn: parent.number });
  });

  test("an ambiguous board with nothing else to report is incomplete, not clean", () => {
    const v = sweepVerdict({ issues: [], orphanBranches: [], prs: [], board: null, remoteStale: false, boardsAmbiguous: true } as Parameters<typeof sweepVerdict>[0], OPTS);
    expect(v.overall).toBe("incomplete");
  });
});

/** A second assembled-CLI suite with its own repo, so these fixtures never leak into the first. */
describe("CLI end to end: branches, boards and flags", () => {
  const TOOL = join(import.meta.dir, "BoardSync.ts");
  const tmp = mkdtempSync(join(tmpdir(), "boardsync-e2e2-"));
  const work = join(tmp, "work");
  const stub = join(tmp, "stub");
  const iso = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const sh = (cmd: string[], cwd: string) => {
    const r = Bun.spawnSync(cmd, { cwd, env: { ...process.env, ...env } });
    if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString();
  };
  const run = (args: string[], withBase = true) => {
    const extra = args[0] === "judge" ? [] : [...(withBase ? ["--base", "origin/master"] : []), "--slug", "o/r"];
    const r = Bun.spawnSync(["bun", TOOL, ...args, "--repo", work, ...extra], {
      cwd: work,
      env: { ...process.env, ...env, PATH: `${stub}:${process.env.PATH}`, GH_STUB_DIR: stub },
    });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const json = (r: { out: string; err: string }) => {
    try {
      return JSON.parse(r.out);
    } catch {
      throw new Error(`not JSON: ${r.out}\n${r.err}`);
    }
  };
  let squashHead = "";

  beforeAll(() => {
    mkdirSync(stub);
    writeFileSync(
      join(stub, "gh"),
      [
        "#!/bin/sh",
        'echo "$*" >> "$GH_STUB_DIR/calls.log"',
        'case "$1 $2" in',
        '  "issue list") cat "$GH_STUB_DIR/issues.json" ;;',
        '  "pr list") cat "$GH_STUB_DIR/prs.json" ;;',
        '  "project list") echo \'{"projects":[{"number":5,"title":"Work"},{"number":6,"title":"Other"}]}\' ;;',
        '  "api graphql") if [ -f "$GH_STUB_DIR/linked.json" ]; then cat "$GH_STUB_DIR/linked.json"; else echo \'{"data":{"repository":{"projectsV2":{"totalCount":0,"nodes":[]}}}}\'; fi ;;',
        '  "project item-list") cat "$GH_STUB_DIR/items.json" ;;',
        "  api*) echo '[]' ;;",
        "  *) echo \"stub gh: unhandled $*\" >&2; exit 1 ;;",
        "esac",
        "",
      ].join("\n"),
    );
    chmodSync(join(stub, "gh"), 0o755);
    writeFileSync(join(stub, "issues.json"), JSON.stringify([
      { number: 1, title: "live", state: "OPEN", labels: [], milestone: null, assignees: [], createdAt: iso(10), updatedAt: iso(1) },
      { number: 2, title: "done", state: "CLOSED", labels: [], milestone: null, assignees: [], createdAt: iso(10), updatedAt: iso(1) },
    ]));
    sh(["git", "init", "--bare", "-b", "master", join(tmp, "origin.git")], tmp);
    sh(["git", "clone", join(tmp, "origin.git"), work], tmp);
    sh(["git", "checkout", "-b", "master"], work);
    writeFileSync(join(work, ".gitignore"), ".local/\n");
    writeFileSync(join(work, "README.md"), "# r\n\nFixed in #2.\n");
    sh(["git", "add", "."], work);
    sh(["git", "commit", "-m", "init"], work);
    sh(["git", "push", "-u", "origin", "master"], work);
    // A branch squash-merged upstream: its commits never reach master.
    sh(["git", "checkout", "-b", "feat/squashed"], work);
    writeFileSync(join(work, "a.txt"), "a\n");
    sh(["git", "add", "a.txt"], work);
    sh(["git", "commit", "-m", "feat: a"], work);
    sh(["git", "push", "-u", "origin", "feat/squashed"], work);
    squashHead = sh(["git", "rev-parse", "HEAD"], work).trim();
    sh(["git", "checkout", "master"], work);
    // A ref from a remote that is not origin, ahead of the base.
    sh(["git", "update-ref", "refs/remotes/fork/spike", squashHead], work);
    // A LOCAL branch literally named origin/master makes %(refname:short) ambiguous.
    sh(["git", "branch", "origin/master", "master"], work);
    writeFileSync(join(stub, "prs.json"), JSON.stringify([
      { number: 7, title: "a", state: "MERGED", headRefName: "feat/squashed", headRefOid: squashHead, baseRefName: "master", isDraft: false, mergedAt: iso(2), createdAt: iso(3), updatedAt: iso(2), body: "Part of #1" },
      { number: 6, title: "first try", state: "CLOSED", headRefName: "feat/squashed", headRefOid: squashHead, baseRefName: "master", isDraft: false, mergedAt: null, createdAt: iso(5), updatedAt: iso(4), body: "" },
      { number: 8, title: "open", state: "OPEN", headRefName: "feat/open", headRefOid: "0", baseRefName: "master", isDraft: false, mergedAt: null, createdAt: iso(1), updatedAt: iso(1), body: "Closes #1" },
    ]));
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  test("a squash-merged branch is not an orphan, even with an older closed PR on the same head", () => {
    const v = json(run(["sweep"]));
    expect(v.orphanBranches.map((b: { name: string }) => b.name)).not.toContain("origin/feat/squashed");
    expect(v.counts.orphanBranches.total).toBe(0);
  });

  test("branches from a remote other than origin are never orphans", () => {
    const v = json(run(["sweep"]));
    expect(v.orphanBranches.map((b: { name: string }) => b.name)).not.toContain("fork/spike");
  });

  test("a local branch named origin/master does not fake remote staleness", () => {
    const v = json(run(["sweep"]));
    expect(v.remoteStale).toBe(false);
  });

  test("boards come from the repo's own links: an owner with two unrelated boards means no board, not ambiguity", () => {
    const v = json(run(["sweep"]));
    expect(v.boards).toMatchObject({ found: 0, ambiguous: false, selected: null });
  });

  test("--board none is accepted, --board abc exits 1 before any network call", () => {
    const none = json(run(["sweep", "--board", "none"]));
    expect(none.boards.none).toBe(true);
    rmSync(join(stub, "calls.log"), { force: true });
    const bad = run(["sweep", "--board", "abc"]);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("--board");
    expect(existsSync(join(stub, "calls.log"))).toBe(false);
  });

  test("an unknown flag exits 1 instead of being ignored", () => {
    const r = run(["sweep", "--stale-pr-day", "5"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("stale-pr-day");
  });

  test("sweep echoes the closing verbs", () => {
    const v = json(run(["sweep"]));
    expect(v.closingVerbs.source).toBe("default");
  });

  test("the fallback warning is dropped when the open-PR graph settled the base", () => {
    const v = json(run(["sweep"], false));
    expect(v.baseSource).toBe("pr-graph-root");
    expect(v.warnings.join("\n")).not.toContain("fell back");
  });

  test("a linked board holding no issue of this repo is not read, so issues are not all 'not on the board'", () => {
    writeFileSync(join(stub, "linked.json"), JSON.stringify({ data: { repository: { projectsV2: { nodes: [{ number: 4, title: "MMR" }] } } } }));
    // A draft and a Done item for the repo's CLOSED issue #2: a finished board, like hREA's MMR.
    writeFileSync(join(stub, "items.json"), JSON.stringify({ items: [
      { id: "a", title: "draft", status: "Todo", content: { type: "DraftIssue" } },
      { id: "b", title: "done", status: "Done", content: { type: "Issue", number: 2, repository: "o/r" } },
    ] }));
    const v = json(run(["sweep"]));
    rmSync(join(stub, "linked.json"));
    expect(v.boards.selected).toBeNull();
    expect(v.counts.issues.drifted).toBe(0);
    expect(v.warnings.join("\n")).toContain("holds no open issue");
  });

  test("an open PR on a branch that merged and never moved gets a retarget warning; a base that moved on does not", () => {
    // feat/squashed's origin tip is still the merged PR #7's head.
    writeFileSync(join(stub, "prs.json"), JSON.stringify([
      { number: 7, title: "a", state: "MERGED", headRefName: "feat/squashed", headRefOid: squashHead, baseRefName: "master", isDraft: false, mergedAt: iso(2), createdAt: iso(3), updatedAt: iso(2), body: "" },
      { number: 9, title: "on top", state: "OPEN", headRefName: "feat/child", headRefOid: "0", baseRefName: "feat/squashed", isDraft: false, mergedAt: null, createdAt: iso(1), updatedAt: iso(1), body: "" },
      { number: 10, title: "main line", state: "OPEN", headRefName: "feat/other", headRefOid: "0", baseRefName: "master", isDraft: false, mergedAt: null, createdAt: iso(1), updatedAt: iso(1), body: "" },
    ]));
    const finished = json(run(["sweep"], false));
    expect(finished.warnings.join("\n")).toContain("retarget");
    expect(finished.base).toBe("origin/master");
    // The same branch, merged once but moved since (hREA's sprout after #185): no warning.
    writeFileSync(join(stub, "prs.json"), JSON.stringify([
      { number: 7, title: "a", state: "MERGED", headRefName: "feat/squashed", headRefOid: "1111111111111111111111111111111111111111", baseRefName: "master", isDraft: false, mergedAt: iso(2), createdAt: iso(3), updatedAt: iso(2), body: "" },
      { number: 9, title: "on top", state: "OPEN", headRefName: "feat/child", headRefOid: "0", baseRefName: "feat/squashed", isDraft: false, mergedAt: null, createdAt: iso(1), updatedAt: iso(1), body: "" },
    ]));
    const moved = json(run(["sweep"], false));
    expect(moved.warnings.join("\n")).not.toContain("retarget");
    expect(moved.base).toBe("origin/feat/squashed");
  });

  test("judge records a disposition, and --class records a whole class at once", () => {
    const verdictFile = join(tmp, "v.json");
    const ledger = join(tmp, "j.json");
    writeFileSync(join(stub, "issues.json"), JSON.stringify([
      { number: 1, title: "old a", state: "OPEN", labels: [], milestone: null, assignees: [], createdAt: iso(300), updatedAt: iso(200) },
      { number: 3, title: "old b", state: "OPEN", labels: [], milestone: null, assignees: [], createdAt: iso(300), updatedAt: iso(200) },
    ]));
    writeFileSync(join(stub, "prs.json"), "[]");
    writeFileSync(verdictFile, run(["sweep", "--judged", ledger]).out);
    const j = run(["judge", "--verdict", verdictFile, "--class", "stale", "--disposition", "deliberate", "--note", "roadmap, per work:x", "--judged", ledger]);
    expect(j.code).toBe(0);
    expect(json(j).recorded.sort()).toEqual(["issue:1", "issue:3"]);
    const after = json(run(["sweep", "--judged", ledger]));
    expect(after.judged.acknowledged.map((a: { disposition: string }) => a.disposition)).toEqual(["deliberate", "deliberate"]);
    expect(run(["judge", "--verdict", verdictFile, "--keys", "issue:1", "--disposition", "maybe", "--note", "x", "--judged", ledger]).code).toBe(1);
  });
});
