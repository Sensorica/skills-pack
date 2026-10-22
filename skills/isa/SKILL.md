---
name: isa
category: meta
description: "Owns the Ideal State Artifact (ISA): a single document that states what done means for any piece of work as testable claims, drives the build, and records the proof. Six workflows: Scaffold, Interview, CheckCompleteness, Reconcile (with BubbleUp), Seed, Append. USE WHEN ideal state, ISA, ISC, ideal state criteria, ideal state artifact, project specification, spec as testable claims, articulating done, acceptance criteria, scaffolding an ISA, checking ISA completeness, reconciling a feature file, seeding an ISA from an existing project. NOT FOR retrospective write-ups like postmortems."
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# ISA: Ideal State Artifact

An ISA is one markdown document that says what "done" means for a piece of work, as claims a tool can check. It serves five roles at once: it states the ideal state, it is the test harness, it drives the build, it is the done condition, and it is the record of what was decided and proven. The work can be a project, a feature, a branch, a spec, an essay or a decision; the shape is the same.

Each claim is an **ISC** (Ideal State Criterion): one line, one binary check, a stable ID. The work is finished when every ISC is checked off with evidence.

## Workflow Routing

Match the verb in the request to a workflow. When unsure, Scaffold for a new ISA, CheckCompleteness for an audit.

| Verb / Intent | Workflow | File |
|---------------|----------|------|
| "scaffold", "create", "write an ISA for this", "extract feature as ephemeral" | **Scaffold** | `Workflows/Scaffold.md` |
| "interview me", "fill in the ISA", "deepen", "ask me questions" | **Interview** | `Workflows/Interview.md` |
| "check", "audit", "is it complete?" | **CheckCompleteness** | `Workflows/CheckCompleteness.md` |
| "reconcile", "merge the feature file back" | **Reconcile** | `Workflows/Reconcile.md` |
| "bubble up", "propagate verification to the parent ISA" | **BubbleUp** | `Workflows/Reconcile.md` (with `direction: up`) |
| "seed", "draft an ISA from this repo" | **Seed** | `Workflows/Seed.md` |
| "append decision", "append changelog", "append verification" | **Append** | `Workflows/Append.md` |

When a workflow starts, say so in one line: `Running the **WorkflowName** workflow in the **ISA** skill...`

## Where ISAs live

| Level | Path | Use |
|---|---|---|
| Project | `<project-root>/ISA.md` | The long-lived record of a thing with its own identity: an app, a library, a venture's spec |
| Branch | `<worktree-or-branch-root>/ISA.md`, kept out of git or committed, as the project prefers | The work of one branch or pull request |
| Task | `.notes/work/<slug>/ISA.md` | A one-off piece of work; `<slug>` is `YYYYMMDD-HHMMSS_kebab-description` |

`.notes/` sits at the project root and is usually in `.gitignore`. Create the folder when the first task ISA is written.

## Frontmatter

```yaml
---
task: "eight word description of the work"
slug: YYYYMMDD-HHMMSS_kebab-description
project: <name>             # when the ISA belongs to a project
effort: standard | extended | advanced | deep | comprehensive
effort_source: auto | explicit
phase: observe | plan | execute | verify | learn | complete
progress: 0/<isc-count>
mode: interactive
started: <ISO-8601>
updated: <ISO-8601>
isa-id: <kebab-slug>        # optional: stable, never changed; how a parent ISA refers to this one
level: task | branch | project   # optional
parent-isa: <path>          # optional: the ISA this one rolls up into
---
```

**`effort`** is how deep the ISA goes, chosen from the size and risk of the work, and it decides which sections are required (next section). The five levels, shallow to deep, are also written E1 to E5:

| Level | Name | Typical work |
|---|---|---|
| E1 | `standard` | A small change you can describe in one sentence |
| E2 | `extended` | One feature in one area |
| E3 | `advanced` | A mid-size project, or anything experiential (writing, design) |
| E4 | `deep` | Cross-cutting work: a migration, a redesign, many teams' surfaces |
| E5 | `comprehensive` | Long-running or high-stakes work where being wrong is expensive |

