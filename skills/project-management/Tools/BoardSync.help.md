# BoardSync.ts

Deterministic git and GitHub plumbing for `Workflows/BoardSync.md`. Every subcommand prints JSON to stdout; errors go to stderr with exit 1. Uses `execFile` with argument arrays only, never a shell string.

```bash
B=../Tools/BoardSync.ts
bun $B <subcommand> [--repo <path>] [options]
```

`--repo` defaults to the current directory and is resolved to the git toplevel.

**Common flags** (`[common]` in the usage lines), accepted by every subcommand except `judge`:

| Flag | Effect |
|---|---|
| `--base <ref>` | The integration branch, overriding every resolution rule below |
| `--no-consensus` | Skip the open-PR graph refinement, so no network call is made for the base |
| `--slug owner/name` | The GitHub repo, when the origin remote cannot say |
| `--closing-verbs a,b,c` | Replace GitHub's closing verbs (close/closes/closed, fix/fixes/fixed, resolve/resolves/resolved) for this run; a `closingVerbs` array in `.local/board-sync.json` does the same persistently. Check the repo's convention first: `Impl #N` is not closing on a repo whose PRs use it for issues that stay open, so adding `impl` there manufactures false `landed` findings. `sweep` and `crosswalk` echo the verbs in force under `closingVerbs` |

**Unknown flags exit 1.** A misspelled flag (`--stale-pr-day 5`) used to be ignored, which switches a rule to its default as silently as a NaN threshold would.

**Read-only against GitHub.** There is no mutation path in this tool. The only git write it performs is its own anchor commit in `commit`; `judge` writes only the local judged ledger. Proposing and applying board changes belongs to the workflow, behind the approval stop. `--fetch` is the one local side effect: it runs `git fetch --prune origin` to refresh remote-tracking refs.

**The tool emits evidence, never verdicts.** `signal` values are mechanical labels from the join. Deciding what to do about them is the model's job, and closing an issue is the user's.

## The base branch problem

Every subcommand needs an integration branch to measure against. Resolution order: `--base` flag, then the **open-PR graph root**, then `origin/HEAD`, then the first existing of `main`, `master`, `dev`, `develop`. The chosen base and its `baseSource` are always in the output.

`origin/HEAD` lies more often than you would expect. On a repo where the default branch was set once and development moved elsewhere, it points at a branch nobody has touched in months, and every ahead/behind number computed against it is meaningless. Every subcommand therefore refines the base from the **open-PR graph**: the integration branch is the graph ROOT, a base ref that is not itself the head of an open PR. When that differs from the detected base it says so in `warnings` and sets `baseSource: "pr-graph-root"`.

This used to be a majority vote (the branch most open PRs target), which is right on a flat repo only by accident: with one base it always wins. It is wrong the moment the repo has a stacked PR, and wrong silently, which is the worst way for a base to be wrong. Measured on h-REA/hrea 2026-08-17: four open PRs with bases `sprout` x1, `main-0.6` x2, `feat/vf-proposal-purpose` x1. The vote returned `main-0.6`, which is PR #406's own head, so #406 scored as merged into itself and the whole Holochain 0.6 upgrade read as landed. The graph root returns `sprout`. On the flat control repo the two rules agree exactly, which is the point: the graph root is a strict improvement, not a different answer.

Multiple roots are legitimate: a repo taking PRs into both `main` and `dev` has two, the most-targeted one wins, and `warnings` names them all. Zero roots means every base is also a head, a cycle GitHub cannot produce, so it means a partial fetch or a base retargeted mid-flight: the tool warns and falls back rather than guessing.

A base that is the head of a MERGED PR whose origin tip is still that PR's head is a finished branch, not a second integration base: an open PR targeting it gets a `retarget it` warning and leaves the root vote. A branch that merged once and moved on (hREA's `sprout` after #185) is untouched by this rule.

When the graph root settles the base, the `origin/HEAD unset` fallback note is dropped, since it no longer describes the choice. The fallback note itself only appears when more than one of `main`, `master`, `dev`, `develop` exists, because with one there was nothing to pick.

Measured on a real repo: `origin/HEAD` resolves to `main` (last moved 2026-05-15) while all six open PRs targeted `dev`.

## Staleness

Remote-tracking refs go stale the moment someone merges upstream, and a stale ref set makes freshly-merged branches look like orphans. This is the highest-value false positive the tool can produce, so `crosswalk` always checks: it compares `git ls-remote --heads origin` against local `refs/remotes/origin/*` and reports

