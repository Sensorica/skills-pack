#!/usr/bin/env bun
/**
 * Export.ts - dump a GitHub Projects V2 board to CSV and a markdown summary. Read-only.
 *
 *   bun Export.ts --url <board or view url> [options]
 *   bun Export.ts --owner <login> --number <n> [--view <n>] [options]
 *   bun Export.ts snapshot --owner <login> --number <n> [--max-items <n>]
 *
 * Output directory:
 *   board.md          what the board is: fields and options, views with filters, counts
 *   board.json        normalized meta + every item, for re-use without another fetch
 *   items.csv         every item, every field (archived items excluded unless asked)
 *   view.csv          items matching the view's filter (only with a view)
 *   <slice>/<v>.csv   one file per value of the slice field, view filter applied
 *
 * The view filter is re-implemented from GitHub's grammar. Terms it cannot evaluate
 * (dates, comparisons, @me, unknown fields) are reported in board.md and on stderr,
 * never silently dropped. The sliceBy field of a view is UI-only and unreadable
 * through the API, so --url infers it from the sliceBy value in the URL.
 *
 * Shell safety: execFile with argument arrays only, never string interpolation.
 */

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/* ----------------------------------------------------------------- types ---- */

export interface FieldMeta {
  name: string;
  dataType: string;
  options?: { name: string; description: string }[];
  iterations?: { title: string; startDate: string; duration: number }[];
}

export interface ViewMeta {
  number: number;
  name: string;
  layout: string;
  filter: string;
  groupBy: string[];
  columnBy: string[];
  sortBy: { field: string; direction: string }[];
}

export interface BoardMeta {
  owner: string;
  number: number;
  title: string;
  description: string;
  url: string;
  fields: FieldMeta[];
  views: ViewMeta[];
}

export interface Item {
  id: string;
  archived: boolean;
  kind: "Issue" | "PullRequest" | "DraftIssue" | "Redacted";
  repository: string;
  number: number | null;
  title: string;
  url: string;
  state: string;
  issueType: string;
  assignees: string[];
  labels: string[];
  milestone: string;
  parent: string;
  subIssues: string;
  linkedPRs: string[];
  created: string;
  updated: string;
  closed: string;
  /** Custom field name -> display value (single select, text, number, date, iteration). */
  fields: Record<string, string>;
}

/** Field data types whose value lives on the item's fieldValues, not on its content. */
const CUSTOM_TYPES = new Set(["SINGLE_SELECT", "TEXT", "NUMBER", "DATE", "ITERATION"]);

/* ----------------------------------------------------------------- query ---- */

const OWNER_WRAP = (body: string, paged = false) => `query($owner: String!, $number: Int!${paged ? ", $after: String" : ""}) {
  repositoryOwner(login: $owner) {
    __typename
    ... on Organization { projectV2(number: $number) { ${body} } }
    ... on User { projectV2(number: $number) { ${body} } }
  }
}`;

const META_QUERY = OWNER_WRAP(`
  title shortDescription url
  fields(first: 100) { nodes {
    ... on ProjectV2FieldCommon { name dataType }
    ... on ProjectV2SingleSelectField { options { name description } }
    ... on ProjectV2IterationField { configuration {
      iterations { title startDate duration }
      completedIterations { title startDate duration } } }
  } }
  views(first: 50) { nodes {
    number name layout filter
    groupByFields(first: 5) { nodes { ... on ProjectV2FieldCommon { name } } }
    verticalGroupByFields(first: 5) { nodes { ... on ProjectV2FieldCommon { name } } }
    sortByFields(first: 5) { nodes { direction field { ... on ProjectV2FieldCommon { name } } } }
  } }`);

const FIELD_NAME = "field { ... on ProjectV2FieldCommon { name } }";

