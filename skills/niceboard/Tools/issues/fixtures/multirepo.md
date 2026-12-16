---
template: issues
repo: acme/widgets
board: 4
parent: 42
---

# Release alpha 3: two repositories, one board

Each repository keeps its own issues; every issue lands on the one project board 4. An item with a `repo:` is filed, read and changed there.

```board-epics
- id: E1
  title: The catalogue and its kit
  why: The catalogue lives in widgets, the kit that draws it in gadgets.
```

```board-issues
- id: WI1
  title: Widget schema
  epic: E1
  kind: feature
  size: M
  milestone: v1
  depends_on: []
  body: |
    **Problem.** Widgets are described in three places.

    **Done looks like.** One schema file, one loader.
- id: GA1
  title: Gadget kit reads the schema
  epic: E1
  kind: design
  size: S
  repo: acme/gadgets
  milestone: g1
  depends_on: [WI1]
  body: |
    **Problem.** The kit hard-codes the widget fields.

    **Done looks like.** The kit draws whatever the schema says.
- id: WI2
  title: Catalogue page uses the kit
  epic: E1
  kind: feature
  size: S
  milestone: v1
  depends_on: [GA1]
  body: |
    **Problem.** The catalogue page draws its own cards.

    **Done looks like.** It renders through the kit.
```

```board-edits
- id: X-1
  issue: 5
  repo: acme/gadgets
  why: Issue 5 of the kit repository is the old kit task, not the widgets one with the same number.
  title: Kit task, renamed
  milestone: g1
- id: X-2
  issue: 5
  title: Widgets task, renamed
```
