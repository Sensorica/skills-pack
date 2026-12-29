# Squash Workflow

Squash all commits on the current branch (since diverging from its base) into one clean commit, or re-group them into strategic commits by file domain. Works on any git remote.

## Flags

| Flag | Behavior |
|------|----------|
| _(default)_ | Squash all branch commits into a single conventional commit |
| `--strategic` | Squash then re-group into multiple semantic commits by file domain |

---

## Step 0: Refuse if this branch has open children

Squashing rewrites every SHA on the branch. Anything stacked on top of it is built on the commits
about to be replaced, so the children's PRs are silently corrupted: their diffs balloon to include
the work they were supposed to be layered above.

```bash
CHILDREN=$(bun ../Tools/Stack.ts children --branch "$(git branch --show-current)" 2>/dev/null)
if [ -n "$CHILDREN" ]; then
  echo "⚠ REFUSING to squash: open PRs are stacked on this branch:"
  echo "$CHILDREN"
  echo "  Restack them first (git/Workflows/Stack.md), or squash after they land."
  exit 1
fi
```

Do not work around this check. If the user wants to squash anyway, the correct order is squash, then
immediately `restack-plan --branch {this} --onto {this}` and execute it in the same sitting.

## Step 1: Detect Base Branch

Find the commit where the current branch diverged from its upstream base. **The base is the branch
this one is built ON, which for a stack slice is its parent, not the repo default.** Squashing
against the default branch on a stacked slice flattens every commit beneath it into one commit and
claims the whole chain's work as this branch's own.

```bash
# The PR graph knows what this branch actually targets.
PARENT=$(bun ../Tools/Stack.ts parent --branch "$(git branch --show-current)" 2>/dev/null)
if [ -n "$PARENT" ]; then
  BASE=$(git merge-base HEAD "origin/$PARENT" 2>/dev/null || git merge-base HEAD "$PARENT" 2>/dev/null)
fi

# No PR, or no gh: origin/HEAD, then the usual candidates.
if [ -z "$BASE" ]; then
  BASE=$(git merge-base HEAD origin/HEAD 2>/dev/null)
fi

if [ -z "$BASE" ]; then
  for candidate in origin/main origin/master origin/develop origin/trunk; do
    BASE=$(git merge-base HEAD "$candidate" 2>/dev/null) && break
  done
fi
```

If `BASE` is still empty after all candidates, ask the user to specify the base branch explicitly:
> "Could not auto-detect the base branch. Please specify it (e.g., `main`, `develop`)."

---

## Step 2: Show Commits to Squash

```bash
git log --oneline "$BASE"..HEAD
```

Report the count and list. Then abort with a clear message if:
- **0 commits** — "No commits ahead of base. Nothing to squash."
- **1 commit** — "Only one commit ahead of base. Nothing to squash."

---

## Step 3: Show Affected Files

```bash
git diff --name-status "$BASE"..HEAD
```

Display the full list so the user sees what will be touched.

---

## Step 4: Confirm (Mandatory)

Always pause and require explicit confirmation before rewriting history:

> "This will squash **N commit(s)** into **[1 commit / strategic commits]** by resetting the branch to `<BASE_SHORT>`. This rewrites local history — you will need `git push --force-with-lease` afterward. Proceed? (y/N)"

Do NOT proceed unless the user confirms with `y` or `yes`.

---

## Step 5: Execute

### Default — Single Squash Commit

```bash
git reset --soft "$BASE"
```

All changes are now staged. Inspect staged files with:
```bash
git diff --staged --name-only
```

Generate a conventional commit message (see Commit.md Step 3 for format rules).

Commit:
```bash
git commit -m "<generated message>"
```

---

### `--strategic` — Re-group into Semantic Commits

```bash
git reset --mixed "$BASE"
```

All changes land as **unstaged/untracked files** in the working tree.

Analyze the full change set and group files by domain/purpose. Common groupings (adjust to the project):
- Skill source files (skill logic, new features)
- Configuration / settings changes
- Plans, docs, or other non-code artifacts
- Tests
- CI/CD configuration

For each group, in logical order (code → config → data → docs):

1. Stage only those files:
   ```bash
   git add <file1> <file2> ...
   ```
2. Leave out anything sensitive (`.env`, credentials) and warn if a group contains it
3. Generate an appropriate conventional commit message for the group
4. Commit:
   ```bash
   git commit -m "<message>"
   ```
5. Report the commit hash and included files

**Rules:**
- Never use `git add -A` or `git add .`
- Never include sensitive files (.env, credentials) — warn the user if found
- Group by semantic purpose, not file type alone

---

## Step 6: Report

Show the resulting commit log:
```bash
git log --oneline -N    # N = number of new commits made
```

Then remind the user to push with lease (works on all platforms):
```bash
git push --force-with-lease
```

> "History rewritten. Push with `git push --force-with-lease` to update the remote (safe — rejects if someone else pushed since your last fetch)."

For platform context:
- **GitHub:** PRs automatically update when the branch is force-pushed
- **Bare git:** No PR concept — force-push updates the remote branch directly
