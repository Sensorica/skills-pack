# Git Commit Workflow

Generate conventional commit messages from staged file analysis and commit changes.

## Critical Rules

- **ONLY analyze staged files** - Use `git diff --staged` exclusively. Never analyze unstaged changes.
- **NEVER use `git commit -a`** - This would include unstaged changes, violating the staged-only rule.
- **NEVER add Co-Authored-By lines** - The user does not want AI co-author attribution.
- **NEVER sign commits as Claude or any vendor** - No model or vendor attribution in commit messages. The AI disclosure blockquote is forge *body* text only and never enters a commit message.
- **End a commit I wrote with the the agent trailer** - After a blank line and any other footer: `Assisted-by: the agent (the user's AI assistant)`, exact text.
  Not on a commit of the user's own edits that I only staged.
  Scope (our own repos plus peer overrides such as `holochain/*`; the client work upstreams wait for the user's word): `Reference/PRGuidelines.md` § Commit trailer.
  With `git commit -m`, pass the trailer as a second `-m` or use `--trailer "Assisted-by: the agent (the user's AI assistant)"`.

## Flags

| Flag | Behavior |
|------|----------|
| `--smart-commit` | Analyze staged files, generate message, and commit automatically |
| `--commit-message` | Generate message, save to `commit-message.local.txt`, do NOT commit |
| `--strategic-commits` | Analyze ALL unstaged/untracked changes, group by domain/purpose, stage and commit each group separately |
| _(default, staged changes exist)_ | Analyze staged files, generate message, and commit |
| _(default, nothing staged)_ | Fall back to `--strategic-commits`: analyze all unstaged/untracked changes, group by domain/purpose, and commit each group separately |

## Procedure

### Step 1: Verify Staged Changes Exist

```bash
git diff --staged --stat
```

If staged changes exist, continue with Step 2.

**If no staged changes exist** (default invocation only — not `--commit-message`):

- Run `git status` to check for unstaged/untracked changes.
- If there ARE unstaged/untracked changes, **default to strategic commits**: skip ahead to the `--strategic-commits` procedure in Step 4. This analyzes the full change set, groups by domain/purpose, and commits each group separately.
- If there are NO changes at all (clean working tree), inform the user there is nothing to commit and stop.

This fallback does not apply when an explicit flag is given. `--commit-message` with nothing staged should still report that there is nothing to generate a message from.

### Step 2: Analyze Staged Changes

Run these commands to understand the staged changes:

```bash
git diff --staged --stat          # File-level summary
git diff --staged                 # Full diff of staged changes
git log --oneline -5              # Recent commit style reference
```

Analyze:
- **What files changed** - New, modified, deleted, renamed
- **What the changes do** - Feature, fix, refactor, docs, test, chore, style, perf, ci, build
- **Scope** - Which component/module/area is affected
- **Breaking changes** - Any backward-incompatible modifications

### Step 3: Generate Conventional Commit Message

Format: `type(scope): description`

**Types:**
- `feat` - New feature or capability
- `fix` - Bug fix
- `refactor` - Code restructuring without behavior change
- `docs` - Documentation only
- `test` - Adding or updating tests
- `chore` - Maintenance, dependencies, tooling
- `style` - Formatting, whitespace, no logic change
- `perf` - Performance improvement
- `ci` - CI/CD configuration
- `build` - Build system or external dependencies

**Rules:**
- Description is imperative mood, lowercase, no period: "add user validation" not "Added user validation."
- Scope is optional but recommended when changes are localized
- Body paragraph (after blank line) for complex changes explaining WHY
- Footer for breaking changes: `BREAKING CHANGE: description`
- Last footer line, when I wrote the change: `Assisted-by: the agent (the user's AI assistant)` (Critical Rules above)
- Keep subject line under 72 characters

### Step 4: Execute Based on Flag

**Default / `--smart-commit`:**
```bash
git commit -m "<generated message>"
```

Verify success with `git log --oneline -1`.

**`--commit-message`:**
Save the generated message to `commit-message.local.txt` in the repository root.
Do NOT execute `git commit`. Inform the user the message is saved and they can commit manually with:
```bash
git commit -F commit-message.local.txt
```

**`--strategic-commits`:**

This flag handles multi-domain changes that should be split into semantically distinct commits rather than one large commit.

**Procedure:**
1. Run `git status` to see ALL modified, deleted, and untracked files.
2. Run `git log --oneline -5` for commit style reference.
3. Analyze the full change set and group files by domain/purpose. Common groupings:
   - Skill source files (new features, updates to skill logic)
   - Configuration / settings changes
   - Plans, docs, or other non-code artifacts
4. For each group (in logical order — code changes before data changes):
   a. Stage only those files: `git add <files>`
   b. Generate an appropriate conventional commit message for the group
   c. Commit: `git commit -m "<message>"`
   d. Report the commit hash and what was included
5. After all commits, show `git log --oneline -N` where N = number of commits made.

**Rules:**
- Never stage everything at once with `git add -A` or `git add .`
- Never include sensitive files (.env, credentials) — warn the user if found
- Group by semantic purpose, not file type alone

### Step 5: Report

Output a summary:
- Files committed (count and names)
- Commit message used
- Commit hash (if committed)
- Any observations about the changes (e.g., "consider splitting this into smaller commits next time")
