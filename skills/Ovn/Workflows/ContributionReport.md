# ContributionReport Workflow

Produces a **submission sheet**: the contributions for a period, already shaped into
the OVN's contribution form, one block per submission, ready to paste or to file with
`/OVN SubmitContributions`.

Gathers time evidence through the shared engine in `Reference/TimeEvidence.md`,
groups the result into form submissions using the OVN's own process and role vocabulary,
and attaches a verified evidence link to each.

The grouping and the submission sheet are this workflow's job. The evidence is not:
never restate an evidence rule here.

**Invocation:** `/OVN ContributionReport [venture] [--since YYYY-MM-DD] [--until YYYY-MM-DD]`

Defaults: `venture` = the only one in the registry (ask when there are several), `since = 30 days ago`, `until = today`.

This workflow is OVN-agnostic. Every process name, role name and form field comes from
the OVN profile loaded in Step 1. Never hard-code a network's vocabulary here.

---

## Step 1: Load Venture Config and OVN Profile

Read `.notes/ovn-registry.yaml`.

Extract for the requested venture under `ventures:`:
- `repo_path`, `extra_repo_paths` (optional)
- `ovn` (the network name)
- `known_collaborators` (list of `name`, `git_names`, `github`)
- `contributor` at the top level (`name`, `git_names`, `git_emails`, `github`); when it is absent, `git config user.name` and `git config user.email` in `repo_path`
- `display_name`, `venture_page`

If the venture key is not found, list available ventures and stop.

Then read the OVN profile at `../{ovn}.md`. It supplies:
- the contribution form URL and its page-by-page field schema
- the **process taxonomy** (the form's Process options) with what each one means
- the **default process for engineering work**
- the **role vocabulary** (the form's Role options)
- conventions and form quirks

If the profile file does not exist, stop and say which file is missing. Do not guess
a network's vocabulary.

---

## Steps 2 to 5: Gather Time Evidence

**Read `Reference/TimeEvidence.md` and run its contract.** It owns the evidence
layers and their priority, the open-session cap, merged and unmerged git analysis,
document and mail artifacts, the complexity estimates, deduplication of stale worktrees
and stacked merges, collaborative attribution, and the evidence-link proofing method.
Never restate those rules here, and never let this workflow's copy drift from them.

Call it with:

| Contract input | Value for this workflow |
|----------------|-------------------------|
| `period` | `[since, until]` |
| `repo_paths[]` | `repo_path` plus `extra_repo_paths` |
| `doc_areas[]` | none, unless the venture registers any |
| `mail_sources[]` | none |
| `identity` | the registry's `contributor` (git names, git emails, GitHub handle) |
| `collaborators[]` | the venture's `known_collaborators` |
| `subject_terms[]` | the venture `display_name`, its repo names, and the OVN name |

**Agent session records are a source, when your agent keeps them.** A conversation history
with timestamps gives a window and a description for work that left no commit. Use the session's
own summary when writing a submission's description, and match `subject_terms[]` on word
boundaries before counting a session as venture work.

Session logs for this skill are `{repo_path}/.local/ovn-log.yaml`.

It returns `WorkDay[]`, each with `minutes`, `grade`, `basis`, `artifacts[]` and
`excluded[]`. Aggregate those into per-area totals (backend, frontend, testing, docs,
infrastructure, design) for Step 5.5, keeping each day's grade attached so Step 7 can
render the evidence table.

Anything the engine flagged for attribution is resolved before Step 5.5, per its
Collaborative Attribution section.

## Step 5.5: Group Into Form Submissions

The form records **one task at a time**, so a period is N submissions, not one report.

1. Assign each deliverable a **process** from the profile's taxonomy. Apply the
   profile's stated default for engineering work unless the deliverable matches
   another process's stated meaning. Compare against the meaning, never the label:
   labels routinely suggest the wrong bucket to a developer.
2. Assign each deliverable a **role** from the profile's role list.
3. Group deliverables by (process, role). Each distinct pair is one submission.
4. Reallocate the area hours from the evidence engine across the submissions. The grand
   total must be unchanged by the regrouping; check it.
5. Pick a representative date per submission, since the form takes one date. Prefer the
   day the bulk of the work landed.

Record any assignment that was a judgment call. These become the "judgment calls"
section in Step 7, so you can overrule before filing.

---

## Step 6: Build the Form's Evidence Links

The form's URL field takes a link to the deliverable or element of proof. Build one per
submission using the **Evidence Links** section of `Reference/TimeEvidence.md`, which owns
the `in:title` scoping method and the requirement that every emitted link be opened and
its result set confirmed.

OVN specific: the norm for software contributions is a search link resolving to exactly
that submission's PRs, plus a master link covering the whole period for the report's
direct-PR table.

---

## Step 7: Generate the Submission Sheet

Write to `{repo_path}/.local/<domain>/ovn-contribution-{since}-{until}.md`, never at the `.local/` root. Pick `<domain>` from the existing `.local/` subfolders. When none fits, ask the user which domain the sheet belongs to; never create an ad-hoc folder.

Structure:

```
# {Venture} OVN Contribution: Form Submission Sheet

Period / Contributor / OVN / Venture page / Form URL / Total hours / N submissions

> Note that the form records one task at a time: each block below is one full pass
> through the form.

## Form structure
Table rendered from the OVN profile: page, field, type, required.

## Submission overview
| # | Date | Process | Role | Hours |   ... with total row

## Submission 1 of N
Every form field in order, as a copyable value:
**Date:** / **Name:** / **Process:** / **Type of contribution:** / **Role:** /
**Hours:** / **Description:** (blockquote, prose, names collaborators) /
**URL:** (fenced code block for clean copy) / **Is this a voluntary contribution?:**

...one block per submission...

## Master evidence link
The all-PRs search link, plus a table of direct PR links with status and title.

## Supporting detail
### Where the hours come from
| Day | Verified window | Reported | Basis |
Evidence caveat naming which layers of ground truth were missing.
### Code statistics
Merged, stacked-but-not-on-base, unmerged, and any extra repos, each stated separately.
### Collaborator
Who else committed, what they did, and that it is excluded.
### Excluded
Work from the same period belonging to other organisations.
### Judgment calls to review before submitting
Every process assignment, role choice and voluntary flag worth overruling.

## Filing
One line: run `/OVN SubmitContributions {venture}` to file these, or paste them by hand.
```

Sanitize before writing: replace every em dash with a colon, comma, or restructured
phrase. Verify with `grep -c` after writing.

Confirm the saved path to the user.

---

## Notes

- A session with no end time is open. Do not treat the gap to now as worked time.
- Days before the first `ovn-log.yaml` entry are `estimated` or `artifact window` at
  best. Say so, and point at LogSession as the fix for next period.
- Do not include collaborators' direct commits in your statistics. They appear in
  the collaborator section only.
- Extra repositories from `extra_repo_paths` are real contributions to the venture.
  Report them as their own code-statistics block so they are not confused with the
  main repo's history.