const ITEMS_QUERY = OWNER_WRAP(`
  items(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id isArchived type
      content {
        ... on Issue {
          number title url state createdAt updatedAt closedAt
          repository { nameWithOwner }
          issueType { name }
          assignees(first: 20) { nodes { login } }
          labels(first: 50) { nodes { name } }
          milestone { title }
          parent { url }
          subIssuesSummary { total completed }
          closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { url } }
        }
        ... on PullRequest {
          number title url state createdAt updatedAt closedAt
          repository { nameWithOwner }
          assignees(first: 20) { nodes { login } }
          labels(first: 50) { nodes { name } }
          milestone { title }
        }
        ... on DraftIssue {
          title createdAt updatedAt
          assignees(first: 20) { nodes { login } }
        }
      }
      fieldValues(first: 50) { nodes {
        __typename
        ... on ProjectV2ItemFieldSingleSelectValue { name ${FIELD_NAME} }
        ... on ProjectV2ItemFieldTextValue { text ${FIELD_NAME} }
        ... on ProjectV2ItemFieldNumberValue { number ${FIELD_NAME} }
        ... on ProjectV2ItemFieldDateValue { date ${FIELD_NAME} }
        ... on ProjectV2ItemFieldIterationValue { title ${FIELD_NAME} }
      } }
    }
  }`, true);

/* ------------------------------------------------------------- normalize ---- */

// biome-ignore lint: raw GraphQL payloads are untyped at this boundary
type Raw = any;

export function normalizeMeta(raw: Raw, owner: string, number: number): BoardMeta {
  const p = raw?.data?.repositoryOwner?.projectV2;
  if (!p) throw new Error(`project ${owner}/${number} not found or not readable`);
  const fields: FieldMeta[] = (p.fields?.nodes ?? [])
    .filter((f: Raw) => f?.name)
    .map((f: Raw) => {
      const meta: FieldMeta = { name: f.name, dataType: f.dataType };
      if (f.options) meta.options = f.options.map((o: Raw) => ({ name: o.name, description: o.description ?? "" }));
      if (f.configuration) {
        meta.iterations = [...(f.configuration.completedIterations ?? []), ...(f.configuration.iterations ?? [])].sort(
          (a: Raw, b: Raw) => a.startDate.localeCompare(b.startDate),
        );
      }
      return meta;
    });
  const names = (conn: Raw): string[] => (conn?.nodes ?? []).map((n: Raw) => n?.name).filter(Boolean);
  const views: ViewMeta[] = (p.views?.nodes ?? []).map((v: Raw) => ({
    number: v.number,
    name: v.name,
    layout: v.layout,
    filter: v.filter ?? "",
    groupBy: names(v.groupByFields),
    columnBy: names(v.verticalGroupByFields),
    sortBy: (v.sortByFields?.nodes ?? [])
      .filter((s: Raw) => s?.field?.name)
      .map((s: Raw) => ({ field: s.field.name, direction: s.direction })),
  }));
  return { owner, number, title: p.title, description: p.shortDescription ?? "", url: p.url, fields, views };
}

export function normalizeItem(n: Raw): Item {
  const c = n.content ?? {};
  const kind: Item["kind"] =
    n.type === "ISSUE" ? "Issue" : n.type === "PULL_REQUEST" ? "PullRequest" : n.type === "DRAFT_ISSUE" ? "DraftIssue" : "Redacted";
  const fields: Record<string, string> = {};
  for (const v of n.fieldValues?.nodes ?? []) {
    const name = v?.field?.name;
    if (!name) continue;
    const value = v.name ?? v.text ?? v.date ?? v.title ?? (v.number != null ? String(v.number) : undefined);
    if (value != null) fields[name] = String(value);
  }
  const sub = c.subIssuesSummary;
  return {
    id: n.id,
    archived: Boolean(n.isArchived),
    kind,
    repository: c.repository?.nameWithOwner ?? "",
    number: c.number ?? null,
    title: c.title ?? "",
    url: c.url ?? "",
    state: kind === "DraftIssue" ? "DRAFT" : (c.state ?? ""),
    issueType: c.issueType?.name ?? "",
    assignees: (c.assignees?.nodes ?? []).map((a: Raw) => a.login),
    labels: (c.labels?.nodes ?? []).map((l: Raw) => l.name),
    milestone: c.milestone?.title ?? "",
    parent: c.parent?.url ?? "",
    subIssues: sub?.total ? `${sub.completed}/${sub.total}` : "",
    linkedPRs: (c.closedByPullRequestsReferences?.nodes ?? []).map((p: Raw) => p.url),
    created: c.createdAt ?? "",
    updated: c.updatedAt ?? "",
    closed: c.closedAt ?? "",
    fields,
  };
}

