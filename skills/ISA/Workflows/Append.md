# Append Workflow

The one writer for an ISA's three append-only sections: `## Decisions`, `## Changelog` and `## Verification`. It owns the shape of each entry so they stay comparable across ISAs and projects.

## When to invoke

- A decision worth remembering was made: "append decision to <isa-path>: <text>".
- Understanding changed: "append changelog to <isa-path>: <conjectured> / <refuted by> / <learned> / <criterion now>".
- An ISC was checked: "append verification to <isa-path>: ISC-N <evidence>".
- Reconcile, for every entry it merges.

## Entry types

### Decision

```
- YYYY-MM-DD HH:MM: <decision>
- YYYY-MM-DD HH:MM: refined: <what changed in the Goal or the ISC set, and why>
- YYYY-MM-DD HH:MM: ❌ DEAD END: tried <X>, failed because <Y> (do not retry)
```

Inputs: `text` (required), `kind` (`decision`, `refined` or `dead-end`; default `decision`).

### Changelog

How understanding changed, in four parts:

```
- YYYY-MM-DD | conjectured: <what we believed>
  refuted by: <the evidence that broke it>
  learned: <what the evidence taught>
  criterion now: <the ISC added, changed or dropped as a result>
```

All four parts are required. With one missing it is a Decision, not a Changelog entry: refuse, and say which part is missing.

### Verification

```
- ISC-N: <probe type>: <evidence, quoted from the tool output or the file>
```

Inputs: `isc_id` (must exist in `## Criteria`), `probe_type` (command, test, file, screenshot, review…), `evidence` (verbatim, never a summary like "tests pass").

## Procedure

### Step 1: Find the section

Read the ISA. If the target section is missing, create it in its place in the fixed order (`SKILL.md` § The twelve sections): Decisions after Features, Changelog after Decisions, Verification last.

### Step 2: Check the shape

| Type | Refuse when |
|------|-------------|
| Decision | the text is empty |
| Changelog | any of the four parts is missing |
| Verification | the ISC is not in `## Criteria`, or the evidence is empty |

A refused entry is not written; say what is missing.

### Step 3: Append

Add the entry at the end of its section, in the shape above, and set `updated` in the frontmatter.

### Step 4: Check the ISC (Verification only)

When the ISC was `[ ]`, check it in `## Criteria` and recompute `progress: M/N`.

### Step 5: Return

Print the appended text and the path.

## Failure modes

- **Two writers at once:** Append reads, then writes. Serialize structural edits to one ISA; a second writer may insert at a stale position.
- **A malformed file** where the section's position is ambiguous: stop and report the structure problem instead of guessing.
