---
name: pr-review
description: "Review a pull request for code quality, review-guideline compliance, CI/CD status, and merge readiness; on a branch with no PR yet, run the pre-open review."
disable-model-invocation: true
argument-hint: "[PR number or empty for current branch (pre-open when no PR)] [--merge-when-ready | -mwr]"
---

Load the **Git** skill at `../git/SKILL.md`, then execute the **PRReview** workflow.

Pass $ARGUMENTS (PR number or empty for current branch) to the workflow.

`--merge-when-ready` (short form `-mwr`) is the user's authorisation to merge that PR once the review reads APPROVE and the PR is ready (`../git/Reference/PRGuidelines.md` § Merge authorisation). Without it the review never merges.

With no number on a branch that has no PR yet, run the workflow's **Pre-open mode**: review the branch against its base with the drafted title and body file, and return `READY TO OPEN` or `FIX BEFORE OPENING`.
