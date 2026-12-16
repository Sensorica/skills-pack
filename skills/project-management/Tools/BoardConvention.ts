#!/usr/bin/env bun
/**
 * BoardConvention.ts - apply the board convention (../BoardConvention.md) to a GitHub
 * Projects V2 board, idempotently.
 *
 *   bun BoardConvention.ts snapshot --owner <login> --number <n>
 *   bun BoardConvention.ts apply --config <file.json> [--dry-run] [--json] [--state <snapshot.json>]
 *
 * The planner is pure: state + config in, mutations + UI steps out. A board that
 * already conforms plans zero mutations. Every single-select update passes each
 * existing option's id, because updateProjectV2Field replaces the option list and
 * an option sent without its id is a new option: every item's value is lost.
 *
 * Shell safety: execFile with argument arrays only, never string interpolation.
 */

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/* ------------------------------------------------------------ convention ---- */

export type Color = "GRAY" | "BLUE" | "GREEN" | "YELLOW" | "ORANGE" | "RED" | "PINK" | "PURPLE";
export type Layout = "TABLE_LAYOUT" | "BOARD_LAYOUT" | "ROADMAP_LAYOUT";

export interface OptionSpec {
  name: string;
  color: Color;
  description: string;
}

/** Order is the column order on the board. The reference board is a small volunteer project. */
export const STATUS_OPTIONS: readonly OptionSpec[] = [
  { name: "Backlog", color: "GRAY", description: "Planned for a later milestone, or waiting on other work" },
  { name: "Needs decision", color: "PURPLE", description: "Waiting on a maintainer decision; the issue says which question" },
  { name: "Ready", color: "BLUE", description: "Scoped and ready to pick up in the current milestone" },
  { name: "In Progress", color: "YELLOW", description: "Actively being worked on" },
  { name: "In Review", color: "ORANGE", description: "A pull request is open and waiting for review" },
  { name: "Done", color: "GREEN", description: "Merged or closed" },
];

/**
 * Priority is a single-select field, never labels. Order is rank: P0 first. A board
 * config may replace the whole list with its own `priorities`, or set it to false.
 */
export const PRIORITY_OPTIONS: readonly OptionSpec[] = [
  { name: "P0", color: "RED", description: "Broken now: blocks daily use or the merge gate" },
  { name: "P1", color: "ORANGE", description: "Next up" },
  { name: "P2", color: "YELLOW", description: "Later" },
  { name: "P3", color: "GRAY", description: "Someday, or an idea" },
];

/**
 * Legacy names that become a convention option by rename, keeping the option id so
 * items keep their value. Only used when the canonical name is absent. Matching is
 * case-insensitive throughout, so "In progress" needs no alias.
 */
const STATUS_ALIASES: Record<string, string[]> = {
  Ready: ["Todo", "To do"],
  "Needs decision": ["Blocked", "Awaiting clarification", "Awaiting decision"],
  "In Review": ["Review", "In PR"],
};

interface ViewSpec {
  name: string;
  layout: Layout;
  filter: string;
  aliases: string[];
  /** Table grouping, UI-only. "Milestone" is a built-in; anything else is a custom field. */
  groupBy?: string;
  /** Board column field, UI-only. */
  columnBy?: string;
  /** Slice-by field, UI-only and unreadable through the API. */
  sliceBy?: string;
  /** The view needs the Epic field to exist. */
  needsEpic?: boolean;
  /** Only on boards whose config sets profile "private" (an issue-sync tool's agent-driven profile). */
  privateOnly?: boolean;
}

export const VIEWS: readonly ViewSpec[] = [
  { name: "Backlog", layout: "TABLE_LAYOUT", filter: "-status:Done", aliases: ["View 1"] },
  { name: "Board", layout: "BOARD_LAYOUT", filter: "", aliases: ["Status", "Board view"], columnBy: "Status" },
  { name: "Release", layout: "TABLE_LAYOUT", filter: "-status:Done", aliases: ["Roadmap", "Releases"], groupBy: "Milestone" },
  {
    name: "Epics",
    layout: "TABLE_LAYOUT",
    filter: "is:open -no:epic",
    aliases: ["Epic"],
    groupBy: "Epic",
    sliceBy: "Milestone",
    needsEpic: true,
  },
  { name: "Decisions", layout: "TABLE_LAYOUT", filter: 'status:"Needs decision"', aliases: ["Needs decision"] },
  { name: "Agent work", layout: "TABLE_LAYOUT", filter: "label:agent", aliases: ["Agent"], privateOnly: true },
];

