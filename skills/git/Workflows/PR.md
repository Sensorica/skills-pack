# PR Workflow

Creates and manages pull requests following `Reference/PRGuidelines.md`.

**`Reference/PRGuidelines.md` is the default guide** (a guide the project itself ships replaces it). Read it once, then apply it directly.

---

## Platform

This pack is GitHub only: `origin` must point at github.com and `gh` must be authenticated. If it is not, stop and say so.

---

## Step 0 — Load project-specific PR guidelines

Before building any PR body, check for a project-level guide. **Worktree-aware:** inside a git worktree the guide lives in the MAIN checkout's root — resolve it via `--git-common-dir`:

```bash
MAIN_ROOT=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null | sed 's|/\.git$||')
[ -z "$MAIN_ROOT" ] && MAIN_ROOT=$(pwd)

FOUND_GUIDE=
for f in CONTRIBUTING.md .github/CONTRIBUTING.md docs/CONTRIBUTING.md; do
  if [ -f "$f" ]; then echo "Found: $f"; cat "$f"; FOUND_GUIDE=1; break; fi
  if [ -f "$MAIN_ROOT/$f" ]; then echo "Found: $MAIN_ROOT/$f"; cat "$MAIN_ROOT/$f"; FOUND_GUIDE=1; break; fi
done
```

- **If found:** its title convention, body structure, and style rules **replace** the default `Reference/PRGuidelines.md` (not additive). Steps 2 and 3 below still run for platform template detection, but section structure and tone come from the project file.
- **If not found:** proceed with the default `Reference/PRGuidelines.md`.

---

## Step 1 — Determine context

**Own repo or fork** (a repository you maintain):
- Team repos → draft PR where supported, then auto-ready if checks pass
- Solo / squash repos → skip PR, use `git merge --squash`

**External contribution** (any repository you do not maintain):
- Same flow but no draft-to-ready automation; leave as-is after creation

---

## Step 2 — Template detection

```bash
# GitHub
ls {project-root}/.github/pull_request_template.md 2>/dev/null

```

- **Found:** use its section headings as structural skeleton
- **Not found:** use the Default PR Template from `Reference/PRGuidelines.md`

---

## Step 2b — Infer label from branch (GitHub, own repos only)

Before building the body, derive the label from the current branch name type prefix:

```bash
CURRENT_BRANCH=$(git branch --show-current)
PR_LABEL=""
case "$CURRENT_BRANCH" in
  fix/*)      PR_LABEL="bug" ;;
  feat/*)     PR_LABEL="enhancement" ;;
  docs/*)     PR_LABEL="documentation" ;;
  chore/*)    PR_LABEL="chore" ;;
  refactor/*) PR_LABEL="refactor" ;;
  test/*)     PR_LABEL="test" ;;
esac
# PR_LABEL stays empty if branch has no recognised prefix — no label applied
```

---

## Step 3 — Build PR body

Follow `Reference/PRGuidelines.md` principles (or the project-specific guide from Step 0, which takes precedence for body *structure* only, never for the AI disclosure):

| Section | Source | Include when |
|---------|--------|--------------|
| **AI disclosure** | `Reference/PRGuidelines.md` § AI disclosure | When an AI assistant drafted the body, on a repository the disclosure covers. First line, above `## Summary`, then a blank line |
| **Summary** (visible) | the task or issue context + every change in one line each, in the deciding reviewer's vocabulary (`Reference/PRGuidelines.md` § Principles) | Always |
| **Changes** (folded) | the commits, grouped (by concern, not file) | Always |
| **Decisions** (folded) | The design choices made while building it | Only if architectural choices were made |
| **How to test** (folded) | The test steps, or the CI job that covers the change | Always |
| **Related** | Issue number from branch name + keyword choice (see below) | When present |
| **Documentation** | Doc files changed on the branch (checked by the Step 3c documentation gate) | Only when docs were updated; list what changed |
| **Pre-open review** | `PRReview.md` Pre-open mode verdict (Step 3c) | Own repos, always, last section |

Folded means a `<details><summary><b>…</b></summary>` block under the Summary; a body short enough to read whole folds nothing.

