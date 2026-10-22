# BoardSync Workflow

Board and issue drift elimination across a whole repository. Reads every branch, the full PR and issue state, and the project docs, builds the evidence for what each open issue actually is, resolves each drift against a stated basis, and leaves an anchored `chore(board-sync)` commit so the next run starts where this one stopped.

**RequirementsAnalysis fixed issues that fell behind the docs. BoardSync fixes issues that disagree with the code, the branches, and each other.**

BoardSync reconciles, it never assumes. When the evidence is weak, the report says it is weak. Proposing a close on a merged PR that merely mentioned an issue is the exact failure this workflow exists to prevent.

## Usage

```
/ProjectManagement BoardSync [path] [--fetch] [--dry-run]
# triggers: "sync docs to issues", "update board from docs", "requirements analysis",
#           "board sync", "triage from docs", "update issues from specs", "analyze requirements"
```

`--fetch` refreshes remote-tracking refs first, which you want whenever anyone else has pushed. `--dry-run` stops before the anchor commit.

---

## Ideal State

The run is done when all of this is true, with tool evidence for each:

1. The docs in scope (`README`, `docs/`, specs) have been read for the issues and features they describe. The tool's `--docs` join needs a doc inventory this pack does not carry, so read the docs directly.
2. Every open issue carries a verdict with named evidence: live, landed, stale, drifted, or fog (in scope but undecidable from available evidence). Nothing is silently dropped, and nothing is upgraded past what its evidence supports.
3. Every merged PR since the anchor is reconciled against the issues its body references, with closing keywords and prose mentions kept distinct.
4. Every branch ahead of the integration branch either maps to an issue with an open PR, or is reported as an orphan with its commit count, age, and the state of the issue behind it.
5. The integration branch was verified rather than assumed, and any board ambiguity was resolved by asking.
6. The remote picture is current, or its staleness is stated in the report.
7. Zero GitHub mutations happened before explicit approval.
8. A rerun immediately after this one finds zero unresolved deltas. That is the idempotence test, and it is the real proof the drift is gone.
9. The anchor commit and manifest exist, unless `--dry-run`. Where the repo ignores `.local/`, the anchor is an empty commit and the manifest stays a local file.

Any claim without evidence is open, not closed.

---

## The Tool

`Tools/BoardSync.ts` does the mechanical git and GitHub work so the model does not spend context re-deriving it. Every subcommand prints JSON.

```bash
B=../Tools/BoardSync.ts

bun $B baseline  --repo <repo>                  # where does this run read history from
bun $B branches  --repo <repo> [--fetch]        # every branch, with unmerged commit counts
bun $B history   --repo <repo> [--since <sha>]  # commits across ALL refs, merged flag per commit
bun $B github    --repo <repo>                  # issues, PRs with bodies, milestones, boards
bun $B crosswalk --repo <repo> [--fetch]        # the join: per-issue evidence + orphan branches
bun $B sweep     --repo <repo> [--fetch]        # the join reduced to drift counts by class
bun $B judge     --repo <repo> --verdict <f> --keys k1,k2 --note "..."  # record overturned findings
bun $B commit    --repo <repo> --changes N [--dry-run]
```

`crosswalk` is the one that matters. The others exist for when you need to look at a single dimension.

Full contract: `Tools/BoardSync.help.md`.

The tool is read-only against GitHub and emits mechanical signals, never recommendations. Reading a signal as a decision is the model's job and closing an issue is the user's.

---

## What the evidence means

Read `signal` before anything else, and respect its strength.

- `landed-closing` and `work-in-flight` are strong. Act on them.
- `landed-mentioned` is **weak by construction**. A merged PR said `#45` somewhere in its prose. That is a prompt to go look, never a proposal to close. Reading it as strong is how a sync report becomes worse than no report.
- `inflight-mentioned` is the same weakness on the open side: an open PR names the issue in prose but does not close it. "Part of #N" and a house verb like `Impl #N` land here; whether that makes the issue correctly open or quietly done is read from the PR body, never assumed.
- `no-activity` is neutral. An old issue with no branch is not thereby stale; it may simply be unstarted work that is still wanted.
- `orphan-branch`, `untracked-work`, and `pr-closed-unmerged` are branch-level. Check the state of the issue behind the branch before proposing anything. A branch whose merged PR still carries its head is recognised as squash-landed and reported under `landedBranches`, not as an orphan; one listed with `mergedPrs` moved past its merged head and holds post-merge work.