- `baseDrifted` when the base head moved upstream,
- `deletedUpstream` for refs on disk that no longer exist upstream, which is the usual post-merge branch deletion,
- `movedUpstream` for heads that advanced since the last fetch.

Any of these sets `remote.stale: true` and adds a `STALE:` warning pointing at `--fetch`. The comparison reads full refnames: a local branch literally named `origin/main` makes git shorten the remote-tracking ref to `remotes/origin/main`, which used to fake a deleted-plus-new pair on a fresh repo. Such a branch also shadows the remote ref for every `origin/main` rev git resolves, so the tool warns to rename it. Settling staleness without writing refs: `git ls-remote --heads origin <branch>` against `git rev-parse origin/<branch>`. This was not theoretical: during the tool's own test run two PRs merged upstream and the orphan count read 6 until a prune brought it to 4.

## baseline

```bash
bun $B baseline [--repo <path>] [--base <ref>]
```

Where the next sync should read history from. Looks for the newest commit whose message starts with `chore(board-sync)`, then falls back to `.local/board-sync.json`.

```json
{ "sha": null, "date": null, "source": "none", "mode": "full",
  "manifest": ".local/board-sync.json", "branch": "dev",
  "base": "origin/main", "baseSource": "pr-graph-root",
  "commits": 155, "warnings": [] }
```

`sha: null` with `mode: "full"` means no anchor exists yet, so the first run sweeps everything.

## branches

```bash
bun $B branches [--repo <path>] [--base <ref>] [--fetch]
```

Every local and remote branch, with the thing a `git log` on the checked-out branch cannot see: how much unmerged work each one holds.

Per branch: `name`, `ref`, `remote`, `remoteName`, `head`, `lastCommit` (sha, date, author), `ahead`, `behind`, `merged`, `parent`, `aheadParent`, `stacked`, `openChildren`, `issueRef`, `issueRefSource`, `worktreePath`, `hasOpenPr` (null here, filled by `crosswalk`).

**Stack-aware fields.** `ahead` and `behind` are against the integration base, which is what a board sweep reports. `parent` is the branch's own open-PR base, `aheadParent` is what it holds that its parent does not, and `merged` is computed against `parent` when there is one. In a stack an intermediate slice is ahead of the integration base by every slice beneath it, so the old `ahead === 0` test never fired and a fully landed slice could never read as merged. Measured on hREA: `test/sweettest-baseline` is `ahead` 49 against `sprout` but `aheadParent` 7, and 7 is the number that describes its PR.

`openChildren` counts open PRs targeting this branch. **Non-zero means never squash, rebase or delete it** without restacking the children first; `git/Workflows/Stack.md` owns that procedure. `stacked` is true when the branch's parent is itself an open PR head.

All four degrade cleanly: with no `gh`, no auth, or no open PRs, `parent` and `aheadParent` are null, `stacked` is false, `openChildren` is 0, and `merged` falls back to the base-relative test, so flat-repo output is byte-identical to before.

The summary dedupes: a branch checked out locally AND present on the remote is one branch, not two. `unmerged` counts unique bare names, `unmergedRefs` counts raw refs.

## history

```bash
bun $B history [--repo <path>] [--base <ref>] [--since <sha>] [--limit N] [--fetch]
```

A commit walk across **every** ref, not just the checked-out branch, from the anchor forward. Without `--since` the anchor comes from the manifest; without a manifest it is a full sweep.

Per commit: `sha`, `date`, `author`, `subject`, `issueRefs`, `closesRefs`, `merged`, `branches`.

`merged` means reachable from the base. "This commit exists" and "this commit is on the integration branch" are different claims and must never be conflated. The reachable set is built with one `rev-list`, so membership is free; branch attribution costs one `rev-list` per unmerged branch.

Scale guard: capped at `--limit` (default 5000) with `historyWindow.sampled: true` when the cap is hit.

## github

```bash
bun $B github [--repo <path>] [--slug owner/name]
```

One dump with no arbitrary limits: issues in all states (1000), PRs in all states with bodies and `headRefOid` (500), milestones (all), and the project boards. The slug is parsed from the origin remote; both SSH and HTTPS forms work.

Per PR the body is parsed into `issueRefs` (every `#N` of this repo) and `closesRefs` (only the closing-verb forms). Issue `#0` is never a valid ref. A reference glued to a preceding token belongs to something else and is skipped: `h-REA/graphql-developer-docs#9` in hREA PR #419 used to make local issue 9 read as work in flight. `owner/repo#N` still counts when it names this repo's own slug.

