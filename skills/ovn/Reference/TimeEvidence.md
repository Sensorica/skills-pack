# Time Evidence

**Load when reconstructing what work was done in a period, and how many hours to report
for it.** Consumed by the `OVN` skill (`ContributionReport`), which reads this file and never
restates it.

An hour reported to a network or a client is a claim about reality. This file owns how
that claim is grounded. It knows nothing about processes, roles, jobs, invoices, or
forms: what a consumer does with a `WorkDay` is the consumer's business.

---

## The Contract

```
INPUT
  period          {from, to}
  repo_paths[]    git repositories
  doc_areas[]     non git directories whose file writes are artifacts
  mail_sources[]  optional, per task or per period mailbox paths
  identity        git emails, forge handles, tracker username
  collaborators[] name, git_names[], forge handle
  subject_terms[] names that identify this engagement in a session title or goal

OUTPUT  WorkDay[]
  date
  artifacts[]     commits, worktree branches, MRs, PRs, file writes, emails, comments
  window          first to last artifact, or the session window
  minutes         the reported figure
  grade           verified | windowed | estimated
  basis           which layer produced the figure
  excluded[]      what was found and deliberately not counted, with the reason
```

Every consumer renders `grade` and `basis` beside every figure. A total that mixes
grades is decomposed, never blended.

---

## Layer 1: Session Logs, Ground Truth

`{repo}/.local/{consumer}-log.yaml`, written at the end of a work session by the
consumer's `LogSession` workflow. OVN writes `ovn-log.yaml`.

Entries in range are authoritative wall clock time. Grade `verified`. Nothing below
overrides them.

Days before the first log entry are `windowed` or `estimated` at best. Say so, and point
at `LogSession` as the fix for next period.

---

## Layer 2: Agent Session Records

When your agent keeps a history of its sessions with timestamps (a conversation log, a
session list), each session in range supplies **two** things:

- **When**: the wall clock window, from its first to its last message. Grade `windowed`.
- **What**: its summary or opening request, which names the work in words a commit may not.

A session joins the engagement when its title or summary matches `subject_terms[]` on word
boundaries, or when it worked in one of the `repo_paths[]`. Confirm a session that matched
on a vague title before counting it. A session with no end time is open: never count the
gap to now as worked time. When your agent keeps no such history, this layer is absent;
say so in the report and rely on Layers 1 and 3.

---
## Layer 3: Artifacts

### Merged git history

For each repo path:

```bash
git log --since=SINCE --until=UNTIL --format="%H|%ad|%an|%s" --date=short
git show HASH --shortstat --format=""
```

Split commits into the user's and each collaborator's, by author match against
`identity` and `collaborators[*].git_names`. Collaborator commits never enter the
user's statistics; they are named in a separate note.

Capture commit times (`--date=format:'%Y-%m-%d %H:%M'`) so a day can be bounded when no
better evidence exists.

### Unmerged work

Merged-only `git log` is blind to work sitting on an open branch. Determine the base:

```bash
git -C {repo} symbolic-ref --short refs/remotes/origin/HEAD    # fall back: dev, main, master
git worktree list
```

For each non main worktree:

```bash
git -C {wt} log BASE..HEAD --since=SINCE --until=UNTIL --format="%H|%ad|%an|%s" --date=short
git -C {wt} diff BASE...HEAD --shortstat
```

Or use `git log --all` when worktrees are not the local convention.

### Documents

File writes in `doc_areas[]` are artifacts of the same standing as commits. Coordination,
sales and liaison work often leaves nothing else.

### Mail

When `mail_sources[]` is supplied, messages sent and received in range are dated
artifacts. For work that produces no commit, mail is frequently the strongest evidence
available, and it is already sorted by subject by whoever did the work.

Mail bodies are read for evidence and never copied into any persisted artifact beyond a
neutral summary of what the work was.

An unreachable mail source degrades those days to a lower grade and says so. It never
fails the run and never becomes a silent gap.

Grade `windowed` when the artifacts bound a day; the artifact span is the window.

---

## Layer 4: Complexity Estimate

Only when nothing above exists. Grade `estimated`, always labelled, never rounded up
quietly.

| Shape | Estimate |
|-------|----------|
| Simple doc or config commit | 0.5h each |
| Frontend PR, 10 to 30 files | 3 to 5h |
| Backend PR, integrity plus coordinator | 4 to 8h |
| Large multi file PR, 50+ files | 5 to 8h |
| Test suite PR, 8+ scenarios | 4 to 6h |

Padding beyond a verified window for review, planning and issue authoring is allowed, but
it is **shown separately** and never folded into a figure labelled verified. Every day
carries both its verified window and its reported figure.

---

## Deduplication

The same work must never be counted twice. Three cases, all of them observed in practice:

**Stale or prunable worktrees.** A branch whose commits already exist on the base as a
squash, same subject different hash, is stale. Exclude it from unmerged totals and say
so. `git worktree list` marks these `prunable`.

**Stacked merges.** A PR merged into another PR's branch rather than into the base is
merged but not reachable from the base. Report it in its own row rather than folding it
into either bucket.

**Rebases.** A rebase that replays existing commits is not new work beyond the rebase
itself.

Everything excluded goes into `excluded[]` with its reason, and is reported. Silent
exclusion reads as "covered everything" when it did not.

---

## Collaborative Attribution

For each squash merge (subject ends `(#NNN)` or `(!NNNNN)`), read the body:

```bash
git show HASH --format="%b" --no-patch
```

Scan for `Co-authored-by:` lines matching a known collaborator, and for message lines
(`* feat(...)`, `* fix(...)`) whose content matches a collaborator's git name or forge
handle.

Flagged commits are surfaced with AskUserQuestion before attribution: the commit, what
the user authored, what the collaborator authored. **Never assume the split.**
Collaborator statistics inflate a squash merge's shortstat, so note the caveat wherever
those numbers appear.

---

## Evidence Links

Every deliverable link must resolve to exactly the work it claims, and must be opened and
its result set confirmed before it ships. **A link that returns the wrong set is worse
than no link.**

Derive owner and repo from the remote, never hardcode:

```bash
git -C {repo} remote get-url origin
```

Canonical forms:

```
GitHub PR      https://github.com/{owner}/{repo}/pull/{N}
GitLab MR      https://gitlab.com/{owner}/{repo}/-/merge_requests/{N}
GitHub search  https://github.com/{owner}/{repo}/pulls?q=is:pr+author:{user}+created:{since}..{until}+{keyword}+in:title
```

**`in:title` is load bearing** on search links. A bare keyword also matches PR bodies and
returns unrelated PRs.

Method: pick a keyword that isolates the set, open the URL, read back the returned
numbers, and if the set does not match, try another keyword. If no clean keyword exists,
use the unscoped link and list the specific PRs directly.

Where a repository names worktrees after their merge request, for example
`!{MR}-{slug}`, the number is recoverable from the path. That is the cheapest commit to
deliverable bridge there is.

---

## Reporting Rules

These bind every consumer:

- Never report a figure without its `grade` and `basis`.
- **Never round.** Emit the figure the evidence produced, at minute resolution. If a
  consumer's destination wants coarser granularity, that is the consumer's decision to
  make explicitly, and it says so. Silent rounding destroys information and moves money.
- Never fold an estimate into a verified figure, or extend a window to reach a rounder
  number.
- Never claim a collaborator's commits as the user's work.
- A day in range with artifacts but no derivable figure is a **gap**, reported as a gap.
  A day with no evidence at all is also a gap. Neither is filled with a plausible number.
- Report which layers of ground truth were missing, so the trail says how good it was.