export interface BoardConfig {
  owner: string;
  number: number;
  /** Epic themes. Absent or empty: the Epic field and the Epics view are not managed. */
  epics?: OptionSpec[];
  /**
   * Priority options, in rank order. Absent: the default P0 to P3 (PRIORITY_OPTIONS).
   * `false`: the Priority field is not managed.
   */
  priorities?: OptionSpec[] | false;
  /** Add an Estimate number field. See BoardConvention.md for when. */
  estimate?: boolean;
  /**
   * an issue-sync tool tracking profile. Absent: chosen from repo visibility. "private" also
   * manages the Agent work view.
   */
  profile?: "public" | "private";
  /** Private profile: most open sub-issues under one parent before an issue-sync tool stops and asks. Default 7. */
  subIssueCap?: number;
  /** Repos (owner/name) whose issues this board tracks; an issue-sync tool finds a repo's board here. */
  repos?: string[];
}

/* ----------------------------------------------------------------- state ---- */

export interface OptionState extends OptionSpec {
  id: string;
}

export interface FieldState {
  id: string;
  databaseId: number;
  name: string;
  dataType: string;
  options?: OptionState[];
}

export interface ViewState {
  id: string;
  databaseId: number;
  number: number;
  name: string;
  layout: Layout;
  filter: string;
  groupBy: string[];
  columnBy: string[];
  sortBy: string[];
}

export interface ProjectState {
  id: string;
  number: number;
  title: string;
  url: string;
  fields: FieldState[];
  views: ViewState[];
}

export const SNAPSHOT_QUERY = `query($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        id number title url
        fields(first: 50) {
          nodes {
            ... on ProjectV2FieldCommon { id databaseId name dataType }
            ... on ProjectV2SingleSelectField { options { id name color description } }
          }
        }
        views(first: 50) {
          nodes {
            id databaseId number name layout filter
            groupByFields(first: 5) { nodes { ... on ProjectV2FieldCommon { name } } }
            verticalGroupByFields(first: 5) { nodes { ... on ProjectV2FieldCommon { name } } }
            sortByFields(first: 5) { nodes { field { ... on ProjectV2FieldCommon { name } } } }
          }
        }
      }
    }
  }
}`;

type Named = { nodes: Array<{ name?: string; field?: { name?: string } }> };

/** Raw `snapshot` output (the GraphQL response) to the planner's state. */
export function normalizeState(raw: unknown): ProjectState {
  // biome-ignore lint: the shape is the query above
  const p = (raw as any)?.data?.repositoryOwner?.projectV2;
  if (!p) throw new Error("snapshot has no project: wrong owner or number, or no access");
  const names = (c: Named | undefined) =>
    (c?.nodes ?? []).map((n) => n.name ?? n.field?.name).filter((n): n is string => !!n);
  return {
    id: p.id,
    number: p.number,
    title: p.title,
    url: p.url,
    fields: (p.fields.nodes as FieldState[]).filter((f) => f?.id),
    views: (p.views.nodes as Array<Record<string, unknown>>).map((v) => ({
      id: v.id as string,
      databaseId: v.databaseId as number,
      number: v.number as number,
      name: v.name as string,
      layout: v.layout as Layout,
      filter: (v.filter as string | null) ?? "",
      groupBy: names(v.groupByFields as Named),
      columnBy: names(v.verticalGroupByFields as Named),
      sortBy: names(v.sortByFields as Named),
    })),
  };
}

/* -------------------------------------------------------------- planning ---- */

export interface OptionInput extends OptionSpec {
  id?: string;
}

export type Mutation =
  | { kind: "updateSingleSelect"; fieldId: string; fieldName: string; options: OptionInput[]; summary: string }
  | { kind: "createField"; projectId: string; name: string; dataType: "SINGLE_SELECT" | "NUMBER"; options?: OptionInput[]; summary: string }
  | { kind: "createView"; projectId: string; name: string; layout: Layout; filter: string; summary: string }
  | { kind: "updateView"; viewId: string; viewNumber: number; name?: string; layout?: Layout; filter?: string; summary: string };

export interface UiStep {
  view: string;
  kind: "group" | "columns" | "slice" | "open";
  instruction: string;
  url: string;
  /** False when the API cannot read the setting back, so the step can never be ticked off automatically. */
  verifiable: boolean;
}

