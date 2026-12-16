import { describe, expect, test } from "bun:test";
import { addOrFindItem, type Runner } from "./Gh.ts";

const board = { owner: "acme", number: 4 };
const url = "https://github.com/acme/widgets/issues/630";

const exists = new Error("GraphQL: Content already exists in this project");
const graphql = (nodes: { id: string; project: { number: number; owner: { login: string } } }[]) => JSON.stringify({ data: { repository: { issue: { projectItems: { nodes } } } } });

/** A runner that answers by the gh subcommand and records every call. */
function runner(answers: { add: () => Promise<string>; api?: () => Promise<string> }): { run: Runner; calls: string[][] } {
  const calls: string[][] = [];
  const run: Runner = async (args) => {
    calls.push(args);
    if (args[0] === "project" && args[1] === "item-add") return answers.add();
    if (args[0] === "api") return (answers.api ?? (async () => { throw new Error("unexpected api call"); }))();
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { run, calls };
}

describe("addOrFindItem", () => {
  test("an issue not yet on the board is added and its new item is returned", async () => {
    const { run, calls } = runner({ add: async () => JSON.stringify({ id: "PVTI_new" }) });
    expect(await addOrFindItem(run, "acme/widgets", 630, url, board)).toEqual({ id: "PVTI_new" });
    expect(calls).toHaveLength(1);
  });

  test("an issue the board's auto-add already picked up is found, not refused", async () => {
    const { run, calls } = runner({
      add: async () => { throw exists; },
      api: async () => graphql([
        { id: "PVTI_other", project: { number: 9, owner: { login: "acme" } } },
        { id: "PVTI_here", project: { number: 4, owner: { login: "Acme" } } },
      ]),
    });
    expect(await addOrFindItem(run, "acme/widgets", 630, url, board)).toEqual({ id: "PVTI_here" });
    const api = calls.find((c) => c[0] === "api")!;
    expect(api).toContain("o=acme");
    expect(api).toContain("n=widgets");
    expect(api).toContain("i=630");
  });

  test("the same project number under another owner is not this board's item", async () => {
    const { run } = runner({
      add: async () => { throw exists; },
      api: async () => graphql([{ id: "PVTI_elsewhere", project: { number: 4, owner: { login: "someone-else" } } }]),
    });
    await expect(addOrFindItem(run, "acme/widgets", 630, url, board)).rejects.toBe(exists);
  });

  test("an error other than 'already exists' is never searched around", async () => {
    const boom = new Error("HTTP 502: Bad Gateway");
    const { run, calls } = runner({ add: async () => { throw boom; } });
    await expect(addOrFindItem(run, "acme/widgets", 630, url, board)).rejects.toBe(boom);
    expect(calls.every((c) => c[0] !== "api")).toBe(true);
  });

  test("'already exists' with no matching item surfaces the original error", async () => {
    const { run } = runner({ add: async () => { throw exists; }, api: async () => graphql([]) });
    await expect(addOrFindItem(run, "acme/widgets", 630, url, board)).rejects.toBe(exists);
  });
});
