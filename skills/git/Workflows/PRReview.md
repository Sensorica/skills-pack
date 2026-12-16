# PRReview Workflow

Review a pull request for code quality, Reference/PRGuidelines.md compliance, and merge readiness. Produces a structured APPROVE / REQUEST CHANGES / DISCUSS verdict.

It runs in two modes. On an open PR (a number, or the current branch's PR) it is the review described step by step below. On a branch that has no PR yet it runs in **Pre-open mode** (see that section): the same gates against the local branch and the drafted body, with a `READY TO OPEN` / `FIX BEFORE OPENING` verdict, and every PR on our own repos goes through it before it is opened.

Either mode takes **`--iterative` (`-i`)**: review, fix and review again until the PR is ready, and never merge (see **Iterative mode**).

**`Reference/PRGuidelines.md` is the default guide** (a guide the project itself ships replaces it). Read it once, then apply it directly.

---

## Platform

This pack is GitHub only: `origin` must point at github.com and `gh` must be authenticated. If it is not, stop and say so.

---

## Upstream Remote Detection (fork-aware base branch)

Run immediately after platform detection. The diff base must come from the **upstream** remote (the project being contributed to), not `origin` (the fork). If no upstream remote exists, `origin` is the upstream.

```bash
# Detect the upstream remote — the one that is NOT origin
UPSTREAM_REMOTE=$(git remote | grep -v "^origin$" | head -1)
if [ -z "$UPSTREAM_REMOTE" ]; then
  UPSTREAM_REMOTE="origin"
fi
echo "BASE_REMOTE=${UPSTREAM_REMOTE}"

# Fetch the base branch from the upstream remote so diff is accurate
# (done again in Step 2, but ensures the ref exists for Step 2.5 conflict check)
git fetch "${UPSTREAM_REMOTE}" 2>/dev/null
```

Use `${UPSTREAM_REMOTE}` everywhere a base branch ref is needed (Steps 2, 2.5, 8). Use `origin` only for head-branch operations (fetching the feature branch, force-pushing after rebase).

### Base BRANCH resolution (stack-aware)

The remote above is which repo the base lives in. Which BRANCH is the base is a separate question,
and the PR itself is the authority. Never assume the repo default: a stacked PR targets its parent
slice, and diffing it against the default branch shows every commit from every slice beneath it as
review noise.

```bash
# A PR exists: its own declared base always wins, even over a BASE_BRANCH left in the shell.
# Pre-open mode (no PR_NUMBER): a base the caller set (a stacked layer's parent) is kept as is.
[ -n "$PR_NUMBER" ] && BASE_BRANCH=$(gh pr view "${PR_NUMBER}" --json baseRefName --jq '.baseRefName' 2>/dev/null)

# No PR number (reviewing a local branch)? Ask the PR graph, then fall back.
if [ -z "$BASE_BRANCH" ]; then
  BASE_BRANCH=$(bun ../Tools/Stack.ts parent --branch "$(git branch --show-current)" 2>/dev/null) \
    || BASE_BRANCH=$(git symbolic-ref "refs/remotes/${UPSTREAM_REMOTE}/HEAD" 2>/dev/null | sed "s@^refs/remotes/${UPSTREAM_REMOTE}/@@")
fi
echo "BASE_BRANCH=${BASE_BRANCH}"
```

**When the PR is a stack slice, say so in the review.** Open the review by naming its position and
scope:

```bash
bun ../Tools/Stack.ts chain
```

> This PR is slice 3 of 6, stacked on #411. This review covers only its own N commits; the rest of
> the diff belongs to the parent PRs.

Reviewing a slice against the wrong base is not merely noisy, it produces wrong findings: code
introduced by a parent slice gets attributed to this author, and the "unreviewed" surface looks far
larger than what the PR actually changes.

---

## Step 0 — Load project-specific review guidelines

Before any analysis, check for a project-level review guide at the repo root. **Worktree-aware:** when the review runs inside a git worktree (e.g. `.worktrees/<branch>/`), the project guide lives in the MAIN checkout's root, not the worktree — resolve it via `--git-common-dir`:

```bash
# Main repo root (identical to $PWD when not in a worktree)
MAIN_ROOT=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null | sed 's|/\.git$||')
[ -z "$MAIN_ROOT" ] && MAIN_ROOT=$(pwd)

FOUND_GUIDE=
for f in .local/REVIEW.md REVIEW.md REVIEWING.md .github/REVIEW.md docs/REVIEW.md CONTRIBUTING.md .github/CONTRIBUTING.md; do
  if [ -f "$f" ]; then echo "Found: $f"; cat "$f"; FOUND_GUIDE=1; break; fi
  if [ -f "$MAIN_ROOT/$f" ]; then echo "Found: $MAIN_ROOT/$f"; cat "$MAIN_ROOT/$f"; FOUND_GUIDE=1; break; fi
done
```

- **If found:** read its contents and treat them as a **replacement** for `Reference/PRGuidelines.md` (not additive). The project-specific file takes full precedence — title convention, section names, and review format all come from it.
- **If not found:** proceed silently — `Reference/PRGuidelines.md` is the only guide.

### Step 0b — Hand off to a project review skill when one exists

A guide file says WHAT to check. A project may also ship a review **skill**, which says in what order, against which merge criteria, and in what verdict shape. When it does, that skill outranks this workflow entirely.

```bash
for d in .claude/skills/*review*/ .agents/skills/*review*/; do
  [ -f "$d/SKILL.md" ] && { echo "Project review skill: $d"; break; }
done
```

- **If found:** read that `SKILL.md` and follow it as the procedure. This workflow contributes only the mechanics the project skill does not cover: resolving the PR, fetching the diff, watching CI, and posting to the forge. **Emit the project's verdict shape, not this workflow's.**
- **If not found:** continue with this workflow.

Why the handoff rather than a merge of the two: a project's review procedure is something its maintainers agreed on, often after an argument. Blending it with a general reviewer's defaults produces a review that matches neither, and the contributor cannot tell which rules were applied. One procedure wins, and on someone's own repository it is theirs.

---

## Pre-open mode (the branch has no PR yet)

Every PR on our own repos is reviewed by this workflow BEFORE it is opened, so the PR arrives complete and can be merged in one pass instead of going through a second round for obvious gaps. Callers that open PRs run this mode and treat it as mandatory: `PR.md` Step 3c and `Stack.md` (each layer before `gh stack submit` or `gh stack link`). `/pr-review` with no number on a branch that has no PR also runs this mode.

**Our own repos** are the repositories you own or maintain and land through PRs. A contributor PR to a repository someone else maintains follows that project's own review procedure instead (Step 0b).

**Caller contract.** The caller passes `$PR_BODY_FILE` (the drafted body) and `$PR_TITLE` (the drafted title). Without both, stop and ask for them: the description gates have nothing to check. A caller that already knows the base (a stacked layer, whose base is its parent) also sets `$BASE_BRANCH`, and "Base BRANCH resolution" then keeps it instead of resolving one.

**Variables that Step 1 would have read from the forge are fixed instead:**

| Variable | Pre-open value |
|---|---|
| `PR_HEAD` | `HEAD` (the local branch tip, already in the worktree) |
| `baseRefName` | `$BASE_BRANCH`: the caller's value, else the result of "Base BRANCH resolution" |
| `IS_FORK` | `false` |
| `IS_OWN_PR` | `true` (Step 3a is skipped; this mode only runs on our own repos) |
| title / body | `$PR_TITLE` / the contents of `$PR_BODY_FILE` |

**Step by step:**

- **Step 0d (coherence):** search open and merged PRs and open issues for the same goal (`gh pr list --state all --search "<words of the title>"`, `gh issue list --search "<words>"`).
  An open PR with the same goal is a FIX BEFORE OPENING item: extend or finish that one instead of opening a duplicate.
  A merged PR or an open issue with the same goal is linked from the body, and an older open PR the branch makes obsolete is named so it can be closed or trimmed (`Reference/PRGuidelines.md` § Coherence of open PRs).
- **Step 0c (stale reviews):** skipped: it sweeps submitted reviews on open PRs, and a branch with no PR has none. A session that reviews the queue afterwards runs it then.
- **Step 1:** skip the `gh pr view` / fetches and the comment, review-request and inline-comment fetches; there is no PR and no thread yet.
- **Step 2:** fetch the base only (`git fetch "${UPSTREAM_REMOTE}" "$BASE_BRANCH"`), then diff `${UPSTREAM_REMOTE}/${BASE_BRANCH}...HEAD`.
- **Step 2.5:** no forge merge state exists, so compute it locally:
  ```bash
  git merge-base --is-ancestor "${UPSTREAM_REMOTE}/${BASE_BRANCH}" HEAD \
    && echo "in sync with base" || echo "BEHIND base"
  git merge-tree --write-tree "${UPSTREAM_REMOTE}/${BASE_BRANCH}" HEAD >/dev/null \
    && echo "no conflicts" || echo "CONFLICTS with base"
  ```
  Behind or conflicting is a REQUEST CHANGES item, exactly as in the forge table.
- **Step 3b and 3d:** run in full against `$PR_TITLE` and `$PR_BODY_FILE`; Step 3d groups `git diff "${UPSTREAM_REMOTE}/${BASE_BRANCH}...HEAD" --name-only`, not `origin/{baseRefName}...${PR_HEAD}`.
- **Steps 4, 4b, 4c, 5, 5b, 5c:** run in full on that diff.
- **Step 6 (CI) and Step 6b (threads):** N/A until the PR exists. Step 3b's local CI pre-flight in `PR.md` still applies when CI files changed.
- **Step 7:** heading `## Pre-open Review: {branch}, {title}`. Verdict mapping: `READY TO OPEN` where Step 7 would say APPROVE, `FIX BEFORE OPENING` where it would say REQUEST CHANGES, and DISCUSS becomes a blocker for the user: the PR does not open until they decide.
- **Step 8:** a local `git rebase "${UPSTREAM_REMOTE}/${BASE_BRANCH}"` only, with no push. The caller pushes when it opens the PR.

**Fixing until ready.** Every Request Changes item is fixed on the branch (code, docs, tests, or the body file) and the review re-runs until it reads READY TO OPEN. Fixes are new commits on the branch. If the branch was already pushed, re-push it before the PR is created so the PR shows the reviewed head. Suggestions may stay open but are listed in the body.

**Trace in the PR.** The body file gains a `## Pre-open review` section, last: one line per gate (description, merge state, code findings, documentation, tests, test exhaustivity) with its result, what was fixed to get there, and the suggestions left open.
The verdict stands alone on its own line, `READY TO OPEN` or `FIX BEFORE OPENING` (bold, or after a `Verdict:` or `Verdict.` label, but nothing else on that line, not even a parenthetical): a gate that reads the verdict reads that line, and a verdict inside a sentence is not one. The caller creates the PR with `--body-file "$PR_BODY_FILE"` so the section is not lost. A PR without that section was opened without the gate.

**When a project review skill outranks this workflow (Step 0b).** The project skill supplies the procedure and the verdict shape, as it does for an open PR; this mode supplies only the variables above, the local merge-state check, and the fix-until-ready loop. Map the project's passing verdict to READY TO OPEN and anything else to FIX BEFORE OPENING, and title the PR section `## Pre-open review` anyway so the trace is uniform.

A gap the review cannot close alone (a design choice, a missing decision) stays a blocker and goes to the user before the PR opens, not into the PR as a TODO.

---

## Iterative mode (`--iterative`, `-i`)

the user, 2026-12-03 02:24: « Je demande souvent de faire /pr-review et de travailler dessus iterativement jusqu'à ce que la PR soient prête. un peu comme -mwr, mais sans le merge. »
`/pr-review -i #N` (or `--iterative`) carries a PR from wherever it stands to ready, and stops there.

**Ideal state when the run ends:**

- The PR reads APPROVE at its current head, on a review posted to the forge (on our own PRs a COMMENTED review whose body carries `Verdict: APPROVE`, since the forge refuses an author's approval).
- Every round, the closing one included, was read by a fresh subagent that did not write the fixes: briefed with the diff at the head, the PR body and `Reference/PRGuidelines.md`, never with the session's conclusions; the session posts the verdict it returns.
- It is marked ready under `Reference/PRGuidelines.md` § PR Lifecycle (CI green, or every failing check also failing on the base and named as pre-existing; no conflict with base; no open Request Changes; the `## Pre-open review` section in the body), and, added by this mode, every answered thread resolved (Step 6b).
- **It is not merged**, whoever owns the repository, and whatever `Reference/PRGuidelines.md` § Merge authorisation would otherwise allow.
  `-i` withholds the merge that an APPROVE on `the user` repositories triggers, and the run's last act is a PR comment whose first line, after the AI disclosure if present (your own rules file), is `Held: the merge waits on the user (/pr-review -i).`, which holds it in their words (`Reference/PRGuidelines.md` § Merge authorisation).
  The merge stays a separate act, and it waits for the user's word naming the PR, even for a later `/pr-review #N` without the flag; the run's own comment is never that word.
- The run leaves one line per round in the ISA or the PR's trace: the round, its verdict, what was fixed.

**Each round** is this workflow's review at the PR's head.
Every Request Changes item is fixed on the PR's branch as new commits (under the ManualCommits resolution, never a force-push), pushed, and the next round reviews the new head.
Rounds are not capped.
A PR that is ready when the run starts goes back to draft (`gh pr ready --undo`) before the first push, and sits in draft while any round reads REQUEST CHANGES (Where the verdict goes).
The APPROVE of the closing round is what marks it ready, once CI meets the § PR Lifecycle condition.
Pending CI is waited on in the background as Step 6 says, never answered with a placeholder comment, and the PR is marked ready only once CI meets the § PR Lifecycle condition.
Where checks only start on ready, the run does not mark it ready to start them: it ends with the APPROVE posted and the PR in draft, and its closing comment says CI has yet to run.
Suggestions may stay open, listed in the PR body.


**Where it stops short of ready**, it stops and says why, never papering over: a DISCUSS item or any call that is the user's (raised as a decision card on the board of the work, your own config § Working With the user), a failure it cannot fix from the branch, a red CI it cannot reproduce, or CI that has not run on a draft.
`demo:hold` does not stop the review rounds; it only forbids a merge, which this mode never does anyway.

**Whose branch.** The fixes are pushed to the PR's own branch, so `-i` runs on PRs whose branch the session may push: our own PRs that no other session is active on, meaning all four active-session checks of `Reference/PRGuidelines.md` § Merge authorisation came back empty.
On a contributor's PR, or a branch another session owns, the run reviews once, posts the verdict and stops after that round, pushing nothing unless the user names that PR.

**In a stack** (`skills/git/Workflows/Stack.md`), the layers go one at a time from the bottom: a fix to a lower layer is restacked above it, and an upper layer reaches ready only after the layers beneath it.

**With Pre-open mode** (`-i` on a branch with no PR), the rounds run until READY TO OPEN, as § Pre-open mode already loops.
`-i` adds that the run then drafts `$PR_TITLE` and `$PR_BODY_FILE` itself, opens the PR as a draft, and continues the rounds on it to ready.

---

## Step 0c: Sweep your own stale reviews first

**At the start of any review session on a repository, list the reviewer's own submitted reviews on open PRs whose commit is no longer the head, before reading anything new.**
A Request Changes left behind the head tells the author nothing and tells the next reader something false: it still reads as the reviewer's current position.
Missed on 2026-11-15: four Request Changes reviews of 12 November had fallen behind the head (the author had pushed 2 to 28 commits since), and nobody flagged them during an afternoon of reviews.
the user, 14:57: « À date ça sucks notre process! [...] stales status... ».

```bash
gh api graphql -f query='query($q:String!){ search(query:$q, type:ISSUE, first:50){ nodes{ ... on PullRequest{
  number headRefOid
  reviews(author:"LOGIN", last:20, states:[APPROVED,CHANGES_REQUESTED,COMMENTED]){ nodes{ state submittedAt commit{ oid } } } } } } }' \
  -f q="repo:OWNER/REPO is:pr is:open reviewed-by:LOGIN"
# For each PR whose latest review's commit.oid differs from headRefOid, the commits since:
gh api repos/OWNER/REPO/compare/{review commit}...{headRefOid} --jq .ahead_by
```

List each stale one first, on the board or in the session, as `#{N}: {state} at {short sha}, {ahead_by} commits behind`.
Each gets a re-review that opens by answering every earlier point of the reviewer (answered, partly, not answered), each with its `file:line` at the head, before it reads the new commits for new findings.
That re-review ends on a status like any other (Step 7), and its earlier threads get their outcome at submission (Step 6b).

---

## Step 1 — Resolve target and gather full context

Accept either a number or detect from current branch.

**GitHub:**
```bash
# If number provided:
gh pr view {N} --json number,title,body,baseRefName,headRefName,headRepository,headRepositoryOwner,baseRepository,url,state,mergeable,mergeStateStatus,files,reviews,comments,reviewRequests,author,labels

# If no number — detect from current branch:
gh pr view --json number,title,body,baseRefName,headRefName,headRepository,headRepositoryOwner,baseRepository,url,state,mergeable,mergeStateStatus,files,reviews,comments,reviewRequests,author,labels

# Inline review comments (line-level code comments from reviewers)
gh api repos/{owner}/{repo}/pulls/{N}/comments \
  --jq '[.[] | {author: .user.login, path: .path, line: .line, body: .body, created_at: .created_at}]'

# Thread state (the REST comments above carry no resolved/outdated flag; Step 6b needs it)
gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ pullRequest(number:$n){
  reviewThreads(first:100){ nodes{ id isResolved isOutdated path line originalLine
    comments(first:20){ nodes{ author{login} body createdAt pullRequestReview{ state } } } } } } } }' \
  -f o={owner} -f r={repo} -F n={N}
```

Extract and display:
- PR number + title
- Base branch → head branch
- Current state (open / draft / closed)
- Merge state: `mergeable` + `mergeStateStatus` (GitHub) — interpret in Step 2.5
- List of changed files

**Fork detection (GitHub only) — determine immediately after fetching PR metadata:**

```bash
# Compare head repo owner/name against base repo owner/name
# Fields from --json: headRepositoryOwner.login, headRepository.name, baseRepository.nameWithOwner
IS_FORK="false"
if [ "{headRepositoryOwner.login}/{headRepository.name}" != "{baseRepository.nameWithOwner}" ]; then
  IS_FORK="true"
  echo "Fork PR detected: head is {headRepositoryOwner.login}/{headRepository.name}, base is {baseRepository.nameWithOwner}"
fi
```

This flag is used in Step 2 (diff fetch) and Step 8 (sync action). **A fork PR cannot be fetched via `git fetch origin {headRefName}` — the branch does not exist in `origin`.**

**Comment context — read and summarize before any analysis:**

| Source | Field | Contains |
|--------|-------|---------|
| `comments` / `notes` | PR-level discussion | General conversation, questions, decisions made in thread |
| `reviews` / `approvals` | Review submissions | Approve/request-changes verdicts with summary messages |
| `reviewRequests` | Pending reviewers | Who has been asked but not yet reviewed |
| Inline comments (API) | Line-level code feedback | Specific code concerns already raised by reviewers |

Use this context to:
- Avoid flagging issues already identified and acknowledged in comments
- Surface unresolved threads as open concerns in the verdict
- Note if prior reviewers already requested changes that are still open

---

## Step 2 — Get the diff

**Fork-aware fetch — choose the correct strategy based on IS_FORK:**

**Same-repo PR (IS_FORK=false):**
```bash
git fetch origin {headRefName} 2>/dev/null
PR_HEAD="origin/{headRefName}"
```

**Fork PR (IS_FORK=true — GitHub):**
```bash
# Head branch lives in the fork, NOT in origin. Use GitHub's virtual PR ref.
git fetch origin refs/pull/{N}/head:pr-{N} 2>/dev/null
PR_HEAD="pr-{N}"
```

Always fetch the base branch from the upstream remote (detected above):
```bash
git fetch "${UPSTREAM_REMOTE}" {baseRefName} 2>/dev/null
```

```bash
# Changed file list (to target the analysis)
git diff ${UPSTREAM_REMOTE}/{baseRefName}...${PR_HEAD} --name-only

# Full diff stat
git diff ${UPSTREAM_REMOTE}/{baseRefName}...${PR_HEAD} --stat
```

---

## Step 2.5 — Conflict / sync check

Detect merge conflicts and sync gaps before any analysis. A conflicted or out-of-sync PR is not mergeable regardless of code quality.

**GitHub:**
No extra call needed — `mergeable` and `mergeStateStatus` were fetched in Step 1.

Interpret the combination:

| `mergeable` | `mergeStateStatus` | Meaning | Action |
|------------|-------------------|---------|--------|
| `MERGEABLE` | `CLEAN` | No issues | Proceed |
| `MERGEABLE` | `BEHIND` | Branch behind base, no conflicts | REQUEST CHANGES: "Branch is behind `{base}` — rebase to sync before merge." |
| `CONFLICTING` | `DIRTY` | Branch has merge conflicts | REQUEST CHANGES: "Branch has merge conflicts with `{base}` — resolve before merge." |
| `UNKNOWN` | any | GitHub still computing | Note as "conflict status pending" in summary |
| `MERGEABLE` | `BLOCKED` | Merge rules blocking | Note in summary — informational |
| `MERGEABLE` | `UNSTABLE` | CI checks failing | Already caught by Step 6 |

If conflicts are detected, add a REQUEST CHANGES item: **"PR has merge conflicts with `{baseRefName}` — resolve before merge."**

---

## Step 3 — PR description compliance check

### 3a — Authorship detection

```bash
# Detect the authenticated user (the user's GitHub handle)
OWN_LOGIN=$(gh api user --jq '.login' 2>/dev/null)
PR_AUTHOR="{author.login}"   # from the JSON fetched in Step 1

if [ "$PR_AUTHOR" = "$OWN_LOGIN" ]; then
  IS_OWN_PR="true"
else
  IS_OWN_PR="false"
fi
echo "IS_OWN_PR=$IS_OWN_PR (own=$OWN_LOGIN, author=$PR_AUTHOR)"
```

Apply different scrutiny based on authorship:

- **Own PR (`IS_OWN_PR=true`):** full compliance check — every guideline violation is a REQUEST CHANGES candidate.
- **Contributor PR (`IS_OWN_PR=false`):** indulgent check — only flag as REQUEST CHANGES if the description is critically bad. Minor structural differences or section naming variations are expected from external contributors and should not block a merge.

---

### 3b — Own PR: full compliance check (`IS_OWN_PR=true`)

Evaluate the body against `Reference/PRGuidelines.md` (and any project-specific criteria from `REVIEW.md` loaded in Step 0). Check for each required section:

| Section | Required | Check |
|---------|----------|-------|
| `## Summary` | Always | Present, visible, non-empty? Says what the PR proposes and why, and names every change, so it reads alone? In the deciding reviewer's vocabulary? |
| Changes | Always | Present, as a folded `<details>` block or, on a short body, a `## Changes` heading? Organized by concern (not file list)? |
| Decisions | If architectural choices made | Present when diff shows structural changes? Folded or heading, as above |
| How to test | Always | Present and actionable? Folded or heading, as above |
| `## Related` | When applicable | Issues/PRs referenced if branch name contains a number? Uses correct keyword? |
| `## Documentation` | Only when docs changed on the branch | Present and lists the doc files changed when the diff touches docs? Its absence passes whenever the Step 5 documentation gate passes (no docs changed, no docs folder, or no docs needed); never request the section for a branch with no doc changes |

A long body with no folds, every detail laid out under the Summary, is a REQUEST CHANGES item (`Reference/PRGuidelines.md` § Principles, Summary visible, details folded). A body that predates the rule and still opens with `## Intent` is a Suggestion, not a blocker.

**Title check:** Does it follow `{type}({scope}): imperative verb + scope` convention?

Flag each violation as a REQUEST CHANGES item.

**Related keyword check (GitHub only):** After confirming `## Related` is present:

- If `Closes #N` is used and the diff contains no test files (`*.test.ts`, `*_test.rs`, paths under `tests/`) and no doc files (`.md` under `docs/`, `documentation/`, `specs/`), and the branch is not a `test/` or `docs/` branch:
  - Add to **Suggestions**: "Consider `Impl #N` instead of `Closes #N` — this PR appears to implement without tests or documentation. `Impl #N` keeps the issue open and moves it to 'Tests and Documentation' on the project board."
  - This is a Suggestion only, not a REQUEST CHANGES — the author may be intentionally closing.

- If `Impl #N` is present, confirm the format is parseable (`Impl` or `impl`, optional whitespace, `#`, digits). The GitHub Actions regex (`impl\s*#[0-9]+`) handles zero-or-more whitespace including no space, so no extra format check is needed.

---

### 3c — Contributor PR: indulgent check (`IS_OWN_PR=false`)

Only flag as REQUEST CHANGES if the description is critically bad. Structural differences, non-standard section names, and minor omissions are NOT blockers for contributor PRs.

**Critical failures (REQUEST CHANGES for contributor PRs):**
- Body is empty or contains only the auto-generated template placeholders without any filled content
- No indication whatsoever of *what* changed or *why* (reviewer is completely in the dark)
- Missing any testing information for a non-trivial change (no CI, no manual test steps, nothing)

**Acceptable for contributor PRs (do NOT flag as REQUEST CHANGES):**
- Custom section headings instead of the project template (`## What this changes` instead of `## Intent`, etc.)
- File lists instead of concern-organized descriptions
- Verbose or informal writing style
- Missing `## Decisions` section
- `Closes #N` inline rather than in a `## Related` section
- Title scope using an issue number instead of a component name

For acceptable deviations, add a **Suggestion** (not a REQUEST CHANGES) if there is a clearly better phrasing or structure — but keep it brief and non-blocking.

**Related keyword check (GitHub only — contributor PRs):**
Apply the same `Closes #N` → `Impl #N` suggestion logic from the own-PR check above, as a Suggestion only.

---

### 3d — Description-to-diff alignment check (all PRs)

Verify that the Summary and the Changes block (folded `<details>` or a `## Changes` heading, or the equivalent) in the PR body accurately represents the actual diff. This runs for every PR regardless of authorship, because keeping descriptions in sync with code is a systemic quality gate.

**Title alignment check:**

Read the PR title (fetched in Step 1) and compare it against the diff scope:

| Signal | Own PR severity | Contributor PR severity |
|--------|----------------|------------------------|
| Title describes a scope that does not match the primary changed area | REQUEST CHANGES | Suggestion |
| Title mentions a specific component/feature but the diff touches a clearly different one | REQUEST CHANGES | Suggestion |
| Title is generic ("fix bug", "update", "changes") when the diff has a nameable scope | REQUEST CHANGES | Suggestion |
| Title scope is accurate but imprecise (e.g. "auth" when `src/auth/session.ts` changed) | Suggestion | No flag |

For REQUEST CHANGES:
```
- [ ] Title mismatch: title says "{title}" but the primary changed area is `{module/area}` — update the title to reflect the actual scope.
```

For Suggestions:
```
- Title "{title}" could be more specific given the diff scope — consider "{suggested title}".
```

---

**Group the changed files from Step 2 by module/area:**

```bash
# Already available from Step 2's --name-only output.
# Group by top-level directory or logical area:
#   src/foo/bar.ts, src/foo/baz.ts  → "src/foo"
#   docs/guide.md                   → "docs"
#   tests/unit/thing.test.ts        → "tests"
# Use a simple dirname grouping:
git diff origin/{baseRefName}...${PR_HEAD} --name-only \
  | sed 's|/[^/]*$||' | sort -u
```

**Extract the description's Changes block** (the folded `<details><summary><b>Changes</b></summary>` block, a `## Changes` heading, or the closest equivalent such as `## What changed`) together with the `## Summary` from the PR body fetched in Step 1.

**Compare areas covered:**

| Signal | Own PR severity | Contributor PR severity |
|--------|----------------|------------------------|
| A changed module/area is **not mentioned at all** in the description | REQUEST CHANGES | Suggestion |
| Description mentions an area **not present in the diff** (stale content) | REQUEST CHANGES | Suggestion |
| Description is **generic/vague** ("various fixes", "minor updates") when diff shows specific, nameable changes | REQUEST CHANGES | Suggestion |
| Description lists individual files instead of concerns but coverage is complete | Suggestion (reorganize by concern) | No flag |
| Description wording is imprecise but all areas are covered | Suggestion | No flag |

**Exemptions — do NOT flag:**
- Config-only changes (`*.json`, `*.toml`, `*.yaml`, lockfiles) — these rarely need explicit description coverage
- Auto-generated files (e.g. `*.lock`, `schema.generated.ts`, `dist/`) — skip in grouping
- A module appears in the diff only because of an import path update caused by a rename described elsewhere

**Output format when issues are found:**

For REQUEST CHANGES:
```
- [ ] Description gap: `{module/area}` changed in diff but not covered in the Changes block — update the description to reflect what changed and why.
```

For stale content:
```
- [ ] Stale description: the Changes block mentions `{topic}` but no matching files appear in the diff — remove or update this section.
```

For Suggestions:
```
- The Changes block does not cover `{module/area}` — consider adding a line describing what changed there.
```

**Checkbox state check.** Every checkbox in the body (a backport checklist, a "Who is harmed" list, a test plan) must match the facts at the head under review.
A box whose condition now holds is ticked, and a box whose condition no longer holds, or never held, is unticked.
This applies to every edit of a description as well: whoever updates a PR or MR body re-reads each box against the current facts before saving it, never only the line being changed.
A box that cannot be decided from the evidence stays unticked, and its line says what it waits on (for example "merges after !11503").
Bad: updating !11493's chain line on 2026-11-23 while leaving every other box of its checklist as it was, without re-reading any of them.
Correct: re-read each box against the forge (labels, reviewers, merge order, CI) and tick or untick it in the same edit.
On our own PR, a box out of step with the facts is a REQUEST CHANGES item; on a contributor PR it is a Suggestion.
```
- [ ] Checkbox out of step: "{box text}" is {ticked|unticked} but {fact}: {tick|untick} it.
```

---

## Step 4 — Code analysis on changed files

Analyze the changed files only, and the callers they affect: quality, security and architecture, skipping performance unless the files suggest a bottleneck. This is a review pass, not a full audit.

Collect findings. Each carries its evidence (the file and line, or the command output that shows it); a finding without one is not raised. Only CRITICAL and HIGH severity items are REQUEST CHANGES candidates. MEDIUM and below are informational.

---

## Step 4b — Architecture gate

Every changed file either follows the project's documented architecture or improves it, on the back end and on the front end alike. the user, 2026-11-12, on a messaging PR: « It's important to ensure, in our /pr-review that the architecture is well respected, whenever it's for the back than for the front. Always respecting or improving the architecture. »

The architecture is what the project writes down, never what the reviewer would prefer: its `CLAUDE.md`, its architecture and contributing docs, its own skills (for instance a layered front-end architecture skill, or one for an integration layer), and the patterns the codebase already holds for the same kind of code (a shared error module, a service template, a store helper). Read them before judging, and cite the rule or the existing pattern in every finding.

- **A change that bypasses an established pattern** where one exists for the same job (errors built by hand beside a shared error enum, a component calling a zome without its service, a store doing what a composable does) is a finding, ranked MEDIUM by default and HIGH when the bypass spreads across a stack or reaches a public boundary.
- **A change that improves the architecture** (extracts a shared module, moves a rule to the layer that owns it) is named in the verdict as such, and the docs that describe the old shape are part of the same PR (Step 5).
- **A deliberate departure** is acceptable when the PR says why and updates the architecture doc; an undocumented one is not.

Found on a messaging PR: the messaging zomes built 11 errors by hand with `wasm_error!(WasmErrorInner::Guest(...))` while `utils/src/errors.rs` holds a shared `CommonError` and an enum per domain, and the three earlier review rounds had not raised it. Older code on dev bypasses the same module too, which is why the rule names what the project writes down rather than what the code happens to do.

---

## Step 4c — UI evidence: a screenshot for what is wrong on screen

When a review finds something wrong in the UI (a broken layout, a state shown to the wrong member, a control that lands on the wrong screen, a contrast failure), take a screenshot of it and put it in the review. the user, 2026-11-15: « quand tu fais des reviews et que tu vois des choses dans l'UI qui ne vont pas, tu peux prendre des screenshots pour la revue. »

A finding about a screen that the author can only read as prose costs the author the reproduction; a picture of the wrong screen is the reproduction. On 2026-11-15 four reviews of UI pull requests on one project went out with findings marked "read in the code, not seen in a browser" (a Back button returning to the edit form, non-accepted members in a directory list), and each one handed the author a manual check the reviewer could have shown.

- **Where the screen comes from.** The project's own rules decide whether a reviewer may start the app, and they still bind: where a repo forbids it (the app in use for the maintainer's manual tests, for instance), the capture comes from an instance that is already running with the maintainer's agreement, from the project's replica or preview site, or from the screenshots and traces the end-to-end run uploaded as artifacts. Say in the comment which of these the picture came from and at which commit.
- **The instrument** is a real browser, as for any claim about how something looks. Capture the element or the viewport that shows the defect, not the whole desktop, and check the picture holds no private content (another tab, a real member's contact details) before it leaves the machine.
- **Filing.** The file goes beside the PR's board, `.local/forge/pr{N}/` (Niceboard `Format.md`, PR boards), named for what it shows and when (`pr{N}-<what>-<YYYY-MM-DD>-<HHMM>.png`), and the finding on the board links it.
- **Capture and hosting rules** are `Reference/PRGuidelines.md` § Screenshots (`--pixel`, crop to the defect, look before posting, where a posted image is hosted).
- **What it does not replace.** A screenshot shows one state once. The finding still cites the `file:line` that produces it, and says what was done to reach the screen.

A UI finding that could not be captured says so and why, in the comment, as it would for an experiment it did not run.

---

## Step 5 — Documentation gate

```bash
# Check if a docs folder exists
ls -d {project-root}/{docs,documentation,specs,requirements}/ 2>/dev/null | head -1
```

- **No docs folder:** note it, no gate needed
- **Docs folder exists:**
  - Do the changed files include non-config code? (`.rs`, `.ts`, `.svelte`, `.php`, etc.)
  - Do the changed files include any doc files? (`.md`, `.rst`, `.txt` under docs folder)
  - If code changed but no docs changed → flag as REQUEST CHANGES unless the change clearly needs no documentation (e.g. bug fix with no API or behavioral change)

---

## Step 5b — Tests gate

```bash
# Detect test infrastructure in the project
ls -d {project-root}/{tests,test,spec,__tests__,src/__tests__}/ 2>/dev/null | head -1
# Also check for test runner config files
ls {project-root}/{jest.config.*,vitest.config.*,pytest.ini,setup.cfg,cargo.toml,Makefile} 2>/dev/null | head -1
```

Classify each changed file from the diff into:
- **Production code** — `.rs`, `.ts`, `.svelte`, `.php`, `.js`, `.py`, `.go`, `.kt`, etc. (not config, not docs)
- **Test files** — files under `tests/`, `test/`, `spec/`, `__tests__/`, or matching `*.test.*`, `*.spec.*`, `*_test.*`, `test_*.py`
- **Config/tooling** — `*.json`, `*.toml`, `*.yaml`, `.env*`, `Makefile`, etc.
- **Docs** — `.md`, `.rst`, `.txt` under docs-like paths

Gate logic:

| Test infra exists | Production code changed | Test files changed | Verdict |
|---|---|---|---|
| No | Any | Any | Note "no test suite detected" — informational only |
| Yes | No | No | No gate needed (config/docs-only change) |
| Yes | Yes | Yes | ✅ Tests gate passed |
| Yes | Yes | No | ⚠️ REQUEST CHANGES unless the change is clearly non-testable |

**"Clearly non-testable" exemptions** — do NOT flag as REQUEST CHANGES if:
- All production code changes are pure type/interface definitions with no runtime logic
- The change only wires up dependency injection or configuration (no new logic paths)
- The diff description explicitly states tests are covered by an existing test that is unchanged (verify by grep)
- The PR description's How to test block explains why tests are omitted

When flagging, identify the specific changed files without test coverage and note the closest existing test file if one exists.

---

## Step 5c — Test exhaustivity gate

Step 5b asks whether tests were *added*. This asks whether the tests that exist can *see the change*. A suite that runs the feature at the wrong layer closes a test criterion and nothing else, and it does so while reporting green, which is worse than reporting nothing.

Run this whenever the diff changes behaviour a user can reach. Skip it for pure refactors with no behavioural surface, config, and docs.

### The question, stated so it can be answered

For each behaviour this PR adds or changes, name the layer at which a regression would first become visible, then check that a test exists at that layer. Where they differ, the gap is the finding.

| Behaviour changed | Regression first visible at | Test exists there? |
|---|---|---|
| Pure function, predicate, parser | unit | |
| Storage rule, validation, permission | integration against the real store | |
| Cross-process wiring: which service/cell/tenant/connection a call is routed to | end to end, spanning both sides | |
| Anything a user sees: rendering, form state, enable/disable, copy | end to end in a real browser | |

**The routing row is the one that gets missed, and it is the expensive one.** A backend suite that sets up its fixture and its assertion in the same process cannot observe which process the production code would have talked to. Whenever a diff adds or changes a target selector (a cell id, a tenant id, a connection handle, a base URL, a role name), assume no existing test covers it until you have found one that spans two of them.

### Mechanical checks

```bash
# Does the changed feature appear in the e2e suite at all? Search for the
# feature's own nouns, not the framework's. Beware homonyms: a lifecycle stage
# named "Specification" is not a ResourceSpecification entry.
grep -rn "<feature noun>" <e2e dir>/ | head

# Which behaviours does the e2e suite actually name?
grep -rn "^\s*\(test\|it\)(" <e2e dir>/ | sed 's/async.*//'
```

Read the resulting test list against the PR's own Changes block. A section of the description with no matching test name is the gap, stated in the author's own words.

### Severity

| Signal | Own PR | Contributor PR |
|---|---|---|
| A user-facing behaviour added by this PR has no test at the layer where it breaks | REQUEST CHANGES | Suggestion |
| Cross-process routing changed and no test spans two processes | REQUEST CHANGES | Suggestion |
| A bug fixed in this PR by hand, verified by hand, with no test guarding it | REQUEST CHANGES | Suggestion |
| Coverage exists but only on the happy path; no negative case | Suggestion | No flag |

Output:

```
- [ ] Test exhaustivity: `{behaviour}` is added/changed here but no test exercises it at `{layer}`, which is where a regression first becomes visible. {N} tests pass; none of them touch it.
```

### The vacuity rule, for tests you write or request

A new test earns its place only if it fails when the behaviour it guards is removed. Demonstrate it: revert the behaviour, watch the specific test go red, read the failure message and confirm it is red for the intended reason, restore, watch it go green. Report both directions.

Two traps, both observed in practice:

- **Red for the wrong reason.** In a serial suite where later tests depend on earlier setup, filtering to one test (`-g`) skips the setup and the test fails before reaching its assertion. That is a proof that never ran. Revert-and-run the whole file.
- **Green over a defect the compiler permits.** A test that asserts the data a service returns says nothing about how a component renders it. Where a type system makes the wrong thing legal, only a rendered assertion catches it.

---

## Step 6 — CI/CD status

**Wait for the full pipeline before approving.** Never post an APPROVE or treat a PR as merge-ready on the strength of early-passing shards alone; if e2e or any other job is still gated behind earlier ones, wait for it to finish before closing the review.

**GitHub:**
```bash
gh pr checks {N} 2>/dev/null || gh pr view {N} --json statusCheckRollup
```

Interpret results:

| State | Meaning | Verdict impact |
|-------|---------|----------------|
| All passing / success | CI green | No impact |
| Pending / running | Checks still running | Note in Summary; do not block on this. When it is the only thing between the review and APPROVE, wait for it (in the background) and then decide: never submit a COMMENT as a placeholder (Step 7, a review ends on a status) |
| Failing, and also failing on the base branch's latest run, named as pre-existing in a PR comment | Base already red | Note, not a blocker (`Reference/PRGuidelines.md` § PR Lifecycle); list the names |
| Any other failing | CI red | REQUEST CHANGES: list the failing check/pipeline names |
| No checks configured | CI not set up | Note in Summary — informational only |

List each failing check/pipeline by name and link if available.

---

## Step 6b: Resolve the threads the PR has answered

A review leaves the thread list honest: every unresolved conversation on the PR is one that still asks something. The next reader of a PR then sees what is still open, not a pile of answered questions.

**Every review runs this step, systematically, on our own threads.** the user, 2026-11-12, on a messaging PR: « When you /pr-review you should always systematicly mark our threads as resolved when it is the case ». When the reading was delegated to reviewers that were told to stay read-only, their classification of each thread (resolvable now, resolvable once the stack lands, not addressed) is the input, and the session that owns the review re-reads each "resolvable now" thread at the head and resolves it before the verdict goes out. Missed on 2026-11-12: five read-only reviews of the conversations stack classified the #301 threads and none was resolved until the user asked.

**Resolve a thread when it is genuinely answered, and only then.** That means one of:

- the code at the current head does what the thread asked, verified by reading that code this session (or by the check the thread named, re-run);
- the thread was a question, and the answer in it was accepted by whoever asked it;
- the thread is superseded: the code it was about is gone, and what replaced it does not carry the same problem.

**Outdated is a hint, never a verdict.** GitHub marks a thread outdated when its line moved, whether or not the concern went with it. A rebase can outdate every thread on a PR and fix none of them. Read each one against the head before deciding.

**Never resolve:**

- a thread still being argued, or whose last word is a question nobody answered;
- a thread whose fix you cannot verify from here (a desktop build, a manual check): name it in the verdict as unverified instead;
- a thread in your own pending review (it is not published yet), or one opened tonight in this same review.

Resolving is reversible, so it needs no confirmation, but everyone sees it and it is done under the user's account: on a repository outside our own, list the candidates in the verdict and let the reviewer resolve them.

```bash
gh api graphql -f query='mutation($t:ID!){ resolveReviewThread(input:{threadId:$t}){ thread{ id isResolved } } }' -f t=THREAD_ID
```

Check `.thread.isResolved == true` on each answer rather than the exit code (a `null` thread with exit 0 is a failure, as `PendingReview.md` records for comments). List every thread resolved, with one line on what answered it, in the verdict's Comments line, so the author can reopen one they disagree with.

**At submission, every earlier thread of the reviewer gets an outcome on the forge, and none is left open and silent.**
Each one the review found answered at the head is resolved, and only those.
A thread answered by argument rather than by code is resolved only when the review says the argument holds.
Every other earlier thread of the reviewer gets one short reply saying why it stays open: what remains, its `file:line` at the head, and where it is tracked (this review's line comment, an issue, a later PR).
The reply opens with the repository's disclosure line when the repository is in the disclosure scope (`Reference/PRGuidelines.md` § AI disclosure), stays under about 60 words, and never decides something that is the maintainer's to decide.
Then read the state back with the Step 1 `reviewThreads` query and check that every earlier thread is either `isResolved: true` or carries the new reply.
Missed on 2026-11-15, twice: eight threads of 3 November, all answered by the author and verified at the head, stayed unresolved; and after three stacked PRs were approved, 28 earlier threads were resolved and 9 were left open with no word until the user asked (15:07: « Quand tu analyse pour résoudre les threads des anciennes reviews, celles que tu ne ferme pas, commente les. »).

```bash
gh api graphql -f query='mutation($t:ID!,$b:String!){ addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$t, body:$b}){ comment{ id } } }' \
  -f t=THREAD_ID -f b="$(cat reply.md)"
```

Check `.comment.id` on each answer rather than the exit code.

---

## Step 7 — Verdict

Produce a structured review. Rendered to the session by default; if it is posted to the forge instead, and the repo is inside the disclosure's scope, it opens with the AI disclosure blockquote (`Reference/PRGuidelines.md` § AI disclosure) above the heading.

```markdown
## PR Review: #{number} — {title}

**Verdict: APPROVE / REQUEST CHANGES / DISCUSS**

### Summary
- Changed files: N
- PR description: ✅ compliant / ⚠️ issues found
- Code findings: N critical, N high, N medium
- Merge state: ✅ clean / ⚠️ behind base (needs rebase) / ❌ conflicts / ⏳ pending
- CI/CD: ✅ all passing / ⏳ pending / ❌ N failing / N/A
- Documentation gate: ✅ passed / ⚠️ failed / N/A
- Tests gate: ✅ passed / ⚠️ failed / N/A (no test suite)
- Test exhaustivity: ✅ covered at the breaking layer / ⚠️ gap: {behaviour} untested at {layer} / N/A
- Comments: N discussion threads (N unresolved inline, N open review requests); resolved this review: N ({thread}: {what answered it}, one per line); left open with a reply: N ({thread}: what remains, where tracked)

### Request Changes (must fix before merge)
- [ ] {item} — {location or section}

### Suggestions (optional improvements)
- {item}

### Notes
{Any architectural observations or open questions worth discussing}
```

**Verdict rules:**
- `APPROVE`: no REQUEST CHANGES items, CI passing (or no CI configured), or every failure is a named pre-existing base failure
- `REQUEST CHANGES`: one or more REQUEST CHANGES items present, OR a CI failure that is not a named pre-existing base failure
- `DISCUSS`: no blockers but significant architectural questions or open concerns warrant conversation before merge

**A review ends on a status.** Posted to a forge, `APPROVE` is submitted as Approve and `REQUEST CHANGES` as Request Changes; a COMMENT is only for a review that truly has no verdict (`DISCUSS`).
When the only thing missing for APPROVE is a run still in progress, wait for that run (in the background, so the session keeps working) and then decide; a COMMENT submitted as a placeholder leaves the PR with no status, and nobody comes back to change it.
Missed on 2026-11-15: three reviews went out as COMMENT because a test run had not finished, although nothing else stood between them and an approval, so the PRs showed no status.
A review body posted to the forge follows the length cap in `PendingReview.md` Step 4.

### Where the verdict goes

**On an open PR of our own, the verdict also sets the PR state** (`Reference/PRGuidelines.md` § PR Lifecycle). `REQUEST CHANGES` on a ready PR: `gh pr ready --undo {N}` at once, then one comment listing each blocker with its location. `APPROVE` on a draft whose lifecycle conditions all hold: `gh pr ready {N}`. `DISCUSS` leaves the state as it is and goes to the user.

**An `APPROVE` merges nothing by itself:** the merge waits for the user's word naming the PR or the repository, once the PR is ready, CI is green, it has no conflict and no Request Changes is open. Review rounds are not capped: review, fix and review again as many times as the PR needs.
In Pre-open mode nothing merges, since no PR exists and READY TO OPEN is not APPROVE.
A review handed off to `PendingReview.md` merges nothing either: there the user submits the review and merges.

Rendered to the session is the default and is right for most reviews: a read, a judgement, done.

Hand off to `PendingReview.md` instead when any of these holds, because the verdict then needs to be built rather than written.

- The review goes ONTO the pull request as line comments rather than into the terminal.
- It will take more than one sitting, so claims must survive being re-read and corrected.
- It is a work panel on our own PR, where the comments are a todo list anchored to the lines they concern.

**A review board is an option, never a requirement.** When the user asks for one, or the PR is large enough that a board would help them, offer to build a review board through `PRBoard.md`: the PR's claims against its diff, risks and code paths, and the comments worth posting as decision cards they answer themselves. It always comes with an up-to-date author board of the same PR, built or refreshed in the same run. No verdict above depends on it.

`PendingReview.md` carries the GraphQL contracts and the measured gotchas, including the one that decides how the run ends: GitHub refuses to set a body on a pending review whose body is empty, so the conclusion is written to a file and the user pastes it. Knowing that at Step 7 is too late to be free.

---

## Step 8 — Sync action (if branch is behind)

**Skip this step entirely if `IS_FORK=true`.** You cannot push to a fork contributor's branch. Report "Branch is behind base — contributor must rebase" as a REQUEST CHANGES item and stop.

**Only run this step if** `IS_FORK=false` AND `mergeStateStatus` is `BEHIND` (branch diverged from base with no conflicts).

Offer to rebase the branch onto the upstream base. **If the PR is ready, put it back to draft first** (`gh pr ready --undo {N}`, `Reference/PRGuidelines.md` § PR Lifecycle): the push below changes what merges, and the review runs again before it goes back to ready.

```bash
git fetch "${UPSTREAM_REMOTE}" {baseRefName}
git fetch origin {headRefName}
# Work from the branch's worktree or check it out:
git rebase ${UPSTREAM_REMOTE}/{baseRefName}
# Resolve any conflicts that surface, then:
git push --force-with-lease origin {headRefName}
```

- If the rebase completes cleanly: report success and note the branch is now in sync.
- If conflicts arise during the rebase: surface them as a distinct REQUEST CHANGES item and stop — do not push a partially-resolved state.
- If `mergeStateStatus` is `CONFLICTING`/`DIRTY` (actual content conflicts): do NOT attempt an automated rebase. Report the conflicts and stop — manual resolution required.