Two things the report states as notes rather than defects, because calling them gaps is noise on a small volunteer project: zero assignee coverage, and a single issue missing a milestone. Scale the judgment to the team, not to a rubric.

---

## Present the Analysis Report, then STOP

Output the full report and wait for explicit approval. Do NOT execute any GitHub mutation yet.

### Implementation Status Matrix

```
📊 IMPLEMENTATION STATUS — {project name} — {date}

| Domain / Feature        | Documented | Implemented | GitHub Issue | Gap |
|-------------------------|-----------|-------------|--------------|-----|
| {feature from docs}     | ✅ / ❌    | ✅ / ❌ / 🟡 | #N / none    | description or None |
```

Status codes: ✅ Complete  🟡 Partial  ❌ Missing/Not started

### Proposed Changes Table

```
📋 PROPOSED CHANGES — {project name} — {date}

| Action    | Issue/Item             | Evidence |
|-----------|------------------------|----------|
| CREATE    | {title}                | In {docs/file.md}, no issue exists |
| CLOSE     | #{N} {title}           | PR #{M} merged with "Closes #{N}" |
| UPDATE    | #{N} {title}           | Spec changed in {docs/file.md} |
| MILESTONE | #{N} {title}           | Referenced in docs, currently unassigned |
| STATUS    | #{N} {title}           | Board says {current}; open PR #{M} means In Review |
```

Board status proposals use the convention's vocabulary (`../BoardConvention.md`), never a column name invented for the report:

- **In Review** for an issue whose `signal` is `work-in-flight` with an open PR in `openPrs`. A live branch with no PR is In Progress, not In Review.
- **Needs decision** for an issue that cannot move until the user answers something, such as a fog verdict only they can settle or a spec conflict between two docs. The proposal names the question, and on execute that question goes into an issue comment so the board item is actionable.
- **Done** for an issue this run closes.

If `crosswalk` shows board statuses outside the convention (`Todo`, `Review`, `Blocked`), report it as a note and point at `bun ../Tools/BoardConvention.ts apply --config <config> --dry-run`; do not rename options from this workflow.

Every row cites the evidence that produced it. A row whose only basis is `landed-mentioned` does not belong in this table; it belongs in the review section below.

### Review Candidates (weak evidence)

```
🔍 WORTH A LOOK — not proposed, evidence too weak

- #{N} {title} — merged PR #{M} mentions it but used no closing keyword
```

### Branch Findings

```
🌿 BRANCHES

- {name} — {N} commits ahead, last moved {date}, issue #{M} is {state} — {recommended check}
```

### Organizational Notes

```
⚠ NOTES

- {observation} — {why it may or may not matter for this team}
```

{N} creates, {M} closes, {P} updates, {Q} milestone assignments proposed.
{R} review candidates and {S} branch findings reported, none proposed.

Approve to execute? (Reply "yes" or "approve" to proceed, or specify which actions to skip)

**This is a hard stop.** No `create_issue`, `add_issue_to_project`, or `update_project_item_field` call is made until the user approves.

---

## Execute on approval

- **CREATE:** `create_issue` then `add_issue_to_project`
- **CLOSE:** `gh issue close #{N} --comment "{evidence}"`
- **UPDATE:** update the issue body
- **MILESTONE:** `gh issue edit #{N} --milestone "{title}"`. For a PR in an org, `gh pr edit --milestone` fails with a Projects-classic deprecation error; use `gh api -X PATCH repos/<o>/<r>/issues/<n> -F milestone=<number>`
- **STATUS:** `update_project_item_field` to the approved option; for Needs decision, first post the issue comment naming the question

Process creates first, then closes, then updates, then status moves. Then anchor:

```bash
bun $B commit --repo <repo> --changes {total}
```

Then rerun `crosswalk` and confirm zero unresolved deltas. That closes the idempotence claim.

---

## No Overlap Guarantee

| What this workflow does NOT do | Who owns it |
|-------------------------------|-------------|
| Compute metrics, percentages, burn rates | StatusReport |
| Define or conform board fields, options and views | BoardConvention (`../BoardConvention.md`) |