/* ---------------------------------------------------------------- filter ---- */

export interface FilterTerm {
  raw: string;
  negated: boolean;
  /** Normalized qualifier, or null for free text matched against the title. */
  key: string | null;
  values: string[];
}

export interface ParsedFilter {
  terms: FilterTerm[];
  /** Terms the evaluator cannot honour, with the reason. */
  unsupported: { raw: string; reason: string }[];
}

export const normKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function splitValues(v: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of v) {
    if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Tokenize a view filter: `-key:"a b",c`, `"free text"`, `word`. */
export function tokenizeFilter(filter: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quoted = false;
  for (const ch of filter) {
    if (ch === '"') quoted = !quoted;
    if (/\s/.test(ch) && !quoted) {
      if (cur) tokens.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

export function parseFilter(filter: string): ParsedFilter {
  const terms: FilterTerm[] = [];
  const unsupported: ParsedFilter["unsupported"] = [];
  for (const raw of tokenizeFilter(filter)) {
    const negated = raw.startsWith("-");
    const body = negated ? raw.slice(1) : raw;
    const colon = body.indexOf(":");
    if (colon <= 0 || body.startsWith('"')) {
      terms.push({ raw, negated, key: null, values: [body.replace(/"/g, "")] });
      continue;
    }
    const key = normKey(body.slice(0, colon));
    const values = splitValues(body.slice(colon + 1));
    if (!values.length) {
      unsupported.push({ raw, reason: "empty value" });
      continue;
    }
    if (values.some((v) => /^[<>]|\.\.|^@/.test(v))) {
      unsupported.push({ raw, reason: "comparisons, ranges and @-tokens are not evaluated" });
      continue;
    }
    terms.push({ raw, negated, key, values });
  }
  return { terms, unsupported };
}

/** Every value an item exposes to the filter, keyed by normalized qualifier. */
export function itemValues(item: Item): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const put = (k: string, vs: string[]) => m.set(normKey(k), vs.filter(Boolean));
  for (const [name, value] of Object.entries(item.fields)) put(name, [value]);
  put("label", item.labels);
  put("labels", item.labels);
  put("assignee", item.assignees);
  put("assignees", item.assignees);
  put("milestone", [item.milestone]);
  const repoShort = item.repository.split("/")[1] ?? "";
  put("repo", [item.repository, repoShort]);
  put("repository", [item.repository, repoShort]);
  put("type", [item.issueType]);
  put("parentissue", [item.parent]);
  put("title", [item.title]);
  const kind = item.kind === "PullRequest" ? "pr" : item.kind === "DraftIssue" ? "draft" : item.kind.toLowerCase();
  put("is", [item.state.toLowerCase(), kind, item.kind === "PullRequest" ? "pull-request" : ""]);
  return m;
}

/**
 * Decide which terms can be evaluated against this board. A qualifier that names
 * neither a board field nor a built-in is unsupported, reported, and skipped.
 */
export function resolveFilter(parsed: ParsedFilter, meta: BoardMeta): ParsedFilter {
  const known = new Set([
    ...meta.fields.map((f) => normKey(f.name)),
    ...["label", "labels", "assignee", "assignees", "milestone", "repo", "repository", "type", "parentissue", "title", "is"],
  ]);
  const terms: FilterTerm[] = [];
  const unsupported = [...parsed.unsupported];
  for (const t of parsed.terms) {
    if (t.key === null) terms.push(t);
    else if (t.key === "has" || t.key === "no") {
      const bad = t.values.find((v) => !known.has(normKey(v)));
      if (bad) unsupported.push({ raw: t.raw, reason: `unknown field "${bad}"` });
      else terms.push(t);
    } else if (!known.has(t.key)) unsupported.push({ raw: t.raw, reason: "unknown qualifier" });
    else terms.push(t);
  }
  return { terms, unsupported };
}

export function matches(item: Item, filter: ParsedFilter): boolean {
  const vals = itemValues(item);
  const lower = (xs: string[] | undefined) => (xs ?? []).map((x) => x.toLowerCase());
  for (const t of filter.terms) {
    let hit: boolean;
    if (t.key === null) hit = item.title.toLowerCase().includes(t.values[0].toLowerCase());
    else if (t.key === "has" || t.key === "no") {
      const present = t.values.every((v) => (vals.get(normKey(v)) ?? []).length > 0);
      const absent = t.values.every((v) => (vals.get(normKey(v)) ?? []).length === 0);
      hit = t.key === "has" ? present : absent;
    } else {
      const have = lower(vals.get(t.key));
      hit = t.values.some((v) => have.includes(v.toLowerCase()));
    }
    if (hit === t.negated) return false;
  }
  return true;
}

/* ------------------------------------------------------------------- csv ---- */

export function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | null)[][]): string {
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** "2026-09-27T07:06:00Z" -> "2026-09-27 03:06" in the given zone. */
export function localTime(iso: string, tz: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("sv-SE", { timeZone: tz, hour12: false }).slice(0, 16);
}

export function customFields(meta: BoardMeta): FieldMeta[] {
  return meta.fields.filter((f) => CUSTOM_TYPES.has(f.dataType));
}

export function csvRows(items: Item[], meta: BoardMeta, tz: string): (string | number | null)[][] {
  const custom = customFields(meta);
  const header = [
    "Repository",
    "Number",
    "Title",
    "Kind",
    "Issue type",
    "State",
    "URL",
    ...custom.map((f) => f.name),
    "Assignees",
    "Labels",
    "Milestone",
    "Parent",
    "Sub-issues",
    "Linked PRs",
    "Created",
    "Updated",
    "Closed",
    "Archived",
  ];
  const rows = items.map((i) => [
    i.repository,
    i.number,
    i.title,
    i.kind,
    i.issueType,
    i.state,
    i.url,
    ...custom.map((f) => i.fields[f.name] ?? ""),
    i.assignees.join("; "),
    i.labels.join("; "),
    i.milestone,
    i.parent,
    i.subIssues,
    i.linkedPRs.join("; "),
    localTime(i.created, tz),
    localTime(i.updated, tz),
    localTime(i.closed, tz),
    i.archived ? "yes" : "",
  ]);
  return [header, ...rows];
}

/* ---------------------------------------------------------------- slices ---- */

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "") || "value"
  );
}

export interface Slice {
  value: string;
  file: string;
  items: Item[];
}

/**
 * Group items by a field. Single-select and iteration fields keep the board's own
 * order; anything else sorts naturally. Multi-valued fields (labels) put an item
 * in every slice it carries. Items with no value land in `no-<field>`.
 */
export function sliceItems(items: Item[], field: string, meta: BoardMeta, match?: RegExp): Slice[] {
  const key = normKey(field);
  const fm = meta.fields.find((f) => normKey(f.name) === key);
  const groups = new Map<string, Item[]>();
  const none: Item[] = [];
  for (const it of items) {
    const vs = itemValues(it).get(key) ?? [];
    if (!vs.length) none.push(it);
    for (const v of vs) groups.set(v, [...(groups.get(v) ?? []), it]);
  }
  const order = fm?.options?.map((o) => o.name) ?? fm?.iterations?.map((i) => i.title) ?? [];
  const values = [...groups.keys()].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0 !== ib >= 0) return ia >= 0 ? -1 : 1;
    return a.localeCompare(b, undefined, { numeric: true });
  });
  const used = new Set<string>();
  const unique = (base: string) => {
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    return name;
  };
  const slices: Slice[] = values
    .filter((v) => !match || match.test(v))
    .map((v) => ({ value: v, file: `${unique(slug(v))}.csv`, items: groups.get(v) ?? [] }));
  if (none.length && !match) slices.push({ value: `(no ${fm?.name ?? field})`, file: `${unique(`no-${slug(field)}`)}.csv`, items: none });
  return slices;
}