**Title format:** `{type}({scope}): imperative verb + specific scope`
- Own repo: conventional commit prefix (`feat`, `fix`, `chore`, `refactor`, `docs`, `test`)
- External: plain imperative, no type prefix (see Reference/PRGuidelines.md)

### Step 3a — Choose Related keyword (GitHub only)

When populating `## Related` with issue numbers from the branch name, ask (or infer from context):

> "Does this PR fully resolve the issue (including tests and documentation), or does the issue still need Tests & Documentation work after this merge?"

- **Fully resolved** → `Closes #N` (GitHub auto-closes on merge)
- **Code done, tests/docs pending** → `Impl #N` (issue stays open; the `impl-issue-status` GitHub Action moves it to "Tests and Documentation" on merge)
- **Referenced only** → `Related #N`

Infer when unambiguous: a `test/` or `docs/` branch clearly closes; a `feat/` or `fix/` branch with no test/doc files in the diff likely needs `Impl`. When ambiguous, ask the user.

---

## Step 3b — CI Pre-flight Check

Before pushing, check whether CI configuration files changed in the commits being pushed. If they did, run a local validation to catch structural failures before the remote runner sees them.

```bash
# Detect CI files changed since the upstream tracking branch (or last 1 commit if no upstream)
UPSTREAM=$(git rev-parse --abbrev-ref --symbolic-full-name @{u} 2>/dev/null)
if [ -n "$UPSTREAM" ]; then
  CI_CHANGED=$(git diff --name-only "$UPSTREAM"..HEAD)
else
  CI_CHANGED=$(git diff --name-only HEAD~1..HEAD 2>/dev/null)
fi

# GitHub Actions pre-flight
if echo "$CI_CHANGED" | grep -qE '^\.github/workflows/.*\.ya?ml$'; then
  echo "CI pre-flight: GitHub Actions workflow changed — validating..."
  if command -v wrkflw &>/dev/null; then
    wrkflw validate .github/workflows/ && echo "Workflows valid" || { echo "Workflow validation failed. Fix before pushing or bypass with git push --no-verify."; }
  else
    echo "wrkflw not installed. Install: cargo install wrkflw"
  fi
fi

# No CI files changed — skip silently
```

If validation fails, fix the issue before proceeding. Bypass with `git push --no-verify` only for emergencies.

---

## Step 3c: Pre-open review gate (own repos, mandatory)

Write the title to `$PR_TITLE` and the body built in Step 3 to `$PR_BODY_FILE` (a file that lives until Step 4 creates the PR), then run `PRReview.md` in **Pre-open mode** on this branch with both. Fix every Request Changes item on the branch and re-run until the verdict is `READY TO OPEN`, then append its `## Pre-open review` section to `$PR_BODY_FILE`. It subsumes the documentation gate, so no separate doc check runs here. Only then create the PR, from that same file (Step 4).

- **Stacked creates pass their parent as the base.** When `$PR_BASE` is set (a stacked create, or a caller that named the base), run the review with `BASE_BRANCH="$PR_BASE"`. A branch with no PR yet has no `baseRefName` for `Stack.ts parent` to read, so without it the review diffs against the integration base and reports the parent slice's commits as this branch's findings.
- **Fixes are new commits** on the branch.
- **Re-push if the branch was already pushed**, so the PR opens on the head that was reviewed.
- **Contributor PRs to other people's repos** follow that project's own review procedure instead.

---

## Step 4 — Create PR

Detect the repo default branch first:

