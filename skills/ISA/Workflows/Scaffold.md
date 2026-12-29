# Scaffold Workflow

Write a new ISA from a request, at a chosen depth, with every section that depth requires. Or, in ephemeral mode, extract one feature's slice of an existing ISA for parallel work.

## When to invoke

- "Write an ISA for: <request>" (depth defaults to E3 `advanced` when none is given)
- "Extract feature <name> as an ephemeral file from <master-isa-path>"

## Inputs

| Input | Required | Description |
|-------|----------|-------------|
| prompt | yes | The request, verbatim or distilled |
| depth | no | E1 to E5 (`standard` to `comprehensive`, see `SKILL.md` § Frontmatter); default E3 |
| project | no | A project root: the ISA goes to `<project-root>/ISA.md` (an existing one is extended, never overwritten) |
| level | no | `task` (default), `branch` or `project` |
| parent-isa | no | Path of the parent ISA; its Principles and Constraints are inherited (Step 4) |
| isa-id | no | Stable kebab slug; derived from the slug when absent |
| ephemeral_feature | no | Extract this feature's slice instead of writing a full ISA (see Ephemeral feature mode) |

## Output

The path of the written file:

- `<project-root>/ISA.md` when `project` is given or `level: project`;
- `<worktree-or-branch-root>/ISA.md` when `level: branch`;
- `.notes/work/<slug>/ISA.md` otherwise, `<slug>` being `YYYYMMDD-HHMMSS_kebab-description`;
- `.notes/work/<slug>/_ephemeral/<feature>.md` in ephemeral mode, next to the master's own task folder (for a project or branch ISA, `.notes/work/<isa-id>/_ephemeral/`).

## Procedure

### Step 1: Read an example

Read `Examples/canonical-isa.md` for the section headers and tone, and the example in `SKILL.md` § Examples closest to the work's depth and domain (`Examples/e1-minimal.md` for a small change).

### Step 2: Take the request apart

- Explicit wants: what was asked for.
- Explicit not-wants: what was ruled out. These go to Out of Scope.
- Implied not-wants: what the context rules out. Out of Scope too, marked as inferred.
- Constraints the domain imposes (runtime, platform, law, budget): Constraints.
- Principles the person or project holds (from the request, the README, CONTRIBUTING, a parent ISA): Principles.

When something that decides what done means is missing, ask before writing. Up to three questions, one at a time.

### Step 3: Write the frontmatter

Use the block in `SKILL.md` § Frontmatter: `phase: observe`, `progress: 0/<isc-count>`, `effort` from the depth, `effort_source: explicit` when the depth was given and `auto` when you chose it. Add `isa-id`, `level` and `parent-isa` when they apply.

### Step 4: Inherit from the parent (only with `parent-isa`)

1. Read the parent ISA.
2. Copy its `## Principles` and `## Constraints` items into the child's `## Constraints`, each prefixed `inherited:`.
3. Open the child's `## Constraints` with: `_Items marked inherited: come from <parent-isa-path> and cannot be removed._`
4. Add the child's own constraints below them.

### Step 5: Write the sections the depth requires

Follow `SKILL.md` § Required sections by depth. A project ISA is held to E3 at least. Write every required section with real content; leave out what is not required rather than writing it empty.

### Step 6: Split every ISC

Each ISC is one binary check (`SKILL.md` § Writing ISCs). Split on "and"/"with", on independent failure, on "all"/"every"/"complete", on a boundary crossing, and whenever no tool can be named to check it.

### Step 7: Add the guard ISCs

- At least one `Anti:` ISC: what must not happen.
- At least one `Antecedent:` ISC when the goal is experiential.

### Step 8: Check it

Run `Workflows/CheckCompleteness.md` on the new ISA at its depth and fill every hard gap before returning.

### Step 9: Return the path

Say where the file is, its depth and its ISC count.

## Ephemeral feature mode

1. Read the master ISA.
2. Find the feature in `## Features` whose `name` matches.
3. Write a file holding: the master's `## Vision` and `## Goal` (context, not to edit), the `## Constraints` relevant to the feature, the `## Criteria` ISCs listed in its `satisfies:` with their IDs unchanged, their `## Test Strategy` rows, any `## Decisions` naming those IDs, and an empty `## Verification`.
4. Open it with this marker line: `<!-- EPHEMERAL FEATURE FILE: derived from <master-isa-path>. Merge back with the ISA skill's Reconcile workflow. Do not edit the master from this file. -->`
5. Return its path.

## Failure modes

- **Depth too shallow for the work:** a request that is clearly E4 work asked at E1. Say so and propose the depth; the person decides.
- **A required section cannot be written yet:** ask (Interview) rather than invent.
- **ISC count under the floor:** keep splitting, or record the reason in `## Decisions`.
- **Ephemeral mode, an ID missing from the master:** stop and report it. That is an error in the master, not something to patch in the slice.