**Boards.** The candidates are the boards LINKED TO THE REPO (GraphQL `repository.projectsV2`), in `boards.candidates` with number and title, `boards.source: "repo"`. Counting every board the owner has made a personal repo with no board read as ambiguous, and auto-selected an owner's single unrelated board so every open issue read as not on it. The owner's list stays in `boards.projects`, and becomes the candidates (`source: "owner"`, with a warning) only when the link query fails.

| Candidates | Result |
|---|---|
| 0 | No board: `found: 0`, board rules off, nothing to ask |
| 1 | Selected and read, unless it holds none of this repo's open issues (a finished milestone board, like hREA's MMR): then dropped with a warning naming `--board N` |
| 2+ | `ambiguous: true`, items NOT fetched, candidates listed in the warning. The workflow asks; the tool does not guess |

`--board N` reads that board whatever the candidates, warning when it is not linked to the repo or holds none of its open issues. `--board none` declares the repo has no board, so the board rules stay off without a question. Anything else exits 1 before any network call. Only items whose content belongs to this repo join to its issue numbers, since one board can span several repos.

`counts` carries `issuesOpen`, `issuesClosed`, `prsOpen`, `prsMerged`, `milestones`, `issuesNoMilestone`, `issuesNoAssignee`.

Requires `gh` on PATH and authenticated. Dies with a clear message otherwise.

## crosswalk

```bash
bun $B crosswalk [--repo <path>] [common] [--since <sha>] [--fetch] [--board <number>|none]
```

The mechanical join, and the reason the tool exists. Combines branches, history, and GitHub state into per-issue evidence.

Per open issue: `branches`, `openPrs`, `mergedPrs`, `closingPrs`, `inflightClosingPrs`, `readyClosingPrs` (the non-draft ones), `commits`, `ageDays`, `updatedAt`, `milestone`, `assignees`, `labels`, `boardStatus`, `onBoard`, `docs`, `signal`.

### Signals

| Signal | Meaning | Strength |
|---|---|---|
| `landed-closing` | a merged PR used a closing keyword, issue still open | strong |
| `work-in-flight` | an open PR closes it, or a live branch names it | strong |
| `inflight-mentioned` | an open PR only mentions it in prose (`Part of #N`, a house verb like `Impl #N`) | **weak, review only** |
| `landed-mentioned` | a merged PR only mentions it in prose | **weak, review only** |
| `no-activity` | no branch, no PR, no commit reference | neutral |
| `orphan-branch` | branch ahead, no open PR, has an issue ref | branch-level |
| `untracked-work` | branch ahead, no open PR, no issue ref | branch-level |
| `pr-closed-unmerged` | branch ahead and its PR was closed without merging, with no merged PR on the same head | branch-level |

The `landed-closing` / `landed-mentioned` split is load-bearing and was added after verification killed the collapsed version. A merged PR that wrote `Closes #45` is strong evidence the issue should close. A merged PR that merely says "#45" in prose is evidence of nothing. Collapsing the two manufactures false positives.

Measured on a real repo: 11 issues sat in `landed-mentioned` and **zero** in `landed-closing`, because no merged PR in that repo's history has ever used a closing keyword on a still-open issue. The collapsed signal would have proposed eleven wrong closes.

### Issue-ref precedence for branches

`leading` digits after an optional type prefix, then `trailing` digits, then `pr-body`. All require a hyphen boundary and reject zero, so `chore/holochain-0.7` yields null rather than issue 0. `issueRefSource` always reports which rule won.

The `pr-body` fallback matters because commit messages carry almost no linkage in practice. On one repo a single `#137` appeared across four feature branches while PR bodies carried twenty distinct issue numbers. A tool that greps commits for `Closes #N` and stops there finds nothing.

Closed-but-unmerged PR bodies are used for the fallback too, since a dead PR still names the issue its stranded branch was for.

Integration branches are excluded from orphan classification: `main` being ahead of `dev` is by design, not an orphan.

**Squash merges.** A branch whose merged PR's `headRefOid` is its head, or contains it, is landed: its commits never reach the base, so it reads as ahead forever. It goes to `landedBranches` (a cleanup candidate), never to `orphanBranches`, and a merged PR outranks an older closed-unmerged one on the same head. A branch that moved past its merged head stays an orphan and lists the merged PR in `mergedPrs`, so the reader sees it holds post-merge work.

