# Seed Workflow

Draft a project ISA from an existing repository (its README, manifests, tests, recent commits and any spec-like documents) for a project that never had one. A draft, built only from what the repository says.

## When to invoke

- "Seed an ISA for <project-path>", or "draft an ISA from this repo".
- The first substantial piece of work on a project with no `<project-root>/ISA.md`.

## Inputs

| Input | Required | Description |
|-------|----------|-------------|
| project_path | yes | Repository root, where `ISA.md` will be written |
| name | no | Project name; default the folder name |
| depth | no | Default E3 `advanced`, the project minimum |
| dry_run | no | Default false; true prints the draft instead of writing it |

## Output

`<project_path>/ISA.md`, and this report:

```yaml
status: created | dry_run | exists
path: <project_path>/ISA.md
sources_consulted: [README.md, package.json, Cargo.toml, last 30 commits, docs/spec.md]
sections_drafted: [Problem, Vision, Out of Scope, Constraints, Goal, Criteria, Test Strategy, Features]
sections_skipped: [Principles, Changelog, Verification]
isc_count: 18
review_required: true
```

## Procedure

### Step 1: Never overwrite

If `<project_path>/ISA.md` exists, stop with `status: exists` and suggest Interview to deepen it.

### Step 2: Read the repository

In this order:

1. `README.md`: Vision, Goal, often Problem. Without a README, stop: Seed needs at least one prose source (suggest Scaffold from a description instead).
2. Manifests (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `flake.nix`): name, description, runtime and dependencies, for Constraints.
3. Build and deploy configuration (`tsconfig.json`, `vite.config.*`, `Dockerfile`, CI workflows, a Holochain `dna.yaml` or `happ.yaml`): more Constraints.
4. The last 30 commits (`git log --oneline -30`; for very large histories, the last 100 at most): what is being built now, for Features.
5. Spec-like documents (`docs/`, `documentation/`, `specs/`, `requirements/`, `PRD.md`, `SPEC.md`, `acceptance.*`): source material, cited in Decisions.
6. The top-level folder structure: candidate Features.

### Step 3: Draft each section from what was read

- **Problem:** the README's "why" or motivation; else what the intro says the project solves. One to three sentences.
- **Vision:** the README's pitch. If there is none, a stub: `<!-- TODO: what does success feel like for the people using this? -->`.
- **Out of Scope:** explicit "non-goals", "out of scope", "we don't" in the README or specs. If none, a TODO stub.
- **Constraints:** runtime, framework, deploy target and dependency rules found in the manifests and configuration.
- **Goal:** the deliverable in one to three sentences, or the README headline.
- **Criteria:** one or more ISCs per existing test or acceptance item, split to one check each. With no tests or acceptance file, six to ten conservative ISCs (build, type-check, test command, the README's main promises), and a Decision saying they were seeded from the README. Always at least one `Anti:` ISC from Out of Scope.
- **Test Strategy:** a row for every ISC with an obvious check (build, type-check, test command); `# TODO` for the rest.
- **Features:** one per top-level module or folder, confirmed against recent commits, with `satisfies:` and `depends_on:` where they can be inferred.
- **Decisions:** the sources cited, and: `Seed-generated draft. Run the Interview workflow to write Principles, refine Vision and Goal, and audit Criteria.`

Leave Principles, Changelog and Verification out: they are the author's to write.

### Step 4: Write the file

Frontmatter as in `SKILL.md` § Frontmatter, with `project: <name>`, `task: "Project ISA: <name>"`, `level: project`, `effort` from the depth, `effort_source: explicit`, `phase: observe`.

### Step 5: Ask for the review

Report `review_required: true`. The draft is not authoritative until its author has read it, ideally through Interview.

## What Seed does not do

- **Invent.** An empty README gives an empty Vision, not a made-up one.
- **Run CheckCompleteness to a pass.** A seeded draft is partial by design; its gaps are the author's to-do list.
- **Commit.** It writes the file; the author decides when it enters git.
