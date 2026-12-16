import { describe, expect, test } from "bun:test";
import { QUERY, type EpicIssue, checkEpicLinks, describeRead, epicLines, listedMembers, summarize, toIssues } from "./EpicLinks.ts";

const issue = (o: Partial<EpicIssue> & { number: number }): EpicIssue => ({
  title: `Issue ${o.number}`,
  body: "",
  labels: [],
  parent: null,
  fieldEpic: null,
  ...o,
});

const epic = (members: number[]) =>
  issue({ number: 10, title: "Epic: Skills", labels: ["epic"], body: `Goal.\n\n## Members\n\n${members.map((m) => `- #${m}`).join("\n")}\n` });
const member = (o: Partial<EpicIssue> = {}) =>
  issue({ number: 11, parent: 10, fieldEpic: "Skills", body: "Do it.\n\n## Related\n\nEpic: #10\n", ...o });
const kinds = (issues: EpicIssue[]) => checkEpicLinks(issues).map((x) => x.kind);

describe("parsing", () => {
  test("Members lists only the Members section", () => {
    expect(listedMembers("## Members\n- #3\n- #4\n\n## Other\n- #9")).toEqual([3, 4]);
  });
  test("an Epic line counts only under ## Related", () => {
    expect(epicLines("## Related\n\nEpic: #10\n")).toEqual([10]);
    expect(epicLines("Epic: #10\n")).toEqual([]);
  });
});

describe("review findings", () => {
  test("a board Epic value with no epic issue is reported, per item", () => {
    const f = checkEpicLinks([issue({ number: 1, fieldEpic: "Infra" })]);
    expect(f.map((x) => x.kind)).toEqual(["no-epic-issue"]);
    expect(f[0].issue).toBe(1);
    expect(f[0].message).toContain("Infra");
  });
  test("an Epic: issue without the epic label still works as an epic and is reported", () => {
    const e = { ...epic([11]), labels: [] as string[] };
    expect(kinds([e, member()])).toEqual(["epic-unlabelled"]);
  });
  test("a cross-repo reference stays distinct from a bare one", () => {
    expect(listedMembers("## Members\n- other/repo#3\n- #4\n- owner/x#5")).toEqual([4]);
    const listedForeign = { ...epic([]), body: "## Members\n- other/repo#11\n" };
    expect(kinds([listedForeign, member()])).toEqual(["not-listed"]);
  });
  test("the query reads open and closed issues", () => {
    expect(QUERY).toContain("states: [OPEN, CLOSED]");
  });
  test("summarize counts what was read, so an empty check reads as empty", () => {
    expect(summarize([])).toEqual({ epics: 0, listedMembers: 0, itemsWithEpicValue: 0 });
    expect(describeRead(summarize([]))).toContain("Nothing to check");
    const r = summarize([epic([11]), member()]);
    expect(r).toEqual({ epics: 1, listedMembers: 1, itemsWithEpicValue: 1 });
    expect(describeRead(r)).toContain("1 epics, 1 listed members, 1 items");
    expect(describeRead(r)).not.toContain("Nothing to check");
  });
});

describe("checkEpicLinks", () => {
  test("four places agreeing is clean", () => {
    expect(checkEpicLinks([epic([11]), member()])).toEqual([]);
  });
  test("a member listed and lined but not a sub-issue is flagged", () => {
    expect(kinds([epic([11]), member({ parent: null })])).toEqual(["no-sub-issue-link"]);
  });
  test("a sub-issue the epic body does not list is flagged", () => {
    expect(kinds([epic([]), member()])).toEqual(["not-listed"]);
  });
  test("a member without its Epic line, or with another epic's, is flagged", () => {
    expect(kinds([epic([11]), member({ body: "Do it." })])).toEqual(["missing-epic-line"]);
    expect(kinds([epic([11]), member({ body: "## Related\n\nEpic: #99\n" })])).toEqual(["missing-epic-line"]);
  });
  test("a board field that differs from the parent, or is empty, is flagged", () => {
    expect(kinds([epic([11]), member({ fieldEpic: "Memory" })]).sort()).toEqual(["field-differs", "no-epic-issue"]);
    expect(kinds([epic([11]), member({ fieldEpic: null })])).toEqual(["field-differs"]);
  });
  test("a field naming an epic is itself a claim, so a missing link is found from the board side", () => {
    expect(kinds([epic([]), issue({ number: 12, fieldEpic: "Skills" })]).sort()).toEqual([
      "missing-epic-line",
      "no-sub-issue-link",
      "not-listed",
    ]);
  });
  test("an issue with no epic anywhere is not a finding", () => {
    expect(checkEpicLinks([epic([11]), member(), issue({ number: 20 })])).toEqual([]);
  });
  test("a closed member absent from the input is skipped", () => {
    expect(checkEpicLinks([epic([11, 77]), member()])).toEqual([]);
  });
});

describe("toIssues", () => {
  test("reads the parent, labels and only the chosen board's Epic value", () => {
    const [i] = toIssues(
      [
        {
          number: 5,
          title: "t",
          body: null,
          labels: { nodes: [{ name: "epic" }] },
          parent: { number: 2 },
          projectItems: {
            nodes: [
              { project: { number: 3 }, fieldValueByName: { name: "Other" } },
              { project: { number: 7 }, fieldValueByName: { name: "Skills" } },
            ],
          },
        },
      ],
      7,
    );
    expect(i).toEqual({ number: 5, title: "t", body: "", labels: ["epic"], parent: 2, fieldEpic: "Skills" });
  });
});