```bash
# Base resolution, in order: an explicit --base the caller gave, then the branch's
# place in the PR graph, then the repo default. A stacked PR MUST target its parent
# slice; opening it against the default branch shows every commit from every slice
# beneath it and makes the PR unreviewable. git/Workflows/Stack.md owns the chain.
STACK=../Tools/Stack.ts
BRANCH=$(git branch --show-current)

if [ -n "$PR_BASE" ]; then
  # Caller named the base explicitly (stacked create, or an unusual target).
  DEFAULT_BRANCH="$PR_BASE"
else
  # The integration base is the PR graph's ROOT, not the most-targeted branch and
  # not necessarily origin/HEAD. Falls back cleanly when gh is unavailable.
  DEFAULT_BRANCH=$(bun "$STACK" base 2>/dev/null) \
    || DEFAULT_BRANCH=$(gh repo view --json defaultBranchRef --jq '.defaultBranchRef.name' 2>/dev/null) \
    || DEFAULT_BRANCH=$(git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@') \
    || DEFAULT_BRANCH="main"

  # If this branch was cut from an existing slice rather than from the base, it is
  # part of a stack whether or not anyone said so. Ask before silently flattening.
  PARENT=$(bun "$STACK" parent --branch "$BRANCH" 2>/dev/null)
  if [ -n "$PARENT" ] && [ "$PARENT" != "$DEFAULT_BRANCH" ]; then
    echo "⚠ $BRANCH looks stacked on $PARENT, not $DEFAULT_BRANCH."
    echo "  Confirm the base with the user before creating: a wrong base makes the PR unreviewable."
  fi
fi
```

```bash
# The body file is the one Step 3c reviewed and extended with its
# `## Pre-open review` section. Never rebuild the body here: that drops the section.
# (External repos skip Step 3c; write their body to $PR_BODY_FILE the same way.)

# GitHub — team / own repos (draft first)
# Add --label only when PR_LABEL is non-empty (inferred in Step 2b)
LABEL_FLAG=""
[ -n "$PR_LABEL" ] && LABEL_FLAG="--label $PR_LABEL"

PR_URL=$(gh pr create --draft \
  --title "$PR_TITLE" \
  --body-file "$PR_BODY_FILE" \
  --base "$DEFAULT_BRANCH" \
  $LABEL_FLAG)
echo "$PR_URL"

```

For external repos, omit `--draft`.

---

## Step 5 — Post-create

Draft and ready follow `Reference/PRGuidelines.md` § PR Lifecycle, which owns the ready conditions; any blocker found later puts the PR back to draft at once.

```bash
# GitHub — mark ready if CI passes
gh pr ready {PR_URL}

```

- **Team repos:** run CI / checks. If all pass and work is merge-ready: mark ready. Otherwise leave as draft.
- **Merge:** on the user's own repositories (GitHub owner `the user`), once the PR is ready and its gates pass, merge it (on `owner/repo` through the merge tool `Reference/PRGuidelines.md` § Merge authorisation names) unless it carries `demo:hold`. On any other repository, merge only on the user's word naming the PR or the repository, otherwise stop at ready and say the merge waits on the user (`Reference/PRGuidelines.md` § Merge authorisation).
- **External repos:** leave as-is. Add a comment if follow-up is needed.
- **Offer an author board (optional, never required).** When the PR has 3 or more commits, a meeting is ahead, the project is one that uses boards, or a reviewer is open to one, offer one line: "Build an author board for this PR?" On yes, run `PRBoard.md` in author mode. On no, move on and do not re-offer.

### Post-create: Project Board (GitHub only — own repos only)

After the PR is created, sync board state if the branch links to an issue:

```
1. Extract issue number from branch name
   ISSUE_NUM=$(git branch --show-current | grep -oP '^[^/]+/\K[0-9]+(?=-)')
   If no ISSUE_NUM found: skip this step silently

2. Detect owner from remote
   OWNER=$(git remote get-url origin | sed 's|.*github.com[:/]||' | cut -d'/' -f1)

3. MCP: list_projects(owner=OWNER) → find project
   If no project: skip silently

4. MCP: get_project_items → find item matching ISSUE_NUM
   If not found: skip silently (issue may not be on the board)

5. MCP: update_project_item_field(item_id, field="Status", value="Review")

6. Output:
   ✅ Board: #{ISSUE_NUM} → Review
```

Skip this entire step for external repos.

---

## Updating an existing PR body

**GitHub** — use `gh api` (not `gh pr edit`, which can fail silently on GraphQL deprecation warnings):

```bash
gh api repos/{owner}/{repo}/pulls/{number} \
  --method PATCH \
  --field body="$(cat /tmp/pr-body-updated-$$.md)"
```

