# IssueReview Workflow

Review an issue for spec quality, triage state, and actionability. Produces a structured WELL-SPECIFIED / NEEDS WORK / DUPLICATE verdict.

**`Reference/PRGuidelines.md` is the default guide** (a guide the project itself ships replaces it). Apply the Issue template sections directly.

---

## Platform

This pack is GitHub only: `origin` must point at github.com and `gh` must be authenticated. If it is not, stop and say so.

---

## Step 1 — Fetch issue context and discussion

Accept either an issue number or detect from current branch name.

**GitHub:**
```bash
# If issue number provided:
gh issue view {N} --json number,title,body,state,labels,assignees,milestone,comments,url,projectItems

# If no number — infer from branch name (e.g. fix/org-members-42 → #42)
ISSUE_NUM=$(git branch --show-current | grep -oE '[0-9]+$')
gh issue view $ISSUE_NUM --json number,title,body,state,labels,assignees,milestone,comments,url,projectItems
```

Extract and display:
- Issue number + title + state (open / closed)
- Labels, assignee, milestone (triage state)
- Comment count and last activity

**Comment context — read before any analysis:**

| Source | Contains |
|--------|---------|
| `body` | The issue description — primary spec to evaluate |
| `comments` / `notes` | Discussion, clarifications, decisions made, scope changes |
| `projectItems` | Whether it's on a project board and its status |

Use comments to understand what's been clarified or changed since the issue was filed. Do not flag things already resolved in the discussion.

---

## Step 2 — Duplicate detection

**GitHub:**
```bash
gh issue list --state all --search "{keyword1} {keyword2}" --json number,title,state,url --limit 10
gh issue list --state closed --search "{keywords}" --json number,title,state,url --limit 5
```

Flag any issue that appears to describe the same problem or request. Present matches with their state (open/closed) so the user can decide.

---

## Step 3 — Spec quality check

Evaluate the issue body against `Reference/PRGuidelines.md` Issue template sections:

| Section | Required | Check |
|---------|----------|-------|
| `## Context` | Always | Present? Explains current behavior, what triggered this, and what's blocked? |
| `## Scope` | Always | In-scope AND out-of-scope both defined? |
| `## Acceptance criteria` | Always | Present? Each criterion concrete and testable with `- [ ]`? |
| `## Architectural notes` | When relevant | Present if issue touches architecture or design decisions? |
| `## Related` | When applicable | Linked issues/PRs referenced? |

**Title check:** Plain imperative sentence (no type prefix for own repos, no vague verbs like "fix" or "update" without context)?

Flag each missing or weak section as a NEEDS WORK item.

---

## Step 4 — Triage state check

| Signal | Check |
|--------|-------|
| Labels | At least one label assigned? (type: bug/feat/chore + priority if applicable) |
| Assignee | Assigned or explicitly unassigned by choice? |
| Milestone | Linked to a milestone or explicitly backlogged? |
| Project board | On a board with a status column? |

Note gaps without blocking — triage state is informational, not a NEEDS WORK blocker unless the project requires it.

---

## Step 5 — Linked PR check

**GitHub:**
```bash
gh pr list --state all --search "closes #{N} OR fixes #{N} OR resolves #{N}" --json number,title,state,url --limit 5
```

- **Open PR found:** note it — work is already in progress
- **Merged PR found:** issue may already be resolved — flag for verification and close
- **No PR:** expected for open, unstarted issues

---

## Step 6 — Verdict

Produce a structured review. Rendered to the session by default; if it is posted to the forge instead, and the repo is inside the disclosure's scope, it opens with the AI disclosure blockquote (`Reference/PRGuidelines.md` § AI disclosure) above the heading.

```markdown
## Issue Review: #{number} — {title}

**Verdict: WELL-SPECIFIED / NEEDS WORK / DUPLICATE**

### Summary
- State: open / closed
- Triage: ✅ labeled + assigned / ⚠️ missing {label/assignee/milestone}
- Spec quality: ✅ complete / ⚠️ N sections missing or weak
- Duplicates: ✅ none found / ⚠️ possible match #{N}
- Linked PR: ✅ #{N} open / ✅ #{N} merged (may be resolved) / none

### Needs Work (should fix before picking up)
- [ ] {item} — {section or field}

### Suggestions (optional improvements)
- {item}

### Notes
{Unresolved discussion threads, scope questions, or context worth knowing before starting work}
```

**Verdict rules:**
- `WELL-SPECIFIED` — all required sections present, criteria testable, no blocking gaps
- `NEEDS WORK` — one or more required sections missing, vague, or untestable
- `DUPLICATE` — another issue (open or closed) describes the same problem; link both
