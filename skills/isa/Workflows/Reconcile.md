# Reconcile Workflow

Merge an ephemeral feature file back into its master ISA, keyed on ISC IDs, and archive it. With `direction: up` (BubbleUp), carry a child ISA's verified criteria and evidence up to its parent. Both are mechanical: an ID matches or the merge stops.

## When to invoke

- A worker (another agent, session or branch) has finished the ISCs in an ephemeral feature file: "reconcile <ephemeral-path> into <master-path>".
- A child ISA's work has landed (its branch merged, for instance): "bubble up from <child-isa> to <parent-isa>".

## Inputs

| Input | Required | Description |
|-------|----------|-------------|
| ephemeral_path | for a merge | The feature file Scaffold's ephemeral mode wrote |
| master_path | for a merge | The master ISA it was extracted from |
| direction | no | Default `ephemeral-to-master`; `up` for BubbleUp |
| child_isa, parent_isa | for BubbleUp | The two ISAs |
| dry_run | no | Default false; true reports the plan without writing |

## Output

```yaml
status: applied | dry_run | aborted
ephemeral: <path>
master: <path>
applied:
  iscs_checked: [ISC-12, ISC-13, ISC-31]
  verification_added: 3
  decisions_added: 2
  changelog_added: 1
archived_to: .notes/work/<slug>/_ephemeral/.archive/<feature>-YYYY-MM-DD.md
warnings: []
errors:
  - isc: ISC-99
    reason: not in the master; a feature file cannot create IDs
```

## Procedure (feature file into master)

### Step 1: Read both files

The feature file must open with Scaffold's marker line (`<!-- EPHEMERAL FEATURE FILE: derived from … -->`). Without it, stop: Reconcile only merges files Scaffold extracted.

### Step 2: Plan the checkmarks

For each ISC in the feature file:

- `[x]` there and `[ ]` in the master: check it in the master.
- `[x]` in both, or `[ ]` in the feature file: nothing to do.
- An ID absent from the master, or renumbered: stop with an ID-stability error. The master owns the IDs.

### Step 3: Plan the entries

- **Verification:** every newly checked ISC brings its `## Verification` line from the feature file, quoted as it is. A checked ISC with no evidence is merged with a warning in the report.
- **Decisions:** appended to the master's, prefixed `[from <feature>]:`, timestamps kept.
- **Changelog:** new four-part entries appended, prefixed `[surfaced in <feature>]:`.

Each entry goes through `Workflows/Append.md`'s shape rules, so a malformed one is refused here as it would be there.

### Step 4: Update the master's frontmatter

Recompute `progress: M/N`, set `updated` to now. When every ISC is checked, move `phase` to `verify`; `complete` stays the author's call.

### Step 5: Apply, or stop at the plan

With `dry_run`, print the report and stop. Otherwise edit the master in this order: frontmatter, Criteria checkmarks, Verification, Decisions, Changelog.

### Step 6: Archive the feature file

Move it to `<its folder>/.archive/<feature>-YYYY-MM-DD.md`. Archives are kept.

### Step 7: Report

Print the YAML report.

## No conflicts, by design

An ID either exists in the master, and the merge is mechanical, or it does not, and the merge stops. If the worker needed to split ISC-7, that split is made in the master first, by hand, and the slice is re-extracted. If master and slice have drifted apart, stop and say so: re-extract, or carry the changes over by hand.

Running Reconcile twice on the same file changes nothing the second time.

## BubbleUp (`direction: up`)

Carries a child ISA's verified work into its parent: a branch ISA into its project ISA, for instance. No marker line is needed.

1. **Read both.** Stop if either is missing; never create the parent.
2. **Match.** For each `[x]` criterion of the child, look in the parent's `## Criteria` for the child's `isa-id` (a criterion that names it, such as `- [ ] ISC-14: login-rework (isa-id: login-rework) ships`). With no `isa-id`, match the child's `task` against the parent's `## Features` names, and say in the report that the fallback was used. No match: list it as unmatched, do not stop.
3. **Carry the evidence.** Each matched criterion's evidence from the child's `## Verification`, appended to the parent's, prefixed `[from <child isa-id>]:`.
4. **Apply.** Unless `dry_run`: check the matched parent criteria, append the evidence, update `progress` and `updated` in the parent.
5. **Report.**

```yaml
status: applied | dry_run | aborted
direction: up
child_isa: <path>
parent_isa: <path>
applied:
  criteria_matched: [ISC-14]
  verification_added: 1
  unmatched: [ISC-3]
errors: []
```

A parent criterion already checked is left alone, so BubbleUp is safe to run twice.
