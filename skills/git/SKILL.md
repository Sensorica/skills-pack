---
name: git
category: meta
description: "Git operations with intelligent commit messages and workflow optimization for GitHub repos. Platform auto-detected from remote URL. Owns stacked pull requests: GitHub's native stacked PRs via gh stack first, splitting a fat branch into a reviewable chain, restacking it, and landing it. USE WHEN git, commit, push, pull, sync, sync the git, push rejected, diverged branch, behind origin, branch, merge, smart commit, conflict resolution, git status, pr, pull request, create pr, open pr, draft pr, pre-open review, review before opening, issue, file issue, create issue, open issue, bug report, feature request, stacked PR, stacked PRs, stack, PR chain, chain of PRs, gh stack, native stacked PR, submit the stack, sync the stack, merge the stack, split this PR, split the branch, restack, rebase the stack, land the bottom PR, what is this PR based on, parent PR, integration base."

argument-hint: "[Commit | Branch | Status | PR | Issue | PRReview | PendingReview | PRBoard | BatchBoard | IssueReview | Squash | Stack]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.


## Workflow notification

Output: `Running the **WorkflowName** workflow in the **Git** skill to ACTION...`

# Git Skill

Intelligent Git operations that automate routine version control tasks while enforcing best practices. Works with **GitHub** (`gh` CLI) repositories. Generates conventional commit messages from staged file analysis, manages branching strategies, resolves conflicts with guided assistance, and provides actionable repository status insights.

## Workflow Routing

Route to the appropriate workflow based on the request.

| Trigger | Workflow | Description |
|---------|----------|-------------|
| commit, smart commit, commit message, staged changes | `Workflows/Commit.md` | Generate conventional commit messages and commit staged files |
| strategic commits, many commits, split commits, group commits | `Workflows/Commit.md` (`--strategic-commits`) | Analyze all changes, group by domain/purpose, make multiple focused commits |
| squash, squash commits, squash branch, reduce commits, clean up history | `Workflows/Squash.md` | Squash all branch commits into one; `--strategic` re-groups by file domain |
| branch, merge, conflict, create branch, switch branch | `Workflows/Branch.md` | Branch management, naming conventions, and conflict resolution |
| status, git status, repo state, what changed | `Workflows/Status.md` | Repository state analysis with actionable recommendations |
| sync, sync the git, pull, behind remote, diverged, ahead and behind, push rejected, non-fast-forward, catch up with origin | `Workflows/Sync.md` | Bring a branch level with its remote without losing local commits or uncommitted edits: measure, back up, move, prove |
| pr, pull request, create pr, open pr, draft pr | `Workflows/PR.md` | Create or update pull requests following Reference/PRGuidelines.md |
| issue, create issue, file issue, open issue, bug report, feature request | `Workflows/Issue.md` | Create issues on own or external repos following Reference/PRGuidelines.md |
| review pr, pr review, review pull request, check pr, review {N}, pre-open review, review before opening, ready to open | `Workflows/PRReview.md` | Review a PR for code quality, guidelines compliance, and merge readiness; Pre-open mode reviews a branch and its drafted body before the PR exists |
| pending review, draft review, review comments, comment on the diff, build the review, work panel, review together, review in depth | `Workflows/PendingReview.md` | Build a review on the forge as an unsubmitted workspace: line comments that accumulate, get edited and refuted before the user submits |
| pr board, review board, author board, board for this PR | `Workflows/PRBoard.md` | Optional: turn a PR into a board compiled by the Niceboard skill. Author mode for your own PR's reviewers (public register), review mode for you on someone else's PR, paired with an author board |
| batch board, release batch, batch review, lanes of a milestone, what is ready in this release | `Workflows/BatchBoard.md` | The batch review flow's first stage: every open PR of a milestone measured by `niceboard/Tools/batch/Batch.ts` and shown in lanes, each linked to its PR board |
| review issue, issue review, check issue, triage issue, review issue {N} | `Workflows/IssueReview.md` | Review an issue for spec quality, duplicate detection, and triage state |
| stacked PR, stack, PR chain, gh stack, submit the stack, sync the stack, merge the stack, split this PR, restack, land the bottom PR, what is this PR based on | `Workflows/Stack.md` | Chains of dependent PRs. Native `gh stack` on GitHub, manual chain elsewhere: view, create, adopt, split, restack, land |

## Examples

- `/Git commit` - Analyze staged files and generate a conventional commit message, then commit.
- `/Git --smart-commit` - Analyze staged changes, generate message, and commit in one step.
- `/Git --commit-message` - Generate a commit message and save to `commit-message.local.txt` without committing.
- `/Git --strategic-commits` - Analyze ALL unstaged/untracked changes, group by domain, and make multiple focused commits.
- `/Git --squash` - Squash all branch commits into one clean commit, then remind to force-push.
- `/Git --squash --strategic` - Squash all branch commits then re-group into strategic commits by file domain.
- `/Git branch feature/user-auth` - Create a new branch with proper naming conventions.
- `/Git status` - Get a comprehensive view of repository state with next-step recommendations.
- `/Git pr [--merge-when-ready | -mwr]` - Create a pull request following Reference/PRGuidelines.md (template detection, structured body, draft flow). The flag (short form `-mwr`) authorises me to merge it once ready; without it the merge is the user's (`Reference/PRGuidelines.md` § Merge authorisation).
- `/Git prboard 123` - Offer-only: build an author board for PR 123 (and a review board with it when the PR is someone else's) through the Niceboard skill.
- `/Git issue` - Create a GitHub issue on an own repo or external repo following Reference/PRGuidelines.md (pre-flight search on external repos).

## Boundaries

**Will:**
- Execute Git operations with intelligent automation and conventional commit messages
- Analyze ONLY staged files (`git diff --staged`) for commit message generation
- Provide workflow optimization suggestions and actionable next steps

**Will Not:**
- Analyze or include unstaged changes in commits (never use `git commit -a`)
- Add Co-Authored-By lines or sign commits as Claude/AI
- Modify repository configuration or force-push without explicit user authorization

## Known Patterns

### PR Body Editing
Use the API over `gh pr edit` for body updates — the edit subcommand can fail silently:

**GitHub:**
```bash
# Reliable:
gh api repos/{owner}/{repo}/pulls/{number} --method PATCH --field body="..."
# Unreliable (avoid for body edits):
gh pr edit {number} --body "..."
```

### Merging a PR: the forge closes it, git does not

**Never merge a forge-tracked PR with `git merge` plus `git push`.** The commits land on the base branch, but the PR object stays open with an empty diff (`additions=0, changed_files=0`). To its author the contribution looks ignored and then re-committed by someone else, and the review trail is lost. Merge through the forge, or leave the merge to the human.

| Platform | Merge command | Auth |
|---|---|---|
| GitHub | `gh pr merge {number} --merge` (or `--squash` / `--rebase`) | `gh` session |

**Never report a PR as "merged" on the strength of commits alone.** `merged=true` on the PR object is the evidence; `git merge-base --is-ancestor` is not.
## Tools

Reusable assets that can be installed into projects:

| File | Type | Purpose |
|------|------|---------|
| `Tools/ImplIssueAction.yml` | GitHub Actions template | Parses `Impl #N` from merged PR bodies and moves matched issues to a configurable status on a GitHub Projects V2 board. Copy to `.github/workflows/`, replace `<<PLACEHOLDER>>` values, and add a `PROJECT_TOKEN` secret (PAT with `project` + `repo` scopes). |