/* ------------------------------------------------------------------- url ---- */

export interface BoardUrl {
  owner: string;
  number: number;
  view?: number;
  sliceValue?: string;
}

/** https://github.com/orgs/<o>/projects/<n>[/views/<v>][?sliceBy[value]=X], users/ as well. */
export function parseBoardUrl(url: string): BoardUrl {
  const u = new URL(url);
  const m = u.pathname.match(/^\/(?:orgs|users)\/([^/]+)\/projects\/(\d+)(?:\/views\/(\d+))?/);
  if (!m) throw new Error(`not a GitHub project URL: ${url}`);
  const out: BoardUrl = { owner: m[1], number: Number(m[2]) };
  if (m[3]) out.view = Number(m[3]);
  const sv = u.searchParams.get("sliceBy[value]");
  if (sv) out.sliceValue = sv;
  return out;
}

/** The field whose options or iterations contain this value, when exactly one does. */
export function inferSliceField(meta: BoardMeta, value: string): string | undefined {
  const hits = meta.fields.filter(
    (f) => f.options?.some((o) => o.name === value) || f.iterations?.some((i) => i.title === value),
  );
  return hits.length === 1 ? hits[0].name : undefined;
}

/* ---------------------------------------------------------------- report ---- */

const md = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export interface ExportResult {
  dir: string;
  files: { path: string; rows: number }[];
  filter?: ParsedFilter;
}