**Remotes.** PR head names are origin's branches, so only `origin/*` refs are classified. Refs under another remote (a fork, or one no longer configured) are named in `otherRemoteBranches` and a warning, never as orphans.

**Local-only branches** with commits and no remote counterpart are listed in `localOnlyBranches`. They are never drift, since the forge cannot see them, but they keep a clean verdict from being a blind one. A local base ahead of its origin (factorio-advisor: `master` 16 commits ahead) gets its own warning.

## sweep

```bash
bun $B sweep [--repo <path>] [common] [--fetch] [--board <number>|none] [--stale-issue-days N] [--stale-pr-days N] [--merged-window-days N] [--judged <file>]
```

The maintenance verdict: the crosswalk reduced to drift counts by class, so a timer or a script reads one object instead of re-deriving counts. Same GitHub reads as `crosswalk`, plus the anchor lookup `baseline` does.

| Exit | `overall` | Meaning |
|---|---|---|
| 0 | `clean` | Every rule ran and found nothing left after the ledger |
| 2 | `drift` | Findings to judge |
| 3 | `incomplete` | No drift, but several linked boards and none chosen, so the board rules never ran. Answer with `--board N` or `--board none` |
| 1 | | Error, as everywhere else |

Top level: `slug`, `generatedAt`, `base`, `baseSource`, `anchor` (`sha`, `date`, `source`), `thresholds`, `closingVerbs`, `boards` (`found`, `source`, `candidates`, `selected`, `ambiguous`, `none`), `docsJoined`, `docs`, `overall`, `drift`, `remoteStale`, `counts`, `issues` (non-live only), `orphanBranches`, `unreconciledMergedPrs`, `stalePrs`, `boardClosedNotDone`, `landedBranches`, `localOnlyBranches`, `judged` (`ledger`, `acknowledged`, `changed`), `warnings`.

Every finding in the five lists carries a `key` and a `fingerprint` of its evidence. Keys: `issue:N`, `branch:origin/<name>` (the remote is part of the key), `merged-pr:N`, `stale-pr:N`, `board-closed:N`.

Each issue finding carries what a judgment needs without a second call: `class`, `reasons` (naming the PRs that caused it, e.g. `prose mention only, in merged #202`), `updatedAt`, `milestone`, `labels`, `boardStatus`, `openPrs`, `mergedPrs`, `closingPrs`. Each stale PR carries `baseRefName`, `headRefName`, and `stackedOn`, the open PR whose head it targets, so a PR held because it sits on an unmerged parent is visible mechanically.

`--stale-issue-days`, `--stale-pr-days` and `--merged-window-days` take a whole number of days; anything else exits 1 before any network call, because a NaN threshold would switch the rule off silently.

### Classes

The classes are **mechanical and provisional**: the bucket each open issue's evidence points at, not a decision. First match wins.

| Class | Rule |
|---|---|
| `landed` | signal `landed-closing` |
| `drifted` | board disagrees: open issue not on the selected board, on the board with no Status, board says Done, a ready closing PR while the board is not In Review, a draft closing PR while the board is neither In Progress nor In Review, or In Progress / In Review with signal `no-activity` |
| `fog` | signal `landed-mentioned` or `inflight-mentioned` (see the Signals table) |
| `stale` | signal `no-activity` and `updatedAt` older than `--stale-issue-days` (default 90) |
| `live` | everything else |

Status names compare case-insensitively: R&O's option is `In progress`, and the exact-case rule silently skipped it. Board rules only fire when a board was read, so a repo with no linked board, or an ambiguous one, yields no `drifted` issues rather than wrong ones.

`stale` is age alone. It does not weigh priority or milestone, so a roadmap-heavy repo (for example 30 of 59 open issues, P1 epics included) holds exit 2 until the backlog is judged. The ledger is the answer, not a weaker rule: judge the bucket once with `judge --class stale`, and every acknowledgement holds as the issues age.

