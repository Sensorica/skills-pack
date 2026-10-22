# CheckCompleteness Workflow

Score an ISA against the sections its depth requires and the quality of its ISCs, and return a pass or fail with every gap named.

## When to invoke

- At the end of Scaffold and Interview (they call it).
- Before moving an ISA to `phase: verify` or `phase: complete`, to confirm structural edits left it whole.
- "Check <isa-path>", "is this ISA complete?", optionally "at depth E4".

## Inputs

| Input | Required | Description |
|-------|----------|-------------|
| isa_path | yes | The ISA to score |
| depth | no | E1 to E5; default the ISA's own `effort` |
| strict | no | Default true. False turns hard gaps into warnings (used mid-interview) |

## Output

```yaml
status: pass | fail
depth: E4
depth_override: null            # "project ISA held to E3" when it applied
required_sections:
  Problem: present
  Vision: present
  Out of Scope: missing
  Principles: thin              # one sentence or fewer
  Constraints: present
  Goal: present
  Criteria: present
  Test Strategy: present
  Features: present
  Decisions: present
  Changelog: missing
  Verification: empty           # acceptable before phase: verify
gaps:
  - section: Out of Scope
    severity: hard
    reason: required at E4, missing
  - section: Principles
    severity: hard
    reason: thin, one bullet
isc_quality:
  total: 24
  floor: 128
  under_floor: true
  granularity_violations: 0
  anti_criteria: 2
  antecedent_present: true
  id_stability_violations: 0
```

## Procedure

### Step 1: Read the ISA

Parse the frontmatter and the section headers. A missing or malformed frontmatter stops the check with an error naming what is wrong.

### Step 2: Settle the depth

Use the `depth` input, else the ISA's `effort` (`standard` E1, `extended` E2, `advanced` E3, `deep` E4, `comprehensive` E5). A project ISA (`<project-root>/ISA.md`, or `level: project`) is scored at E3 at least; report that in `depth_override`.

### Step 3: Classify each required section

Required sections come from `SKILL.md` § Required sections by depth.

| Classification | Test |
|----------------|------|
| `present` | Header exists and the body has at least two sentences or three bullets |
| `thin` | Header exists, body is one sentence or two bullets at most |
| `missing` | No header |
| `empty` | Header with nothing under it; acceptable only for `Verification` before `phase: verify` |

### Step 4: Audit the ISCs

- **Granularity:** each ISC is one binary check, with a tool you can name. A compound "and"/"with" criterion fails.
- **Floor:** at E2 and deeper, the count meets the floor (E2 ≥ 16, E3 ≥ 32, E4 ≥ 128, E5 ≥ 256). Under it is a soft gap.
- **Anti-criteria:** at least one `Anti:` ISC.
- **Antecedent:** at least one `Antecedent:` ISC when the goal is experiential.
- **ID stability:** unique IDs, no renumbering gaps; tombstones (`ISC-7: [DROPPED, see Decisions 2026-04-15]`) and child IDs (`ISC-7.1`) are valid.
- **E5 only:** the `## Decisions` section records an Interview run before `phase: execute`.

### Step 5: Report

Emit the YAML above. `status: pass` only with zero hard gaps; `strict: false` reports hard gaps as warnings.

### Step 6: Hold the finish line

While hard gaps remain, the ISA does not move to `phase: complete`. Say which gaps block it.

## Severity

| Gap | E1 | E2 | E3 | E4 | E5 |
|-----|----|----|----|----|----|
| Goal missing | hard | hard | hard | hard | hard |
| Criteria missing | hard | hard | hard | hard | hard |
| Problem missing | | hard | hard | hard | hard |
| Test Strategy missing | | hard | hard | hard | hard |
| Vision missing | | | hard | hard | hard |
| Out of Scope missing | | | hard | hard | hard |
| Constraints missing | | | hard | hard | hard |
| Features missing | | | hard | hard | hard |
| Principles missing | | | | hard | hard |
| Decisions missing | | | | hard | hard |
| Changelog missing | | | | hard | hard |
| No Interview before execution | | | | | hard |
| No anti-criterion | hard | hard | hard | hard | hard |
| No antecedent (experiential goal) | hard | hard | hard | hard | hard |
| ID-stability violation | hard | hard | hard | hard | hard |
| Granularity violation | hard | hard | hard | hard | hard |
| ISC count under floor | | soft | soft | soft | soft |

## Failure modes

- **ISC lines that do not parse:** count zero ISCs and report the parse error with the line.
- **A seeded draft** (Seed's output) fails deeper checks by design; score it at E3 and treat the gaps as the to-do list.
