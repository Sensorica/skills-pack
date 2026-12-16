# Issue Workflow

Creates issues on own repos or external repos, following `Reference/PRGuidelines.md`.

**`Reference/PRGuidelines.md` is the default guide** (a guide the project itself ships replaces it). Read it once, then apply it directly.

---

## Platform

This pack is GitHub only: `origin` must point at github.com and `gh` must be authenticated. If it is not, stop and say so.

---

## Step 1 — Determine repo ownership

**Own repo** (a repository you maintain):
→ Follow the **Own Repo** path below

**External repo** (any repository you do not maintain):
→ Follow the **External Repo** path below

---

## Own Repo Path

### Template detection

```bash
# GitHub
ls {project-root}/.github/ISSUE_TEMPLATE/ 2>/dev/null

```

- **Found:** list available templates (bug_report, feature), select appropriate one based on issue type
- **Not found:** use the Default Issue Template from `Reference/PRGuidelines.md`

### Build issue body

Follow `Reference/PRGuidelines.md` Default Issue Template:

| Section | Include when |
|---------|--------------|
| **AI disclosure** | When an AI assistant drafted the analysis, on a repository the disclosure covers. First line, above everything, then a blank line. See `Reference/PRGuidelines.md` § AI disclosure |
| **Why now** | Always |
| **Scope** (in / out) | For feature/task issues |
| **Acceptance criteria** | Always — concrete and testable |
| **Architectural notes** | Only if design constraints are relevant |
| **Related** | When cross-references exist |

**An issue born from prior analysis carries that analysis, not a pointer to it.**
When requirements, architecture, interface or proof work already exists for what the issue asks (a board, an ADR, a design doc), the body writes out what binds the work: the decisions quoted, the requirements in full, the contract (types, signatures, files, data shapes) in code blocks, the tests and what they assert, and how it is proven done.
A body that restates a requirement in one line and links the analysis is not done; the same rule binds issues filed from a board (`project-management/Workflows/IssuesBoard.md` § A full pass).

### Infer label

Before creating the issue, derive the label from the issue type determined in "Build issue body":

```
LABEL="enhancement"  # default
```

| Issue type / context | Label |
|---------------------|-------|
| Bug report template used | `bug` |
| Feature / task template used | `enhancement` |
| Docs update request | `documentation` |
| Default | `enhancement` |

### Create issue

```bash
printf '%s' "${body_content}" > /tmp/issue-body-$$.md

# GitHub
ISSUE_URL=$(gh issue create \
  --title "{imperative verb + specific scope}" \
  --body-file /tmp/issue-body-$$.md \
  --label "$LABEL")
echo "$ISSUE_URL"

rm /tmp/issue-body-$$.md
```

### Post-create: Project Board (GitHub only — own repos only)

After `gh issue create` succeeds, connect the issue to the project board:

```
1. Extract issue number from the URL returned by gh issue create
   ISSUE_NUM=$(echo "$ISSUE_URL" | grep -oE '[0-9]+$')

2. Detect owner and repo from remote
   OWNER=$(git remote get-url origin | sed 's|.*github.com[:/]||' | cut -d'/' -f1)
   REPO=$(git remote get-url origin | sed 's|.*github.com[:/]||' | cut -d'/' -f2 | sed 's|\.git$||')

3. MCP: list_projects(owner=OWNER)
   - If no project found: print "No GitHub Project found for {OWNER} — skipping board" and stop
   - If multiple projects: use the first one

4. MCP: add_issue_to_project(owner, project_number, issue_owner=OWNER, issue_repo=REPO, issue_number=ISSUE_NUM)

5. Infer Priority from title + body:
   - Keywords "critical" / "urgent" / "blocker" / "p1"       → P1
   - Keywords "nice to have" / "when possible" / "low" / "p3" → P3
   - Default                                                   → P2

6. MCP: update_project_item_field(item_id, field="Status",   value="Backlog")
7. MCP: update_project_item_field(item_id, field="Priority", value=inferred)

8. Output:
   ✅ Board: #{ISSUE_NUM} "{title}" → Backlog [P{N}]
```

Skip this entire step for external repos — never hard-fail issue creation because of a board step.

---

## External Repo Path

Apply the **"Filing Issues on External Repos"** section of `Reference/PRGuidelines.md` in full.

### Pre-flight (mandatory — do not skip)

```bash
# 1. Search for existing issues first

# GitHub
gh issue list \
  --repo {owner/repo} \
  --search "{keywords}" \
  --state all \
  --limit 10

# 2. Check for CONTRIBUTING.md

# GitHub
gh api repos/{owner/repo}/contents/CONTRIBUTING.md 2>/dev/null \
  | jq -r '.content' | base64 -d 2>/dev/null | head -60

```

- If a duplicate exists: comment on it rather than opening a new issue
- If CONTRIBUTING.md routes questions to Discord/forum: go there first

### Strip internal context

Before writing the body, verify:
- No internal project names or acronyms without a definition
- No links to private or internal files
- No private paths, file contents or notes that belong to your own setup
- No vendor AI attribution (`Generated with Claude Code`, `Co-Authored-By: Claude`)

**The disclosure follows its scope.** It applies to repositories of the project the pack was built for (`Reference/PRGuidelines.md` § AI disclosure). Elsewhere, leave it out unless the user asks for it.

### Build issue body

**Bug report** — follow the bug structure from `Reference/PRGuidelines.md`:
What happened / What I expected / To reproduce / Environment / Minimal example

**Feature request** — follow the feature request structure from `Reference/PRGuidelines.md`:
Use case / Current limitation / Proposed behavior / Alternatives considered

### Title

Plain imperative. No type prefix. Short and specific.

```bash
printf '%s' "${body_content}" > /tmp/issue-body-$$.md

# GitHub
gh issue create \
  --repo {owner/repo} \
  --title "{plain imperative title}" \
  --body-file /tmp/issue-body-$$.md

rm /tmp/issue-body-$$.md
```
