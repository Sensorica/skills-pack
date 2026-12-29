# Board Convention

How every GitHub project board is set up, so the next one is right from the start. `Tools/BoardConvention.ts` applies the API-settable part idempotently and prints the rest as a checklist.

The convention is sized for volunteer projects of one or two people. It is a trimmed version of the Holochain core team's board (org project 11, one project across 11 repos, 1711 items), which carries more states and fields because it has a sprinting team behind it.

## Status

Six options, in this column order, each with its description set on the option itself so the board explains itself on hover.

| Option | Color | Description |
|---|---|---|
| Backlog | GRAY | Planned for a later milestone, or waiting on other work |
| Needs decision | PURPLE | Waiting on a maintainer decision; the issue says which question |
| Ready | BLUE | Scoped and ready to pick up in the current milestone |
| In Progress | YELLOW | Actively being worked on |
| In Review | ORANGE | A pull request is open and waiting for review |
| Done | GREEN | Merged or closed |

**Needs decision** is the one state the workflows lean on. An item waiting on the user goes there, and the issue carries a comment naming the question to answer. It replaces Holochain's three waiting states (Awaiting stakeholder pull, Awaiting clarification, Ready for refinement), which only pay off when a product owner and a team are passing items back and forth.

**In Review** means an open PR exists for the item. BoardSync proposes it for `work-in-flight` issues with an open PR.

Legacy names are renamed in place, keeping the option id, so no item loses its value: `Todo` and `To do` become Ready, `Blocked` and `Awaiting clarification` become Needs decision, `Review` and `In PR` become In Review. Any other option is kept with its id and reported; delete it by hand once no item uses it.

## Epic

A single-select field named `Epic`, one option per theme, each with a one-line description of what the theme covers. Themes are per project and live in the board config (see below). Six to ten themes is the useful range: fewer and the grouping says nothing, more and it becomes a label set.

Holochain also has an `Epic: Epic` option marking the epic issues themselves. We skip it: GitHub's sub-issues and the `Parent issue` field already carry that relation.

## Milestones instead of Roadmap

Release targets are repository milestones, not a project field. Milestones carry a due date and a description, show on the issue itself, and work outside the project. Holochain keeps a separate Roadmap single-select because one project spans eleven repos, each with its own milestones; add one only when a board spans several repos whose releases move together.

## Views

| View | Layout | Filter | Set by API | Set in the UI |
|---|---|---|---|---|
| Backlog | Table | `-status:Done` | name, layout, filter | nothing |
| Board | Board | none (all columns) | name, layout | column field Status (the default) |
| Release | Table | `-status:Done` | name, layout, filter | group by Milestone |
| Epics | Table | `is:open -no:epic` | name, layout, filter | group by Epic, slice by Milestone |
| Decisions | Table | `status:"Needs decision"` | name, layout, filter | nothing |
| Agent work | Table | `label:agent` | name, layout, filter | nothing; private-profile boards only |

The Epics view with the left **Slice by** panel on Milestone is the one the user likes most: pick a milestone on the left, see its work grouped by theme on the right.

GitHub's default `View 1` is renamed to Backlog rather than left beside it. Views outside the convention are left alone and reported.

## When to add more

- **Estimate** (number field): when two or more people plan a milestone together and need to know whether it fits. Set `"estimate": true` in the config. One volunteer does not need it; the milestone date is the estimate.
- **Iteration** (weekly or two-weekly) and a **Burndown** view grouped by it: only when there is a cadence someone actually holds, meaning a recurring planning meeting that commits to a slice of work. Without that the iteration field is a calendar nobody reads. Create it in the UI; the tool does not manage iterations.
- **Roadmap layout**: only once there is a date or iteration field. A `ROADMAP_LAYOUT` view with no dates has nothing to draw.
- **Spike Days** or similar: no. Put the timebox in the issue body.

## What the API can set, and what the user clicks

The API sets fields, options and view name, layout and filter. It cannot group, slice or sort a view. `createProjectV2View` accepts only name and layout (plus `visibleFieldIds`), so a filter needs a follow-up `updateProjectV2View`; `updateProjectV2View` accepts name, layout, filter and `visibleFieldIds`, nothing else.

Grouping, slicing and sorting are UI steps. The URL-param trick shortens grouping:

```
https://github.com/orgs/<org>/projects/<n>/views/<view>?groupedBy%5BcolumnId%5D=<key>
```

`<key>` is the field's `databaseId` for a custom field (Epic on project 4 is `417551085`), or the built-in name, such as `Milestone`. The URL previews the grouping; then the view menu, then **Save view** persists it. Browser automation did not persist the save on 2026-09-27, so this stays a step the user does by hand. The tool prints each such step with its ready-made URL, and stops printing a grouping step once the API reads the grouping back as saved. Slicing cannot be read back, so its step is always printed; confirm it by eye.

## API gotchas (verified)

- **Options are wiped unless ids are passed.** `updateProjectV2Field` with `singleSelectOptions` replaces the whole list. Pass each existing option's `id` (`ProjectV2SingleSelectFieldOptionInput` has `id`, `name`, `color`, `description`), or every item's value on that field is lost. The tool always does.
- **`createProjectV2View` takes no filter.** Create, then `updateProjectV2View` with the filter.
- **`gh pr edit --milestone` fails in orgs** with a Projects-classic deprecation error. Use `gh api -X PATCH repos/<o>/<r>/issues/<n> -F milestone=<number>`, which works for PRs too.
- **`deleteProjectV2View`'s payload has no `deletedViewId`.** Select `clientMutationId`.
- **Project workflows are FORBIDDEN** to query on an org you are not a member of. Read another team's board from its views and fields only.
- **`gh project item-add` and `item-edit`** need the project node id and the field and option ids, from `gh project field-list <n> --owner <o> --format json`.
- **GraphQL introspection is capped** at two uses of each introspection field per query; split schema checks into several queries.

## Applying it

Each board gets a config file, kept wherever suits the project (for example `.local/boards/<project>.json`) and passed to the tool with `--config`:

```json
{ "owner": "my-org", "number": 4,
  "epics": [{ "name": "Core", "color": "BLUE", "description": "The core module" }],
  "estimate": false }
```

```bash
T=Tools/BoardConvention.ts
bun $T apply --config <config.json> --dry-run   # plan only: mutations, UI checklist, notes
bun $T apply --config <config.json>             # execute, then re-plan to prove zero remain
bun $T snapshot --owner <login> --number <n>    # raw fields and views, read-only
```

Always run `--dry-run` first and show the user the plan. A live apply is a mutation on a shared board and follows the same approval stop as BoardSync. The tool keeps every option id, never deletes an option, field or view, and exits 2 if the post-apply re-plan still finds work.

For a new board: create the project in the UI (or `gh project create`), link its repos, write the config, dry-run, apply on approval, then do the printed UI steps.

