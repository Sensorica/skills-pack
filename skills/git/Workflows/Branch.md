# Git Branch Workflow

Branch management with consistent naming conventions, merge operations, and conflict resolution.

## Branch Naming Conventions

All branches should follow the pattern: `type/short-description`

| Type | Use |
|------|-----|
| `feature/` | New features and capabilities |
| `fix/` | Bug fixes |
| `hotfix/` | Urgent production fixes |
| `refactor/` | Code restructuring |
| `docs/` | Documentation updates |
| `test/` | Test additions or improvements |
| `chore/` | Maintenance and tooling |
| `release/` | Release preparation |

**Rules:**
- Use kebab-case for descriptions: `feature/user-authentication`
- Keep branch names short but descriptive
- Include ticket/issue number if applicable: `feature/123-user-auth`

## Operations

### Create Branch

```bash
# Ensure we're on the latest base branch
git fetch origin
git checkout <base-branch>
git pull origin <base-branch>

# Create and switch to new branch
git checkout -b <type>/<description>
```

If the user provides a branch name that does not follow conventions, suggest the corrected name but respect their choice if they insist.

### Switch Branch

```bash
# Check for uncommitted changes first
git status

# If clean, switch
git checkout <branch-name>

# If dirty, warn the user and suggest:
# - git stash
# - git commit
# - git checkout with caution
```

Always warn about uncommitted changes before switching.

### Delete Branch

```bash
# Local delete (safe - only deletes if merged)
git branch -d <branch-name>

# If the user explicitly requests force delete of unmerged branch
git branch -D <branch-name>
```

Never force-delete without explicit user confirmation. Warn if the branch has unmerged changes.

### List Branches

```bash
git branch -a --sort=-committerdate
```

Show local and remote branches sorted by most recent activity. Highlight the current branch.

### Merge

```bash
# Ensure target branch is up to date
git checkout <target-branch>
git pull origin <target-branch>

# Merge source into target
git merge <source-branch>
```

If merge conflicts occur, transition to conflict resolution below.

## Conflict Resolution

When conflicts are detected:

### Step 0: Route generated files out before analyzing anything

A conflict in a **generated file that is committed to git** is never merged by hand. Take either side to clear the conflict, finish the rebase or merge, regenerate the file with its own tool, and amend. Hand-merging a lock file, however clean the resulting diff looks, is wasted effort and produces a tree no tool would have generated.

| File | Regenerate with |
|------|-----------------|
| `package-lock.json` | `npm install` |
| `yarn.lock` | `yarn install` |
| `pnpm-lock.yaml` | `pnpm install` |
| `bun.lock` / `bun.lockb` | `bun install` |
| `composer.lock` | `composer update` |
| `Cargo.lock` | `cargo build` or `cargo generate-lockfile` |
| `poetry.lock` | `poetry lock` |
| `go.sum` | `go mod tidy` |
| `flake.lock` | `nix flake lock` |

```bash
git checkout --ours <lockfile>      # either side; the content is discarded
git add <lockfile>
git rebase --continue               # or: git commit, for a merge
npm install                         # regenerate with the table above
git add <lockfile>
git commit --amend
```

**Install, never update.** Regenerate with the *install* command so the ranges declared in the manifest still govern. The *update* commands (`npm update`, `cargo update`, `poetry update`) bump transitive dependencies and silently turn a conflict resolution into an unreviewed dependency change. `composer update` and `nix flake lock` are the documented regeneration commands for their ecosystems, so read their scope before running them on a shared repo.

Many projects document this themselves and expect it. Check for such a file before improvising.

### Step 1: Identify Conflicts

```bash
git diff --name-only --diff-filter=U
```

List all conflicting files with a brief description of each conflict area.

### Step 2: Analyze Each Conflict

For each conflicting file:
- Show the conflicting sections with context
- Explain what each side (ours vs theirs) is trying to do
- Recommend a resolution strategy:
  - **Accept ours** - Keep the current branch's version
  - **Accept theirs** - Keep the incoming branch's version
  - **Manual merge** - Combine both changes intelligently. Never offered for a generated file: those were routed out at Step 0.

### Step 3: Resolve

Apply the chosen resolution for each conflict. After resolving all conflicts:

```bash
git add <resolved-files>
git commit
```

### Step 4: Verify

```bash
git log --oneline --graph -5
```

Confirm the merge completed successfully and the history looks correct.

## Report

After any branch operation, provide:
- Operation performed
- Current branch state
- Any warnings or recommendations (stale branches, diverged branches, etc.)