export interface Plan {
  project: { title: string; url: string };
  mutations: Mutation[];
  uiSteps: UiStep[];
  notes: string[];
}

const lc = (s: string) => s.trim().toLowerCase();

/**
 * Merge the desired options onto the existing ones. Desired options come first in
 * convention order, each carrying the id of the existing option it matched (exact
 * name, then alias). Existing options the convention does not name are appended
 * with their ids, never dropped, because dropping one clears it on every item.
 */
export function mergeOptions(
  existing: OptionState[],
  desired: readonly OptionSpec[],
  aliases: Record<string, string[]> = {},
): { options: OptionInput[]; extras: string[]; renamed: string[] } {
  const claimed = new Set<string>();
  const matched = new Map<string, OptionState>();
  for (const d of desired) {
    const hit = existing.find((e) => !claimed.has(e.id) && lc(e.name) === lc(d.name));
    if (hit) {
      claimed.add(hit.id);
      matched.set(d.name, hit);
    }
  }
  const renamed: string[] = [];
  for (const d of desired) {
    if (matched.has(d.name)) continue;
    const hit = existing.find((e) => !claimed.has(e.id) && (aliases[d.name] ?? []).some((a) => lc(a) === lc(e.name)));
    if (hit) {
      claimed.add(hit.id);
      matched.set(d.name, hit);
      renamed.push(`${hit.name} -> ${d.name}`);
    }
  }
  const options: OptionInput[] = desired.map((d) => {
    const hit = matched.get(d.name);
    return hit ? { id: hit.id, name: d.name, color: d.color, description: d.description } : { ...d };
  });
  const extras = existing.filter((e) => !claimed.has(e.id));
  for (const e of extras) options.push({ id: e.id, name: e.name, color: e.color, description: e.description });
  return { options, extras: extras.map((e) => e.name), renamed };
}

function sameOptions(existing: OptionState[], next: OptionInput[]): boolean {
  if (existing.length !== next.length) return false;
  return existing.every(
    (e, i) =>
      e.id === next[i].id && e.name === next[i].name && e.color === next[i].color && (e.description ?? "") === next[i].description,
  );
}

function planSingleSelect(
  field: FieldState,
  desired: readonly OptionSpec[],
  aliases: Record<string, string[]>,
  notes: string[],
): Mutation | null {
  const existing = field.options ?? [];
  const { options, extras, renamed } = mergeOptions(existing, desired, aliases);
  if (extras.length) {
    notes.push(
      `${field.name}: kept options outside the convention with their ids: ${extras.join(", ")}. Move their items, then delete them in the UI.`,
    );
  }
  if (sameOptions(existing, options)) return null;
  const parts = [];
  if (renamed.length) parts.push(`rename ${renamed.join(", ")}`);
  const added = options.filter((o) => !o.id).map((o) => o.name);
  if (added.length) parts.push(`add ${added.join(", ")}`);
  if (!parts.length) parts.push("conform order, colors and descriptions");
  return {
    kind: "updateSingleSelect",
    fieldId: field.id,
    fieldName: field.name,
    options,
    summary: `${field.name}: ${parts.join("; ")} (every existing id preserved)`,
  };
}

function viewUrl(state: ProjectState, v: ViewState | null): string {
  return v ? `${state.url}/views/${v.number}` : state.url;
}

/** Built-in fields go by name in the grouping param; custom fields by databaseId. */
function groupKey(state: ProjectState, fieldName: string): string {
  if (fieldName === "Milestone") return "Milestone";
  const f = state.fields.find((x) => x.name === fieldName);
  return f ? String(f.databaseId) : `<${fieldName} field databaseId>`;
}

