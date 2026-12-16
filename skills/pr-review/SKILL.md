---
name: pr-review
description: "Review a pull request for code quality, review-guideline compliance, CI/CD status, and merge readiness; on a branch with no PR yet, run the pre-open review."
disable-model-invocation: true
argument-hint: "[-i|--iterative] [PR number or empty for current branch (pre-open when no PR)]"
---

Load the **Git** skill at `../git/SKILL.md`, then execute the **PRReview** workflow.

Read $ARGUMENTS for flags first: `-i` or `--iterative` selects Iterative mode, and is removed before the rest goes on.
What remains is the PR number, with any leading `#` stripped, or nothing for the current branch; pass that to the workflow.

On the user's own repositories (GitHub owner `the user`) an APPROVE on a PR whose gates pass goes on to merge it (through `Land.ts` on `owner/repo`), unless it carries `demo:hold`; on any other repository the merge waits for the user's word naming the PR or the repository (`../git/Reference/PRGuidelines.md` § Merge authorisation).

With `--iterative` or `-i`, run the workflow's **Iterative mode**: review, fix and review again until the PR reads APPROVE and is marked ready, then stop.
It never merges, on any repository: the merge stays a separate act.

With no number on a branch that has no PR yet, run the workflow's **Pre-open mode**: review the branch against its base with the drafted title and body file, and return `READY TO OPEN` or `FIX BEFORE OPENING`.