**`phase`** is where the work stands. `observe`: understanding the request and writing the ISA. `plan`: splitting the work into features. `execute`: doing it. `verify`: proving each ISC. `learn`: recording what changed in your understanding. `complete`: every ISC checked with evidence. `progress` is checked ISCs over total.

## The twelve sections

An ISA has up to twelve sections, in this fixed order. A section that is not required and not yet written is left out; a section is never present and empty, except `## Verification` before the work reaches `verify`.

| # | Section | Holds | Written when |
|---|---------|-------|--------------|
| 1 | `## Problem` | What is broken or missing now that makes the work worth doing | observe |
| 2 | `## Vision` | What success feels like to the person it is for, in one to five sentences | observe |
| 3 | `## Out of Scope` | What this work deliberately does not include, in prose | observe |
| 4 | `## Principles` | Truths the work must respect whatever the implementation | observe |
| 5 | `## Constraints` | Immovable mandates that bound the solution | observe |
| 6 | `## Goal` | The verifiable done state, in one to three sentences | observe |
| 7 | `## Criteria` | The ISCs, one binary check each, including `Anti:` and `Antecedent:` ISCs | observe, refined while executing |
| 8 | `## Test Strategy` | Per ISC: `isc`, `type`, `check`, `threshold`, `tool` | observe or plan |
| 9 | `## Features` | Work breakdown: `name`, `description`, `satisfies: [ISC-N…]`, `depends_on: [feature…]`, `parallelizable` | plan |
| 10 | `## Decisions` | Dated decision log, dead ends included; `refined:` marks a change to the Goal or the ISC set | any time |
| 11 | `## Changelog` | How understanding changed: conjectured, refuted by, learned, criterion now | learn |
| 12 | `## Verification` | Evidence for each checked ISC: quoted command output, file content, a screenshot path | verify |

### Required sections by depth

| Depth | Required sections |
|------|-------------------|
| E1 `standard` | Goal, Criteria |
| E2 `extended` | Problem, Goal, Criteria, Test Strategy |
| E3 `advanced` | Problem, Vision, Out of Scope, Constraints, Goal, Criteria, Features, Test Strategy |
| E4 `deep` | All twelve |
| E5 `comprehensive` | All twelve, and the Interview workflow run before execution starts |

A project ISA (`<project-root>/ISA.md`) is held to at least E3, whatever the depth of the task in hand: one quick task must not thin the project's long-lived record.

**ISC count floors** (soft, so a smaller count is recorded in Decisions rather than padded): E2 ≥ 16, E3 ≥ 32, E4 ≥ 128, E5 ≥ 256.

## Writing ISCs

```
- [ ] ISC-1: `dump.ts --no-color | rg -c $'\x1b\['` returns 0
- [ ] ISC-2: Anti: `dump.ts --no-color` writes nothing new to stderr
- [ ] ISC-3: Antecedent: the opening paragraph states the thesis in one sentence
```

- **One binary check per ISC.** Split an ISC when it joins two things with "and" or "with", when one part can pass while the other fails, when it says "all", "every" or "complete" (enumerate instead), when it crosses a boundary (UI, API, data, logic), or when you cannot name the tool that would check it.
- **At least one `Anti:` ISC**, at every depth: what must not happen. Anti-criteria come from Out of Scope, Constraints and the regressions you fear.
- **At least one `Antecedent:` ISC when the goal is experiential** (writing, design, music, anything that has to land): a precondition that reliably produces the experience.
- **IDs never change.** When ISC-7 splits, it stays as the parent and the children are ISC-7.1, ISC-7.2. A dropped ISC leaves a tombstone: `- [ ] ISC-7: [DROPPED, see Decisions YYYY-MM-DD]`. Decisions, Changelog, Verification and Reconcile all refer to IDs, so renumbering silently breaks them.

### Principles, Constraints, Out of Scope, Anti-criteria