export function boardMarkdown(
  meta: BoardMeta,
  items: Item[],
  opts: { view?: ViewMeta; filter?: ParsedFilter; sliceField?: string; slices: Slice[]; archived: number; tz: string; files: ExportResult["files"] },
): string {
  const out: string[] = [];
  const now = new Date().toLocaleString("sv-SE", { timeZone: opts.tz, hour12: false }).slice(0, 16);
  out.push(`# ${meta.title}`, "");
  out.push(`${meta.url} · exported ${now} (${opts.tz}) · ${items.length} items${opts.archived ? `, ${opts.archived} archived excluded` : ""}`);
  if (meta.description) out.push("", meta.description);

  const status = meta.fields.find((f) => f.name === "Status");
  if (status) {
    out.push("", "## Items by status", "", "| Status | Items |", "|---|---:|");
    for (const s of sliceItems(items, "Status", meta)) out.push(`| ${md(s.value)} | ${s.items.length} |`);
  }

  out.push("", "## This export", "");
  if (opts.view) {
    out.push(`- View: #${opts.view.number} **${md(opts.view.name)}**, filter \`${opts.view.filter || "(none)"}\``);
    const un = opts.filter?.unsupported ?? [];
    if (un.length) for (const u of un) out.push(`- Filter term **not applied**: \`${u.raw}\` (${u.reason})`);
  } else out.push("- No view: slices cover every item.");
  if (opts.sliceField) out.push(`- Sliced by **${opts.sliceField}**`);
  out.push("", "| File | Rows |", "|---|---:|");
  for (const f of opts.files) out.push(`| \`${f.path}\` | ${f.rows} |`);

  out.push("", "## Fields", "", "| Field | Type | Options |", "|---|---|---|");
  for (const f of meta.fields) {
    const opts2 = f.options?.map((o) => o.name).join(", ") ?? (f.iterations ? `${f.iterations.length} iterations` : "");
    out.push(`| ${md(f.name)} | ${f.dataType} | ${md(opts2)} |`);
  }

  out.push("", "## Views", "", "| # | Name | Layout | Filter | Group by | Columns | Sort |", "|---:|---|---|---|---|---|---|");
  for (const v of meta.views) {
    const sort = v.sortBy.map((s) => `${s.field} ${s.direction.toLowerCase()}`).join(", ");
    out.push(
      `| ${v.number} | ${md(v.name)} | ${v.layout.replace("_LAYOUT", "").toLowerCase()} | ${v.filter ? `\`${md(v.filter)}\`` : ""} | ${md(v.groupBy.join(", "))} | ${md(v.columnBy.join(", "))} | ${md(sort)} |`,
    );
  }

  const selects = meta.fields.filter((f) => f.options?.some((o) => o.description));
  if (selects.length) {
    out.push("", "## Option descriptions");
    for (const f of selects) {
      out.push("", `**${f.name}**`, "");
      for (const o of f.options ?? []) if (o.description) out.push(`- ${o.name}: ${md(o.description)}`);
    }
  }
  return `${out.join("\n")}\n`;
}

/* -------------------------------------------------------------------- io ---- */

function ghGraphql(query: string, variables: Record<string, unknown>): Promise<Raw> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile("gh", ["api", "graphql", "--input", "-"], { maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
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
    child.stdin?.end(JSON.stringify({ query, variables }));
  });
}

export interface Snapshot {
  owner: string;
  number: number;
  meta: Raw;
  items: Raw[];
}

async function snapshot(owner: string, number: number, maxItems = Number.POSITIVE_INFINITY): Promise<Snapshot> {
  const meta = await ghGraphql(META_QUERY, { owner, number });
  const items: Raw[] = [];
  let after: string | null = null;
  do {
    const res = await ghGraphql(ITEMS_QUERY, { owner, number, after });
    const conn = res?.data?.repositoryOwner?.projectV2?.items;
    if (!conn) throw new Error(`project ${owner}/${number} has no readable items`);
    items.push(...conn.nodes);
    process.stderr.write(`\rfetched ${items.length} items`);
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after && items.length < maxItems);
  process.stderr.write("\n");
  return { owner, number, meta, items: items.slice(0, maxItems) };
}

export interface ExportOptions {
  view?: number;
  slice?: string;
  sliceValue?: string;
  sliceMatch?: RegExp;
  out: string;
  tz: string;
  includeArchived: boolean;
}

export function exportSnapshot(snap: Snapshot, o: ExportOptions): ExportResult & { warnings: string[] } {
  const meta = normalizeMeta(snap.meta, snap.owner, snap.number);
  const all = snap.items.map(normalizeItem);
  const items = o.includeArchived ? all : all.filter((i) => !i.archived);
  const archived = all.length - items.length;
  const warnings: string[] = [];

  let view: ViewMeta | undefined;
  let filter: ParsedFilter | undefined;
  let scoped = items;
  if (o.view != null) {
    view = meta.views.find((v) => v.number === o.view);
    if (!view) throw new Error(`view ${o.view} not found; views: ${meta.views.map((v) => `${v.number} ${v.name}`).join(", ")}`);
    filter = resolveFilter(parseFilter(view.filter), meta);
    for (const u of filter.unsupported) warnings.push(`filter term not applied: ${u.raw} (${u.reason})`);
    scoped = items.filter((i) => matches(i, filter as ParsedFilter));
  }

  let sliceField = o.slice;
  if (!sliceField && o.sliceValue) {
    sliceField = inferSliceField(meta, o.sliceValue);
    if (!sliceField) warnings.push(`cannot infer the slice field from "${o.sliceValue}"; pass --slice <field>`);
  }
  if (!sliceField && view?.groupBy.length) sliceField = view.groupBy[0];
  if (sliceField && !meta.fields.some((f) => normKey(f.name) === normKey(sliceField as string))) {
    throw new Error(`slice field "${sliceField}" not on the board; fields: ${meta.fields.map((f) => f.name).join(", ")}`);
  }

  mkdirSync(o.out, { recursive: true });
  const files: ExportResult["files"] = [];
  const write = (rel: string, rows: Item[]) => {
    const path = join(o.out, rel);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, toCsv(csvRows(rows, meta, o.tz)));
    files.push({ path: rel, rows: rows.length });
  };

  write("items.csv", items);
  if (view) write("view.csv", scoped);
  const slices = sliceField ? sliceItems(scoped, sliceField, meta, o.sliceMatch) : [];
  for (const s of slices) write(join(slug(sliceField as string), s.file), s.items);

  writeFileSync(join(o.out, "board.json"), `${JSON.stringify({ meta, items }, null, 2)}\n`);
  writeFileSync(
    join(o.out, "board.md"),
    boardMarkdown(meta, items, { view, filter, sliceField, slices, archived, tz: o.tz, files }),
  );
  return { dir: o.out, files, filter, warnings };
}

/* ------------------------------------------------------------------- cli ---- */

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function die(message: string): never {
  process.stderr.write(`Export: ${message}\n`);
  process.exit(1);
}

const USAGE = `Export.ts - dump a GitHub Projects V2 board to CSV and a markdown summary (read-only)

  bun Export.ts --url <project or view url> [options]
  bun Export.ts --owner <login> --number <n> [--view <n>] [options]
  bun Export.ts snapshot --owner <login> --number <n> [--max-items <n>]

  --url            parses owner, number, view, and sliceBy[value] (the slice field is
                   inferred from that value, and every value of the field is exported)
  --view <n>       apply that view's filter to view.csv and the slices
  --slice <field>  one CSV per value of this field (default: the view's group-by)
  --slice-match <regex>  keep only slice values matching, e.g. "Holochain"
  --out <dir>      default .local/board-export/<owner>-<number>-<date>
  --tz <iana>      timezone for dates (default: system, ${Intl.DateTimeFormat().resolvedOptions().timeZone})
  --include-archived     keep archived items
  --snapshot <file>      export from a saved snapshot instead of fetching
  --json           print the result as JSON

  snapshot         print raw meta + items as JSON (fixtures, offline re-export)
`;

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    process.exit(argv.length ? 0 : 1);
  }

  if (argv[0] === "snapshot") {
    const owner = arg(argv, "owner");
    const number = Number(arg(argv, "number"));
    if (!owner || !Number.isInteger(number)) die("snapshot needs --owner and --number");
    const max = arg(argv, "max-items");
    process.stdout.write(`${JSON.stringify(await snapshot(owner, number, max ? Number(max) : undefined), null, 2)}\n`);
    return;
  }

  const url = arg(argv, "url");
  const parsed = url ? parseBoardUrl(url) : undefined;
  const owner = arg(argv, "owner") ?? parsed?.owner;
  const number = Number(arg(argv, "number") ?? parsed?.number);
  if (!owner || !Number.isInteger(number)) die("needs --url, or --owner and --number");
  const viewArg = arg(argv, "view");
  const view = viewArg != null ? Number(viewArg) : parsed?.view;
  const tz = arg(argv, "tz") ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: tz });
  const out = resolve(arg(argv, "out") ?? join(".local", "board-export", `${owner}-${number}-${today}`));
  const matchArg = arg(argv, "slice-match");
  const snapPath = arg(argv, "snapshot");

  const snap: Snapshot = snapPath ? JSON.parse(readFileSync(resolve(snapPath), "utf8")) : await snapshot(owner, number);
  const res = exportSnapshot(snap, {
    view,
    slice: arg(argv, "slice"),
    sliceValue: parsed?.sliceValue,
    sliceMatch: matchArg ? new RegExp(matchArg, "i") : undefined,
    out,
    tz,
    includeArchived: argv.includes("--include-archived"),
  });
  for (const w of res.warnings) process.stderr.write(`warning: ${w}\n`);
  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${res.dir}\n`);
  for (const f of res.files) process.stdout.write(`${String(f.rows).padStart(6)}  ${f.path}\n`);
  process.stdout.write(`        board.md, board.json\n`);
}

if (import.meta.main) {
  main().catch((e) => die((e as Error).message));
}
