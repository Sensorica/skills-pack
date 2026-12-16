// Reads one release's Snapshot from GitHub through the `gh` CLI, read-only: GraphQL queries for the
// milestone's items and their reviews (one request for what would be a hundred REST calls), GET
// requests for the rest. `gh` brings the login (GH_TOKEN, GITHUB_TOKEN or `gh auth login`), so no token
// is read, held or sent from here, and a private repo reads the same way for whoever `gh` is logged in as.
// Everything read here is data: no text from GitHub is ever run or followed, and `gh` is started with an
// argument list, never a shell line.

import type { ReleaseConfig } from './config';
import { referencedNumbers, versionOf } from './derive';
import type { CiState, Issue, Merged, Pr, Snapshot, WrapperConfig, WrapperPr } from './snapshot';

/** What running `gh` returns; the test double returns the same. */
export type Run = (args: string[], stdin?: string) => Promise<{ code: number; out: string; err: string }>;

/** `gh api` as a read-only client: GET, GraphQL queries and raw file reads. A mutation is refused before `gh` starts. */
export type Gh = {
  rest<T>(path: string): Promise<T>;
  /** A file's text on a ref, or null when it does not exist there. */
  raw(repo: string, path: string, ref: string): Promise<string | null>;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
};

const run: Run = async (args, stdin) => {
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn(['gh', ...args], { stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe' });
  } catch {
    return { code: 127, out: '', err: 'gh: command not found' };
  }
  const [out, err] = await Promise.all([new Response(p.stdout as ReadableStream).text(), new Response(p.stderr as ReadableStream).text()]);
  return { code: await p.exited, out, err };
};

const API_VERSION = ['-H', 'X-GitHub-Api-Version: 2022-11-28'];
/** A read is a document whose first token is `query` or `{`; anything else (mutation, subscription, a fragment first) is refused. */
const READ = /^\s*(?:#[^\n]*\n\s*)*(?:query\b|\{)/;

export function ghClient(exec: Run = run): Gh {
  /** Retries a server error twice; any other failure is the caller's. */
  async function call(args: string[], stdin?: string) {
    for (let attempt = 1; ; attempt++) {
      const r = await exec(args, stdin);
      if (r.code === 0 || !/HTTP 5\d\d/.test(r.err) || attempt === 3) return r;
      await Bun.sleep(1000 * attempt);
    }
  }
  const fail = (what: string, r: { code: number; err: string; out: string }): never => {
    if (r.code === 127) throw new Error('the gh CLI is not installed or not on PATH; install it from cli.github.com and run `gh auth login`');
    throw new Error(`${what}: ${(r.err || r.out).trim()}`);
  };
  return {
    async rest<T>(path: string) {
      const r = await call(['api', '--method', 'GET', ...API_VERSION, path.replace(/^\//, '')]);
      if (r.code !== 0) fail(`GET ${path}`, r);
      return JSON.parse(r.out) as T;
    },
    async raw(repo, path, ref) {
      const r = await call(['api', '--method', 'GET', ...API_VERSION, '-H', 'Accept: application/vnd.github.raw+json', `repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`]);
      if (r.code !== 0 && /HTTP 404/.test(r.err)) return null;
      if (r.code !== 0) fail(`GET ${repo}/${path}@${ref}`, r);
      return r.out;
    },
    async graphql<T>(query: string, variables: Record<string, unknown> = {}) {
      if (!READ.test(query)) throw new Error('release derive reads GitHub and never writes: only a GraphQL query is run, this document was refused');
      const r = await call(['api', 'graphql', ...API_VERSION, '--input', '-'], JSON.stringify({ query, variables }));
      if (r.code !== 0) fail('GraphQL', r);
      const body = JSON.parse(r.out) as { data?: T; errors?: { message: string }[] };
      if (body.errors?.length) throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join('; ')}`);
      return body.data as T;
    },
  };
}

const PR_FIELDS = `number title url isDraft baseRefName headRefName headRefOid updatedAt
  author { login } labels(first: 30) { nodes { name } }
  latestOpinionatedReviews(first: 30) { nodes { state submittedAt author { login } commit { oid } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

const ISSUE_FIELDS = `number title url labels(first: 30) { nodes { name } } assignees(first: 10) { nodes { login } }`;

const toPr = (n: any): Pr => ({
  number: n.number,
  title: n.title,
  url: n.url,
  isDraft: n.isDraft,
  baseRef: n.baseRefName,
  headRef: n.headRefName,
  headSha: n.headRefOid,
  author: n.author?.login ?? 'ghost',
  labels: n.labels.nodes.map((l: any) => l.name),
  reviews: n.latestOpinionatedReviews.nodes.map((r: any) => ({ author: r.author?.login ?? 'ghost', state: r.state, commit: r.commit?.oid ?? null, submittedAt: r.submittedAt })),
  ci: (n.commits.nodes[0]?.commit?.statusCheckRollup?.state ?? null) as CiState,
  updatedAt: n.updatedAt,
});

const toIssue = (n: any): Issue => ({ number: n.number, title: n.title, url: n.url, labels: n.labels.nodes.map((l: any) => l.name), assignees: n.assignees.nodes.map((a: any) => a.login) });

const split = (repo: string) => {
  const [owner, name] = repo.split('/');
  return { owner, name };
};

/** Every open PR or issue on a milestone, page by page. */
async function milestoneItems(gh: Gh, repo: string, number: number, kind: 'pullRequests' | 'issues'): Promise<any[]> {
  const out: any[] = [];
  let after: string | null = null;
  do {
    const q = `query($owner: String!, $name: String!, $n: Int!, $after: String) { repository(owner: $owner, name: $name) { milestone(number: $n) {
      ${kind}(first: 50, states: OPEN, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${kind === 'pullRequests' ? PR_FIELDS : ISSUE_FIELDS} } } } } }`;
    const d: any = await gh.graphql(q, { ...split(repo), n: number, after });
    const conn = d.repository.milestone[kind];
    out.push(...conn.nodes);
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after);
  return out;
}

async function mergedSince(gh: Gh, repo: string, base: string, since: string | null, until: string | null): Promise<Merged[]> {
  const range = since && until ? `${since}..${until}` : since ? `>=${since}` : until ? `<=${until}` : '';
  const search = `repo:${repo} is:pr is:merged base:${base}${range ? ` merged:${range}` : ''}`;
  const out: Merged[] = [];
  let after: string | null = null;
  do {
    const d: any = await gh.graphql(
      `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 100, after: $after) { pageInfo { hasNextPage endCursor }
        nodes { ... on PullRequest { number title url mergedAt author { login } } } } }`,
      { q: search, after },
    );
    out.push(...d.search.nodes.filter((n: any) => n.number).map((n: any) => ({ number: n.number, title: n.title, url: n.url, mergedAt: n.mergedAt, author: n.author?.login ?? 'ghost' })));
    after = d.search.pageInfo.hasNextPage ? d.search.pageInfo.endCursor : null;
  } while (after);
  return out;
}

/** The fields of kangaroo.config.ts the app's release workflow reads, by the same regex rule as scripts/release-manifest.ts there. */
export function parseWrapperConfig(src: string | null): WrapperConfig | null {
  if (src === null) return null;
  const key = (k: string) => new RegExp(`^\\s*${k}:\\s*(['"])([^'"\\n]+)\\1`, 'm').exec(src)?.[2] ?? null;
  return { version: key('version'), networkSeed: key('networkSeed'), holochainVersion: key('holochainVersion'), bootstrapUrl: key('bootstrapUrl') };
}

/** `holonix.url = "github:holochain/holonix?ref=main-0.7"` is Holochain 0.7. */
export const holochainLineOf = (flake: string | null) => (flake ? (/holonix\?ref=main-(\d+\.\d+)/.exec(flake)?.[1] ?? null) : null);

export async function fetchSnapshot(c: ReleaseConfig, gh: Gh = ghClient()): Promise<Snapshot> {
  const repo = c.app.repo;
  const [info, ms, labels, releases, runs, milestones] = await Promise.all([
    gh.rest<any>(`/repos/${repo}`),
    gh.rest<any>(`/repos/${repo}/milestones/${c.app.milestone}`),
    gh.rest<any[]>(`/repos/${repo}/labels?per_page=100`),
    gh.rest<any[]>(`/repos/${repo}/releases?per_page=30`),
    c.app.heavyWorkflow ? gh.rest<any>(`/repos/${repo}/actions/workflows/${c.app.heavyWorkflow}/runs?per_page=100`) : Promise.resolve({ workflow_runs: [] }),
    gh.rest<any[]>(`/repos/${repo}/milestones?state=open&per_page=100`),
  ]);
  const base = info.default_branch as string;
  const version = versionOf(ms.title);

  // the previous release is the newest published one that is not this release's own tag
  const published = releases.filter((r) => !r.draft && r.published_at).sort((a, b) => b.published_at.localeCompare(a.published_at));
  const own = published.find((r) => r.tag_name === version) ?? null;
  const previous = published.find((r) => r.tag_name !== version && (!own || r.published_at < own.published_at)) ?? null;

  // package.json and flake.nix only feed the desktop pairing check, so a release with no wrapper does not read them
  const [prNodes, issueNodes, merged, pkg, flake] = await Promise.all([
    milestoneItems(gh, repo, c.app.milestone, 'pullRequests'),
    milestoneItems(gh, repo, c.app.milestone, 'issues'),
    mergedSince(gh, repo, base, previous?.published_at ?? null, own?.published_at ?? null),
    c.wrapper ? gh.raw(repo, 'package.json', base) : Promise.resolve(null),
    c.wrapper ? gh.raw(repo, 'flake.nix', base) : Promise.resolve(null),
  ]);

  // every #N the notes mention, in one query, so a link to it is exact
  const nums = referencedNumbers(c);
  const refs: Snapshot['app']['refs'] = {};
  if (nums.length) {
    const fields = nums.map((n) => `n${n}: issueOrPullRequest(number: ${n}) { __typename ... on PullRequest { title url } ... on Issue { title url } }`).join('\n');
    const d: any = await gh.graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, split(repo));
    for (const n of nums) {
      const r = d.repository[`n${n}`];
      if (r) refs[String(n)] = { kind: r.__typename === 'PullRequest' ? 'pr' : 'issue', title: r.title, url: r.url };
    }
  }

  // the next milestone: the open one due soonest after this one
  const next = milestones
    .filter((m) => m.number !== ms.number && m.due_on && (!ms.due_on || m.due_on > ms.due_on))
    .sort((a, b) => a.due_on.localeCompare(b.due_on))[0];

  let wrapper: Snapshot['wrapper'] = null;
  if (c.wrapper) {
    const w = c.wrapper;
    const wms = (await gh.rest<any[]>(`/repos/${w.repo}/milestones?state=all&per_page=100`)).find((m) => m.title === ms.title);
    let prs: Pr[];
    if (wms) prs = (await milestoneItems(gh, w.repo, wms.number, 'pullRequests')).map(toPr);
    else if (w.prs.length) {
      const fields = w.prs.map((n) => `n${n}: pullRequest(number: ${n}) { state ${PR_FIELDS} }`).join('\n');
      const d: any = await gh.graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, split(w.repo));
      prs = w.prs.map((n) => d.repository[`n${n}`]).filter((p: any) => p && p.state === 'OPEN').map(toPr);
    } else prs = [];
    const withConfig: WrapperPr[] = await Promise.all(prs.map(async (p) => ({ ...p, config: parseWrapperConfig(await gh.raw(w.repo, 'kangaroo.config.ts', p.headSha)) })));
    wrapper = {
      repo: w.repo,
      releaseBranch: w.releaseBranch,
      releaseConfig: parseWrapperConfig(await gh.raw(w.repo, 'kangaroo.config.ts', w.releaseBranch)),
      markedBy: wms ? 'milestone' : 'config',
      prs: withConfig,
    };
  }

  const prs = prNodes.map(toPr);
  const issues = issueNodes.map(toIssue);
  const logins = new Set<string>([...prs.map((p) => p.author), ...prs.flatMap((p) => p.reviews.map((r) => r.author)), ...issues.flatMap((i) => i.assignees), ...merged.map((m) => m.author), ...(wrapper?.prs ?? []).map((p) => p.author)]);
  const others = [...logins].filter((l) => !(l in c.maintainers) && l !== 'ghost').sort();
  const found = await Promise.all(others.map((l) => gh.rest<any>(`/users/${l}`).catch(() => null)));
  const names: Record<string, string> = {};
  others.forEach((l, i) => {
    if (found[i]?.name) names[l] = String(found[i].name).split(/\s+/)[0];
  });
  // only the runs at a PR's current head matter; keeping just those keeps a recorded snapshot small
  const heads = new Set(prs.map((p) => p.headSha));

  return {
    app: {
      repo,
      defaultBranch: base,
      milestone: {
        number: ms.number,
        title: ms.title,
        url: ms.html_url,
        state: ms.state,
        dueOn: ms.due_on,
        closedAt: ms.closed_at,
        openCount: ms.open_issues,
        closedCount: ms.closed_issues,
      },
      nextMilestone: next ? { number: next.number, title: next.title, url: next.html_url } : null,
      labels: labels.filter((l) => l.name.startsWith(c.labelPrefix)).map((l) => ({ name: l.name, description: l.description ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
      prs: prs.sort((a, b) => a.number - b.number),
      issues: issues.sort((a, b) => a.number - b.number),
      merged: merged.sort((a, b) => a.number - b.number),
      previousRelease: previous ? { tag: previous.tag_name, publishedAt: previous.published_at } : null,
      ownRelease: own ? { tag: own.tag_name, publishedAt: own.published_at } : null,
      heavyRuns: (runs.workflow_runs as any[]).filter((r) => heads.has(r.head_sha)).map((r) => ({ headSha: r.head_sha, status: r.status, conclusion: r.conclusion, createdAt: r.created_at, url: r.html_url })),
      refs,
      packageVersion: pkg ? (JSON.parse(pkg).version ?? null) : null,
      holochainLine: holochainLineOf(flake),
    },
    wrapper,
    names,
  };
}
