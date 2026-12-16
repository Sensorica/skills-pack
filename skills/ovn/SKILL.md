---
name: ovn
category: domain
description: >
  Open Value Network contribution tracking: log work sessions, generate
  form-shaped contribution reports, and optionally file them into the network's
  contribution form. Network-specific vocabulary lives in per-OVN profiles.
  USE WHEN: ovn, contribution, contribution report, log session, log work,
  log hours, sensorica, nondominium hours, hours worked, time log, timesheet,
  submit contributions, file contributions, fill the contribution form,
  work package, venture contribution.
argument-hint: "[ContributionReport | LogSession | SubmitContributions]"
version: 1.0.0
metadata:
  hermes:
    tags:
    - ovn
    - sensorica
    - contribution
    - time-tracking
    related_skills:
    - valueflows
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# OVN, Open Value Network Contribution Tracking

An **OVN** is a network (Sensorica). A **venture** is an endeavour incubated inside it
(Nondominium). Affiliates contribute to a venture; the OVN supplies the process
vocabulary, the contribution form, and the benefit redistribution rules.

This skill is generic. Everything network-specific lives in an OVN profile in the skill
root, so a second network means one new file, not a new skill.

## Workflow Routing

| Intent | Workflow |
|--------|----------|
| Log the current or recent work session | `Workflows/LogSession.md` |
| Build a contribution report for a date range | `Workflows/ContributionReport.md` |
| File a report's submissions into the form | `Workflows/SubmitContributions.md` |

## OVN Profiles

| OVN | Profile |
|-----|---------|
| Sensorica | `Sensorica.md` |

A profile holds the network's contribution form (URL and page-by-page field schema),
its process taxonomy with what each process actually means, its role vocabulary, its
conventions, and the mechanical quirks of driving its form.

**Adding a network:** write `{Name}.md` in the skill root following `Sensorica.md`, then
point a venture at it with `ovn: {Name}` in the registry. No workflow changes.

**The seam:** workflows must never name a network or hard-code its vocabulary.
`grep -ri sensorica Workflows/` returning nothing is the test.

## Venture Registry

`.notes/ovn-registry.yaml` in the repository you work from, under `ventures:`, plus a
`contributor` block naming you (`name`, `git_names`, `git_emails`, `github`). Each venture has
`ovn`, `display_name`, `repo_path`, optional `extra_repo_paths`, `known_collaborators`,
`venture_page`, and `activity_types`. Copy `Reference/ovn-registry.example.yaml` to start.
Without a `contributor` block, your identity is `git config user.name` and `git config user.email`
in the venture's repository.

`activity_types` is LogSession's vocabulary for the local session log. It is
deliberately separate from the form's Role list, which lives in the OVN profile.
Do not conflate them.

## Evidence

**The evidence engine is shared, and lives in `Reference/TimeEvidence.md`.**
It owns the layer priority (session log, agent session window, artifact window, complexity
estimate), the open-session cap, deduplication of stale worktrees and stacked merges,
collaborative attribution, and the evidence-link proofing method. Never restate its rules in this skill.

Session logs for this skill are `{repo}/.local/ovn-log.yaml`, written by LogSession.
Use it at the end of each session: without it a report reconstructs hours from timestamps
and says so.

What stays OVN's own: grouping days into form submissions by (process, role), the
network's vocabulary from its profile, and the submission sheet's shape.

Submission sheets are artefacts and live in a `.local/` domain folder, never at the `.local/` root: `{repo}/.local/<domain>/ovn-contribution-{since}-{until}.md`, where `<domain>` is the existing `.local/` subfolder that fits it. When none fits, ask the user which domain; never create a folder of your own. The session log stays at `{repo}/.local/ovn-log.yaml`, a contract path.

## Filing

Reports are paste-ready by design. `SubmitContributions` can also drive a real
browser (your agent's browser tool) and file them, but only when explicitly asked, and it confirms each submission
individually before submitting. It never files on its own and never invents a value.

## Examples

```
/OVN LogSession nondominium "Implemented Lobby DNA and Sweettest suite" --hours 6 --type backend_development
/OVN LogSession nondominium "Reviewed PR #108 and fixed service layer wiring"
/OVN ContributionReport nondominium --since 2026-07-01
/OVN ContributionReport nondominium --since 2026-05-01 --until 2026-05-26
/OVN SubmitContributions nondominium --dry-run
/OVN SubmitContributions nondominium --only 1,3
```

## Boundaries

**Will:**
- Gather contribution evidence from session logs, agent session timestamps, and git
  history across a venture's repositories, including unmerged worktree branches.
- Report hours with their evidence grade, showing verified windows separately from
  estimates, and naming which layers of ground truth were missing.
- Group a period's work into the network's form submissions and attach a verified
  evidence link to each.
- Fill and submit the contribution form on explicit request, confirming each
  submission individually.

**Will Not:**
- Report an hours figure without saying how it was derived, or fold padding into a
  figure labelled verified.
- Count a session left open as time worked, or count the same work twice across a
  stale worktree and its merged squash.
- Claim a collaborator's commits as the affiliate's own.
- File any submission without per-submission confirmation, file one already stamped
  submitted, or invent a value the sheet does not contain.
- Emit an evidence link whose result set has not been checked.