**Merged PRs.** `mergedPrs.sinceAnchor` counts merged PRs after the anchor date. With no anchor it counts the last `--merged-window-days` (default 90), because a first run used to replay the whole history (hREA: 118 PRs back to 2019); older PRs still reach the verdict through their issues' `landed-mentioned` signal. `unreconciled` is the subset whose body still names an open issue, split into `unreconciledClosing` and `unreconciledMentionOnly`. `coveredByIssues` counts the unreconciled PRs whose every open issue is already an issue finding: such a PR is that finding's evidence, not a second finding, so it leaves `unreconciledMergedPrs` and `drift` (R&O's docs PR #202 used to count eleven times). A merged PR naming a live issue stays a finding.

`stalePrs` are open PRs whose `updatedAt` is older than `--stale-pr-days` (default 30). `board.closedIssuesNotDone` counts board items for closed issues not in Done; `itemsWithoutIssue` is reported but is not drift. `orphanBranches.landedByMergedPr` counts squash-landed branches, which are not drift.

`drift` is the sum of `landed`, `drifted`, `fog` and `stale` issues, orphan branches, uncovered unreconciled merged PRs, stale PRs and closed-not-Done board items, minus the acknowledged ones. `counts` stays the raw evidence, with `counts.acknowledged` beside it.

### The judged ledger

`<repo>/.local/board-sync-judged.json` (override with `--judged <file>`) maps a finding key to the fingerprint a judgment read, a note, a `disposition` and a date. A finding whose key and fingerprint both match is moved out of the lists and out of `drift` into `judged.acknowledged`, which echoes each entry's note and disposition. A finding whose fingerprint moved stays drift and is named in `judged.changed`, so the report can say why it came back. `sweep` reads the ledger and never writes it; pass `--judged` to a path outside the repo for a read-only run.

Fingerprints hold only the evidence each class rests on:

| Finding | Fingerprint | So this reopens it | And this does not |
|---|---|---|---|
| `landed` issue | the closing PRs | another closing PR | a board move |
| `drifted` issue | board status, on-board, closing PRs, signal | any board move | a new prose mention |
| `fog` issue | signal, open and merged PRs naming it | a new PR mention, a merge | a board move, such as applying a staged STATUS fix |
| `stale` issue | the class and signal only | any PR, branch or commit reference | age |
| merged PR | the refs as written in its body | an edited body | one of its issues closing |
| stale PR | draft flag and `updatedAt` | any update | age |

Every stale issue shares one fingerprint by design: the key carries its identity, and there is no other evidence to pin. Without this ledger a mention-only finding would hold the exit code at 2 on every timer run until its issue closed.

The classifier (`classifyIssue`, `driftReasons`, `sweepVerdict`) is exported and covered by `BoardSync.test.ts` with computed fixtures.

## judge

```bash
bun $B judge [--repo <path>] --verdict <sweep.json> (--keys k1,k2 | --class landed|drifted|fog|stale) --note "why" [--disposition overturned|deliberate|deferred] [--judged <file>] [--dry-run]
```

Records settled findings from a saved `sweep` output into the judged ledger, taking each fingerprint from that file so the ledger pins exactly the evidence the judgment read. `--class` takes every issue finding of that class in the verdict, the bulk path for a legacy backlog judged by bucket; it combines with `--keys`. A key that is not an open finding in the verdict exits 1, so findings made outside the sweep (a convention the sweep cannot check, a board question) go in the report, not the ledger.

`--disposition` records how the finding was settled, so the report's sections can be regenerated from the ledger:

| Disposition | Meaning |
|---|---|
| `overturned` (default) | The reading rejected the provisional class; the evidence says nothing is wrong |
| `deliberate` | A recorded decision explains it; the note carries the recall id |
| `deferred` | An unapproved plan already proposes the action; the note names the plan |

Writes only the ledger file; `--dry-run` writes nothing. The ledger is keyed by finding, not by board: a finding judged under one `--board` and swept under another has a different fingerprint and comes back as changed, which is the right answer.

## commit

```bash
bun $B commit [--repo <path>] [--changes N] [--message "..."] [--dry-run]
```

Writes `.local/board-sync.json` and an anchor commit so the next run is incremental. `--dry-run` prints the intended subject and body and writes nothing.

When the repo's `.gitignore` covers the manifest (a repo that ignores `.local/`), `git add` would refuse it, so the anchor is an empty `chore(board-sync)` commit and the manifest stays a local file; the output says `manifestTracked: false`. The anchor lookup reads the commit subject first, so the next run still windows from it. Exits 1 without committing when the index already holds staged changes, since the anchor commit would carry them.

## Importing the helpers

`issueFromBranch`, `refsInText`, `closesInText`, `slugFromRemote`, and the sweep classifier are exported and the CLI is behind an `import.meta.main` guard, so they can be imported and tested directly.

```ts
import { issueFromBranch } from "./BoardSync.ts";
issueFromBranch("feat/ndo-dna-anchor-112"); // { issue: 112, source: "trailing" }
```