export function planConvention(state: ProjectState, config: BoardConfig): Plan {
  const mutations: Mutation[] = [];
  const uiSteps: UiStep[] = [];
  const notes: string[] = [];

  // Status is built into every Projects V2 board.
  const status = state.fields.find((f) => f.name === "Status" && f.dataType === "SINGLE_SELECT");
  if (!status) {
    notes.push("No Status single-select field. Every Projects V2 board has one; check the owner and number.");
  } else {
    const m = planSingleSelect(status, STATUS_OPTIONS, STATUS_ALIASES, notes);
    if (m) mutations.push(m);
  }

  // Epic comes from the per-project config.
  const epics = config.epics ?? [];
  const epicField = state.fields.find((f) => f.name === "Epic");
  if (epics.length) {
    if (!epicField) {
      mutations.push({
        kind: "createField",
        projectId: state.id,
        name: "Epic",
        dataType: "SINGLE_SELECT",
        options: epics.map((e) => ({ ...e })),
        summary: `Epic: create with ${epics.length} themes`,
      });
    } else if (epicField.dataType !== "SINGLE_SELECT") {
      notes.push(`Epic exists as ${epicField.dataType}, not SINGLE_SELECT. Not touched; rename or delete it by hand.`);
    } else {
      const m = planSingleSelect(epicField, epics, {}, notes);
      if (m) mutations.push(m);
    }
  } else {
    notes.push("No epics in the config: the Epic field and the Epics view are not managed.");
  }
  const hasEpic = epics.length > 0;

  // Priority is managed on every board unless the config opts out with `priorities: false`.
  if (config.priorities !== false) {
    const priorities = config.priorities?.length ? config.priorities : PRIORITY_OPTIONS;
    const priorityField = state.fields.find((f) => f.name === "Priority");
    if (!priorityField) {
      mutations.push({
        kind: "createField",
        projectId: state.id,
        name: "Priority",
        dataType: "SINGLE_SELECT",
        options: priorities.map((p) => ({ ...p })),
        summary: `Priority: create with ${priorities.map((p) => p.name).join(", ")}`,
      });
    } else if (priorityField.dataType !== "SINGLE_SELECT") {
      notes.push(`Priority exists as ${priorityField.dataType}, not SINGLE_SELECT. Not touched; rename or delete it by hand.`);
    } else {
      const m = planSingleSelect(priorityField, priorities, {}, notes);
      if (m) mutations.push(m);
    }
  }

  if (config.estimate && !state.fields.some((f) => f.name === "Estimate")) {
    mutations.push({ kind: "createField", projectId: state.id, name: "Estimate", dataType: "NUMBER", summary: "Estimate: create number field" });
  }

  // Views: match by name, then alias; rename rather than duplicate.
  const claimed = new Set<string>();
  for (const spec of VIEWS) {
    if (spec.needsEpic && !hasEpic) continue;
    if (spec.privateOnly && config.profile !== "private") continue;
    let v = state.views.find((x) => !claimed.has(x.id) && lc(x.name) === lc(spec.name)) ?? null;
    if (!v) v = state.views.find((x) => !claimed.has(x.id) && spec.aliases.some((a) => lc(a) === lc(x.name))) ?? null;
    if (v) claimed.add(v.id);

    if (!v) {
      mutations.push({
        kind: "createView",
        projectId: state.id,
        name: spec.name,
        layout: spec.layout,
        filter: spec.filter,
        summary: `view ${spec.name}: create ${spec.layout}${spec.filter ? ` with filter ${spec.filter}` : ""}`,
      });
    } else {
      const change: Extract<Mutation, { kind: "updateView" }> = { kind: "updateView", viewId: v.id, viewNumber: v.number, summary: "" };
      const parts: string[] = [];
      if (v.name !== spec.name) {
        change.name = spec.name;
        parts.push(`rename ${v.name} -> ${spec.name}`);
      }
      if (v.layout !== spec.layout) {
        change.layout = spec.layout;
        parts.push(`layout ${v.layout} -> ${spec.layout}`);
      }
      if (v.filter.trim() !== spec.filter) {
        change.filter = spec.filter;
        parts.push(`filter "${v.filter}" -> "${spec.filter}"`);
      }
      if (parts.length) {
        change.summary = `view ${spec.name} (#${v.number}): ${parts.join("; ")}`;
        mutations.push(change);
      }
    }

    const where = v ? `view #${v.number}` : "the view once created (its number is in the apply output)";
    if (spec.groupBy && !(v?.groupBy ?? []).includes(spec.groupBy)) {
      const url = v ? `${viewUrl(state, v)}?groupedBy%5BcolumnId%5D=${groupKey(state, spec.groupBy)}` : state.url;
      uiSteps.push({
        view: spec.name,
        kind: "group",
        instruction: `Group ${spec.name} by ${spec.groupBy}: open the URL (it previews the grouping on ${where}), then the view menu, then "Save view".`,
        url,
        verifiable: true,
      });
    }
    if (spec.columnBy && !(v?.columnBy ?? []).includes(spec.columnBy)) {
      uiSteps.push({
        view: spec.name,
        kind: "columns",
        instruction: `Set the ${spec.name} board's column field to ${spec.columnBy}: view menu, "Column by", ${spec.columnBy}, then "Save view".`,
        url: viewUrl(state, v),
        verifiable: true,
      });
    }
    if (spec.sliceBy) {
      uiSteps.push({
        view: spec.name,
        kind: "slice",
        instruction: `Slice ${spec.name} by ${spec.sliceBy}: view menu, "Slice by", ${spec.sliceBy}, then "Save view". The API cannot read this back; confirm by eye.`,
        url: viewUrl(state, v),
        verifiable: false,
      });
    }
  }

  const extraViews = state.views.filter((x) => !claimed.has(x.id)).map((x) => `${x.name} (#${x.number})`);
  if (extraViews.length) notes.push(`Views outside the convention, left alone: ${extraViews.join(", ")}.`);

  return { project: { title: state.title, url: state.url }, mutations, uiSteps, notes };
}

