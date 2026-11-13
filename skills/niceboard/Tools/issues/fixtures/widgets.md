---
template: issues
repo: acme/widgets
board: 4
parent: 42
lifecycle: project-management
---

# Project Management: the widget catalogue

The issues that build the catalogue the interfaces board settled, under the parent #42. Each issue implements one or more accepted contracts and is done when the test that contract names passes. Epics, order, kind and size are proposals: change any of them, and nothing is created until the plan is sent and its dry run passes.

```board-epics
- id: E1
  title: The catalogue schema
  why: One file says what a widget is. Everything else reads it, so it comes first.
- id: E2
  title: The catalogue service
  why: Every request reads and writes widgets through one service that checks the schema before it stores anything.
- id: E3
  title: Conformance checks
  why: The service is not done until its checks run and are themselves proved by mutation.
```

```board-issues
- id: WI1
  title: Widget schema and loader
  epic: E1
  kind: feature
  size: M
  depends_on: []
  body: |
    **Problem.** Widgets are described in three places that disagree on which fields are required.

    **Done looks like.** `schema/widget.schema.json` exists; `loadSchema(path)` returns a `Schema` or refuses the whole file at its first error. `schema.test.ts` passes, including one refusal per schema rule.

    **Out of scope.** The seed catalogue (WI2); serving anything (E2).
- id: WI2
  title: Seed catalogue from the schema
  epic: E1
  kind: migration
  size: S
  depends_on: [WI1]
  body: |
    **Problem.** The seed file predates the schema and carries fields it does not define.

    **Done looks like.** `seed/widgets.yaml` loads under the schema with no warning, and a test fails when a seed widget breaks it.
- id: WI3
  title: Read endpoint
  epic: E2
  kind: feature
  size: M
  depends_on: [WI1]
  body: |
    **Problem.** Clients read widgets straight from the store, so a schema change breaks them silently.

    **Done looks like.** `GET /widgets/:id` returns a widget shaped by the schema, and 404 for an unknown id.
- id: WI4
  title: Write endpoint with schema validation
  epic: E2
  kind: security
  size: L
  depends_on: [WI1, WI3]
  body: |
    **Problem.** Writes are stored as sent; a malformed widget reaches every reader.

    **Done looks like.** `PUT /widgets/:id` refuses a body the schema refuses, with the first error named, and never stores a partial widget.
- id: WI5
  title: Schema conformance check
  epic: E3
  kind: infra
  size: S
  depends_on: [WI1, WI2]
  body: |
    **Problem.** Nothing proves the seed and the schema stay in step.

    **Done looks like.** CI runs the schema check on every change to `schema/` or `seed/`.
- id: WI6
  title: Endpoint contract tests
  epic: E3
  kind: feature
  size: M
  depends_on: [WI4]
  body: |
    **Problem.** The endpoints are tested by hand.

    **Done looks like.** One test per documented response of both endpoints.
- id: WI7
  title: Mutation run over the checks
  epic: E3
  kind: research
  size: M
  depends_on: [WI4, WI5, WI6]
  body: |
    **Problem.** A check that passes when its guard is removed proves nothing.

    **Done looks like.** Removing each guard of WI4 turns at least one test red, recorded in the PR.
- id: WI8
  title: One list of writable fields
  epic: E2
  kind: design
  size: S
  depends_on: [WI2, WI4]
  body: |
    **Problem.** The writable fields are listed in the schema and again in the write endpoint; the two can drift.

    **Done looks like.** The endpoint reads its writable fields from the schema, and a test fails when they disagree.
```

```board-questions
- id: Q1
  q: The catalogue's public listing page has no contract yet. When?
  context: The interfaces stage settled the schema and both endpoints; the listing page is the half a visitor reads.
  options:
    - Add an issue now under E1, its contract written when it starts
    - Back to the interfaces board first, to settle its contract
    - Later, after the service works
  lean: 1
  why: Contracts first; the page is small, but what it shows and to whom is still unsettled.
```