| Guardrail | Binds | Example | Lives in |
|-----------|-------|---------|----------|
| Principles | the thinking | "User-facing systems favour responsiveness." | `## Principles` |
| Constraints | the solution space | "No home-made cryptography: OAuth through standard libraries only." | `## Constraints` |
| Out of Scope | the vision | "Native mobile apps are not part of v1." | `## Out of Scope` |
| Anti-criteria | the test surface | "Anti: /admin returns 200 in the v1 build." | `## Criteria` |

The first three are stated by the author; Anti-criteria are how they become checkable.

## Feature files for parallel work

When one feature is worked in a separate context (another agent, another session, a parallel branch), Scaffold's ephemeral mode extracts a slice of the master ISA into `.notes/work/<slug>/_ephemeral/<feature>.md`: the Vision and Goal as context, the relevant Constraints, the ISCs in the feature's `satisfies:` list with their IDs, their Test Strategy rows and an empty Verification section. The worker checks ISCs off in that file; Reconcile merges the checkmarks, evidence and decisions back into the master and archives the slice. **The feature file is a derived view: never the source of truth, never used to edit the master by hand.**

## ISAs that roll up

ISAs nest: a task or branch ISA can name a project ISA as its `parent-isa`. Scaffold copies the parent's Principles and Constraints into the child's Constraints, marked `inherited:`; the child may add its own but not remove those. When the child's work lands (its branch merges, for instance), Reconcile's BubbleUp mode marks the parent's matching criteria and copies the evidence up.

## Gotchas

- **Write the ISA with your editing tools, one section at a time**, and re-read it before changing a section; a whole-file rewrite from memory drops entries.
- **Never renumber ISCs** (see Writing ISCs). This is the failure that looks like "the worker's checkmarks did not land in the master".
- **The Changelog entry has four parts or it is a Decision.** `conjectured`, `refuted by`, `learned`, `criterion now`, in that order; the Append workflow refuses a partial one.
- **Verification quotes evidence, it does not describe it.** "Tests pass" is not evidence; the command and its output line are.
- **Empty sections never appear.** Leave out what is not required yet; CheckCompleteness reports `present`, `thin`, `missing` or `empty`.

## Examples

`Examples/` holds twelve complete ISAs across depths and domains. Read `Examples/canonical-isa.md` first, then copy the section headers of the example closest to your work.

| File | Depth | Domain | What it shows |
|------|-------|--------|---------------|
| `Examples/canonical-isa.md` | E5 | marketplace | **BeanLine**, a peer-to-peer coffee marketplace: all twelve sections, real Decisions, a four-part Changelog. Read first. |
| `Examples/e1-minimal.md` | E1 | code | A `--no-color` flag: Goal and four ISCs, the smallest useful ISA |
| `Examples/e2-backup-verify.md` | E2 | code | SHA-256 verification for a backup CLI, 18 ISCs |
| `Examples/e2-rotate-credential.md` | E2 | ops | Rotating a production deploy credential, 16 ISCs |
| `Examples/e3-project.md` | E3 | code | An arXiv metadata extractor CLI, eight sections |
| `Examples/e3-essay.md` | E3 | writing | A 1500-word essay: antecedents and post-publication checks |
| `Examples/e3-help-redesign.md` | E3 | design | Redesigning a CLI's `--help` for first-time readers |
| `Examples/e4-api-migration.md` | E4 | code | REST to GraphQL with six months of backwards compatibility, 73 ISCs |
| `Examples/e4-brand-identity.md` | E4 | design | **Cardinal**, a brand identity: 56 ISCs, six antecedents |
| `Examples/e5-desktop-app.md` | E5 | code | **WattWatch**, a home-energy desktop app, with a populated Changelog |
| `Examples/e5-album.md` | E5 | music | **Mariner Frequencies**, a 12-track album over six months |
| `Examples/e5-enterprise.md` | E5 | enterprise | **Beacon Health Alliance**, a compliant multi-region patient portal, 68 ISCs |