/* ------------------------------------------------------------- rendering ---- */

export interface GraphqlCall {
  query: string;
  variables: Record<string, unknown>;
}

const Q_UPDATE_FIELD = `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
  updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) {
    projectV2Field { ... on ProjectV2SingleSelectField { id name options { id name } } }
  }
}`;

const Q_CREATE_FIELD = `mutation($projectId: ID!, $name: String!, $dataType: ProjectV2CustomFieldType!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
  createProjectV2Field(input: { projectId: $projectId, name: $name, dataType: $dataType, singleSelectOptions: $options }) {
    projectV2Field { ... on ProjectV2FieldCommon { id databaseId name } }
  }
}`;

// createProjectV2View takes no filter argument; the filter goes on with an update.
const Q_CREATE_VIEW = `mutation($projectId: ID!, $name: String!, $layout: ProjectV2ViewLayout!) {
  createProjectV2View(input: { projectId: $projectId, name: $name, layout: $layout }) {
    projectV2View { id number name }
  }
}`;

const Q_UPDATE_VIEW = `mutation($viewId: ID!, $name: String, $layout: ProjectV2ViewLayout, $filter: String) {
  updateProjectV2View(input: { viewId: $viewId, name: $name, layout: $layout, filter: $filter }) {
    projectV2View { id number name filter }
  }
}`;

/** Placeholder the executor swaps for the id a preceding createView returned. */
export const CREATED_VIEW_ID = "<id returned by createProjectV2View>";

export function renderMutation(m: Mutation): GraphqlCall[] {
  switch (m.kind) {
    case "updateSingleSelect":
      return [{ query: Q_UPDATE_FIELD, variables: { fieldId: m.fieldId, options: m.options } }];
    case "createField":
      return [
        {
          query: Q_CREATE_FIELD,
          variables: { projectId: m.projectId, name: m.name, dataType: m.dataType, ...(m.options ? { options: m.options } : {}) },
        },
      ];
    case "createView": {
      const calls: GraphqlCall[] = [{ query: Q_CREATE_VIEW, variables: { projectId: m.projectId, name: m.name, layout: m.layout } }];
      if (m.filter) calls.push({ query: Q_UPDATE_VIEW, variables: { viewId: CREATED_VIEW_ID, filter: m.filter } });
      return calls;
    }
    case "updateView": {
      const variables: Record<string, unknown> = { viewId: m.viewId };
      if (m.name !== undefined) variables.name = m.name;
      if (m.layout !== undefined) variables.layout = m.layout;
      if (m.filter !== undefined) variables.filter = m.filter;
      return [{ query: Q_UPDATE_VIEW, variables }];
    }
  }
}

export function formatPlan(plan: Plan, opts: { dryRun: boolean }): string {
  const out: string[] = [];
  out.push(`Board convention: ${plan.project.title} (${plan.project.url})`);
  out.push("");
  if (!plan.mutations.length) {
    out.push("Mutations: none. The API-settable part of the convention is already in place.");
  } else {
    out.push(`Mutations${opts.dryRun ? " (dry run, none executed)" : ""}: ${plan.mutations.length}`);
    plan.mutations.forEach((m, i) => {
      out.push("");
      out.push(`${i + 1}. ${m.summary}`);
      for (const c of renderMutation(m)) {
        out.push(c.query.replace(/\s+/g, " ").trim());
        out.push(`   variables: ${JSON.stringify(c.variables)}`);
      }
    });
  }
  out.push("");
  out.push(plan.uiSteps.length ? "UI steps for the user (the API cannot group, slice or sort a view):" : "UI steps: none.");
  for (const u of plan.uiSteps) {
    out.push(`- [ ] ${u.instruction}`);
    out.push(`      ${u.url}`);
  }
  if (plan.notes.length) {
    out.push("");
    out.push("Notes:");
    for (const n of plan.notes) out.push(`- ${n}`);
  }
  return `${out.join("\n")}\n`;
}

