# LogSession Workflow

Writes a structured entry to the venture's OVN session log
(`{repo}/.local/ovn-log.yaml`). Run this at the end of each work session.
Entries written here become ground-truth for ContributionReport: they take
priority over agent session timestamps and git-complexity estimates.

**Invocation:** `/OVN LogSession [venture] "[description]" [--hours N] [--type activity_type]`

All flags are optional. The workflow infers what it can and asks only for what
it cannot infer.

---

## Step 1: Load Venture Config

Read `.notes/ovn-registry.yaml`.

Extract `repo_path` and `activity_types` for the requested venture under `ventures:`.
Default venture: the only one in the registry; with several, ask which.

`activity_types` is this workflow's own vocabulary for the local session log. It is
deliberately separate from the contribution form's Role list, which lives in the OVN
profile and is only used by ContributionReport. Do not substitute one for the other.

---

## Step 2: Infer Session Duration

If `--hours N` was provided, use it directly. Skip to Step 3.

Otherwise, infer the window from the session itself:
- When your agent shows when this conversation started, the window is that start to now.
- Else, the first to the last of today's commits by you on the venture's repositories
  (Step 2.5 lists them), which undercounts the time before the first commit.

Store `start` and `end` from whichever source gave the window.
Report the inferred duration in the confirmation line so the user can
correct it if needed.

If no matching session is found, leave `duration_h` blank and note
"duration not inferred, add --hours if you want to record it."

---

## Step 2.5: Check for Open Worktree / Unmerged Branch Work

Determine the base branch once, rather than assuming a name:

```bash
git -C {repo_path} symbolic-ref --short refs/remotes/origin/HEAD
```

Fall back to `dev` then `main` if that fails. Call it `BASE`.

Then run:

```bash
git -C {repo_path} worktree list
```

For each worktree path that is NOT the main checkout, extract the branch name.
Then run:

```bash
git -C {worktree_path} log BASE..HEAD \
  --since="YYYY-MM-DD 00:00" --until="YYYY-MM-DD 23:59" \
  --author="{your git_names, joined with |}" \
  --format="%h %s" --date=short
```

where `YYYY-MM-DD` is today's date (or the date being logged), and the names come from
the registry's `contributor.git_names`, else `git config user.name`.

If any commits are found:
- Print them as a compact list
- Append the branch name and inferred PR number to the `pr_refs` list
- Add a note in the description: e.g., "PR #107 Group DNA: [commit subject]"
  (truncated if multiple commits)

If no commits on open branches today, skip silently.

This step prevents unmerged PR work from being silently omitted, the gap exposed
by PR #107 in the first LogSession test.

---

## Step 3: Determine Activity Type

If `--type activity_type` was provided, validate it against the venture's
`activity_types` list. Use it if valid; warn and list options if not.

Otherwise, attempt to infer from the description:
- Keywords like "fix", "implement", "feat", "PR #", "zome", "rust" → `backend_development` or `frontend_development`
- Keywords like "review", "prreview", "PR review" → `code_review`
- Keywords like "test", "sweettest", "spec" → `testing`
- Keywords like "doc", "readme", "architecture" → `documentation`
- Keywords like "meeting", "call", "discussion" → `meetings`

If inference is ambiguous, ask in one line before proceeding:

```
Activity type? [backend_development | frontend_development | testing |
documentation | architecture_design | code_review | meetings | governance]
```

---

## Step 4: Extract PR References

Scan the description for patterns like `#NNN`, `PR #NNN`, `pr-NNN`.
Store all found PR numbers in `pr_refs`.

---

## Step 5: Write to ovn-log.yaml

Read `{repo_path}/.local/ovn-log.yaml`. If the file does not exist, create it:

```yaml
# OVN session log for [Venture Display Name]
# Written by /OVN LogSession. Read by /OVN ContributionReport.
sessions: []
```

Append the new entry under `sessions:`:

```yaml
- date: YYYY-MM-DD
  start: "HH:MM"
  end: "HH:MM"
  duration_h: N.N
  venture: venture_key
  activity_type: activity_type
  description: "User-provided description text"
  pr_refs: [76, 103]
```

Omit `start`, `end`, or `duration_h` if they could not be determined.
Omit `pr_refs` if the list is empty.

Write the file using the Write tool.

---

## Step 6: Confirm

Output exactly one line:

```
Logged N.Nh of [activity_type] to [venture] OVN log ({repo}/.local/ovn-log.yaml)
```

If duration was not available:

```
Logged [activity_type] session to [venture] OVN log (no duration recorded, re-run with --hours N to add it)
```

No other output.