/* -------------------------------------------------------------------- io ---- */

function ghGraphql(call: GraphqlCall): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile("gh", ["api", "graphql", "--input", "-"], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`gh api graphql failed: ${(stderr || err.message).trim()}`));
        return;
      }
      try {
        const body = JSON.parse(stdout);
        if (body.errors?.length) reject(new Error(body.errors.map((e: { message: string }) => e.message).join("; ")));
        else resolvePromise(body);
      } catch {
        reject(new Error("gh returned non-JSON"));
      }
    });
    child.stdin?.end(JSON.stringify(call));
  });
}

async function snapshot(owner: string, number: number): Promise<unknown> {
  return ghGraphql({ query: SNAPSHOT_QUERY, variables: { owner, number } });
}

async function execute(plan: Plan): Promise<void> {
  for (const m of plan.mutations) {
    let createdViewId: string | null = null;
    for (const call of renderMutation(m)) {
      if (call.variables.viewId === CREATED_VIEW_ID) {
        if (!createdViewId) throw new Error(`no view id returned for ${m.summary}`);
        call.variables.viewId = createdViewId;
      }
      // biome-ignore lint: payload shape varies per mutation
      const res = (await ghGraphql(call)) as any;
      const created = res?.data?.createProjectV2View?.projectV2View;
      if (created) {
        createdViewId = created.id;
        process.stdout.write(`created view ${created.name} as #${created.number}\n`);
      }
    }
    process.stdout.write(`applied: ${m.summary}\n`);
  }
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function die(message: string): never {
  process.stderr.write(`BoardConvention: ${message}\n`);
  process.exit(1);
}

const USAGE = `BoardConvention.ts - apply the ProjectManagement board convention to a GitHub project

  bun BoardConvention.ts snapshot --owner <login> --number <n>
  bun BoardConvention.ts apply --config <file.json> [--dry-run] [--json] [--state <snapshot.json>]

  snapshot   prints the project's fields and views as raw GraphQL JSON (read-only)
  apply      plans against the live project (or --state), prints the plan, then
             executes it unless --dry-run; re-plans afterwards to prove zero remain
  --json     print the plan as JSON instead of text

Config: { "owner", "number", "epics": [{ "name", "color", "description" }], "priorities"?: [...] | false,
          "estimate"?,
          "profile"?: "public" | "private", "subIssueCap"?, "repos"?: ["owner/name"] }
Convention: ../BoardConvention.md
`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    process.stdout.write(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === "snapshot") {
    const owner = arg(argv, "owner");
    const number = Number(arg(argv, "number"));
    if (!owner || !Number.isInteger(number)) die("snapshot needs --owner and --number");
    process.stdout.write(`${JSON.stringify(await snapshot(owner, number), null, 2)}\n`);
    return;
  }

  if (cmd === "apply") {
    const cfgPath = arg(argv, "config");
    if (!cfgPath) die("apply needs --config <file.json>");
    const config = JSON.parse(readFileSync(resolve(cfgPath), "utf8")) as BoardConfig;
    if (!config.owner || !Number.isInteger(config.number)) die("config needs owner and number");
    const dryRun = argv.includes("--dry-run");
    const statePath = arg(argv, "state");
    if (statePath && !dryRun) die("--state is offline planning; it only runs with --dry-run");
    const raw = statePath ? JSON.parse(readFileSync(resolve(statePath), "utf8")) : await snapshot(config.owner, config.number);
    const plan = planConvention(normalizeState(raw), config);

    if (argv.includes("--json")) process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    else process.stdout.write(formatPlan(plan, { dryRun }));
    if (dryRun || !plan.mutations.length) return;

    await execute(plan);
    const after = planConvention(normalizeState(await snapshot(config.owner, config.number)), config);
    process.stdout.write(`\nRe-plan after apply: ${after.mutations.length} mutations remain.\n`);
    process.stdout.write(formatPlan(after, { dryRun: true }));
    if (after.mutations.length) process.exit(2);
    return;
  }

  die(`unknown subcommand "${cmd}"\n\n${USAGE}`);
}

if (import.meta.main) {
  main().catch((e) => die((e as Error).message));
}
