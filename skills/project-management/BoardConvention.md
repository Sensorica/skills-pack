# Board Convention

How every GitHub project board is set up, so the next one is right from the start. `Tools/BoardConvention.ts` applies the API-settable part idempotently and prints the rest as a checklist.
The the agent board (user project 7) settled the Priority, label, epic, dependency and milestone practices on 2026-11-23, and they hold for every board.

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

## Priority

A single-select field named `Priority`, four options in rank order, each with its description set on the option.
Priority is a field and never a label: a label cannot be sorted, filtered by rank on a view, or changed without touching the issue.

| Option | Color | Description |
|---|---|---|
| P0 | RED | Broken now: blocks daily use or the merge gate |
| P1 | ORANGE | Next up |
| P2 | YELLOW | Later |
| P3 | GRAY | Someday, or an idea |

P0 means something is broken today, not something important.
An important piece of work that is not on fire is P1.
P3 is where an idea waits until someone decides it is worth a place on the board.

The tool manages Priority on every board, the way it manages Epic.
It creates the field when it is missing, passes every existing option id on an update so no item loses its value, and sets the colors and descriptions.
A config may name its own list with `"priorities": [{ "name", "color", "description" }]`, or opt out with `"priorities": false`.
A board that took Priority by hand with default gray, description-less options (the agent did) gets the colors and descriptions on the next apply, with the ids unchanged.

## Labels

Labels carry two axes: the type of the work and the technology it touches.
A label is never a theme.
Themes live in the Epic field, and a second place that says the same thing only drifts.

**Type.**
The type labels are `bug`, `enhancement`, `documentation`, `chore` and `epic`.
On a board whose repo is worked with an agent, three workflow labels join them: `agent` (work drafted and tracked by the assistant, and the filter of the Agent work view), `pre-approved` (approved by the user, still open to the user's revision) and `demo:hold` (the user stops the assistant from merging this PR; only the user removes it).

**Technology.**
A technology label names the stack an item works on, and it is a closed list that only the user's decision extends.
The list starts with `herdr` (Herdr App: mods, layouts, herdr-core) and `gpui` (GPUI and gpui-kit, the native UI).
An item gets one when it plainly works on that technology, read from its title, body and changed paths, never guessed.
A technology label sits beside the type label, so a `bug` in the Herdr App carries `bug` and `herdr`.

**Area labels still do not exist.**
The Epic field carries the area, so a label for it would be a second place saying the same thing.
A technology is not an area: it cuts across themes, which is why it earns a label and a theme does not.
Priority is a field, not a label (see Priority).

**Decision record.**
the user, 2026-11-30 23:19, answering a decision card: « C. Labels herdr and gpui as a second axis, « technologie »: the convention is amended through a PR. Ok. »
The labels `herdr` (#2E6B5E) and `gpui` (#8A5A2B) exist on owner/repo since that decision.

GitHub's default newcomer labels (`duplicate`, `good first issue`, `help wanted`, `invalid`, `question`, `wontfix`) are deleted on a solo private repo.
They invite contributors who are not coming, and each one is a label the filters have to step around.
A public repo that wants contributors keeps the ones it actually uses.

## Epic

A single-select field named `Epic`, one option per theme, each with a one-line description of what the theme covers. Themes are per project and live in the board config (see below). Six to ten themes is the useful range: fewer and the grouping says nothing, more and it becomes a label set.

An epic lives in two places at once, and both are kept.
The Epic field option groups the board.
An issue titled `Epic: <name>`, carrying the `epic` label, holds the theme's goal, and its members are its native sub-issues, as R&O does.
The field answers "what area is this item in" on a view, the issue answers "what is this theme for and how far along is it" in the repo, and GitHub's sub-issue progress bar does the counting.
A member is added to its epic issue as a sub-issue, never listed in a task list of links.

The epic issue and the field option share a name, so the option's description can point at the issue number, as the the agent board's options do (`(#104)`).

**Epic links are bidirectional, and checked.**
Four places say which epic a member belongs to, and all four must agree:

1. The member is a native sub-issue of its `Epic: <name>` issue, so GitHub shows the parent on the child and the children on the parent.
2. The epic issue's body keeps a `## Members` list of its sub-issues, one `#N` per line.
3. Each member's body carries one `Epic: #N` line under `## Related`.
4. The board's Epic field holds the epic's name.

Each place alone is a half-link that rots: a sub-issue nobody lists, a list entry nobody linked, a field set by hand and never moved with the parent.
Writing both directions is what lets the maintainer of an epic read its state from either end.
`Tools/EpicLinks.ts check` reads the four from the forge and reports every disagreement: a missing sub-issue link, a member not listed, a missing or wrong `Epic:` line, a field that differs from the parent, a board Epic value with no `Epic: <name>` issue behind it, and an `Epic:` issue missing the `epic` label.
It reads open and closed issues, and it prints what it read (epics, listed members, items carrying an Epic value) before any verdict, so an empty check reads as empty.
An epic issue's title is the field option's name, so the two can be matched.
The Maintain workflow runs it and reports each finding as drift.

## One board per project

Each project has its own dedicated board following this convention, linked to the repos it tracks.
A personal cross-project board is a different thing: it holds only what has been pulled into the week, one item at a time, and is not a second copy of every project's backlog.
The week is planned elsewhere, and the personal board is where that plan lands.

## Milestones instead of Roadmap

A solo project with no public release yet has no milestones: they wait for the first public release, because until then a milestone is a date nobody holds anyone to.
When the first release is planned, its milestone is created and the Release view starts to mean something.

Release targets are repository milestones, not a project field. Milestones carry a due date and a description, show on the issue itself, and work outside the project. Holochain keeps a separate Roadmap single-select because one project spans eleven repos, each with its own milestones; add one only when a board spans several repos whose releases move together.

**A milestone description is one evergreen paragraph: what the release is for, the areas it covers, in words that stay true until it closes.** Never dates, never who does what, never open decisions, never issue numbers or counts: the due date, the assignees and the issues already show on the milestone, and a description that repeats them is stale within days. No AI disclosure line either; it is project metadata, not an analysis.
Bad: the R&O alpha 3 milestone on 2026-11-24, first an issue-by-issue inventory with drop counts, then two lines naming who takes which area and the meeting that settles the name. the user: « trop détaillé », then « Il faut que ce soit evergreen ! Genre, un paragraph evergreen ».
Correct: "The release that opens Requests and Offers to new members safely: onboarding into a network (creating it, joining it, invitations and the community membrane) and the stewarding that keeps it healthy (flags, cases, suspensions and the steward role). It also carries the follow-ups of the hREA exchange and of conversations, accessibility and design-system work, and platform upgrades."

## Dependencies and pull requests

A dependency between issues is a native GitHub "blocked by" relation, set on the issue (Relationships in the issue sidebar).
It is never prose ("depends on #12") and never a label, because only the native relation shows a blocked marker on the board and clears itself when the blocker closes.

Every pull request names the issues it closes with a closing keyword in its body, one per issue: `Closes #12`.
That is what moves the item to Done on merge and keeps the board and the repo agreeing without anyone moving a card.
A PR that only relates to an issue says `Refs #12`, which closes nothing.

Whenever a pull request depends on another open one, it is stacked: each PR targets the branch of the one below it, and the lower PR's commits are never replayed by hand.
The stack is native where the client offers one (GitHub `gh stack`, see `../git/Workflows/Stack.md`) and a manual chain where it does not.
Stacking is a default of the work, not a favour to a reviewer: when a change builds on an open PR, or splitting a branch would make each piece easier to review, it is stacked without being asked.

The rule is the native mechanism where one exists, and prose only where none does.

| Practice | GitHub |
|---|---|
| Dependency | Native "blocked by" relation |
| Closing keyword | `Closes #N` in the PR body |
| Epic members | Native sub-issues of the `Epic: <name>` issue, plus `## Members` |
| Stacked changes | Native: `gh stack`, see `../git/Workflows/Stack.md` |

Where a forge has no native epic, the epic issue keeps its `## Members` list and each member keeps its `Epic: #N` line, so the link still reads from both ends.
`Tools/EpicLinks.ts` checks the four-way agreement.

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

`priorities` is optional too: absent, the default P0 to P3 is managed; a list replaces it; `false` leaves the field alone.

```bash
T=Tools/BoardConvention.ts
bun $T apply --config <config.json> --dry-run   # plan only: mutations, UI checklist, notes
bun $T apply --config <config.json>             # execute, then re-plan to prove zero remain
bun $T snapshot --owner <login> --number <n>    # raw fields and views, read-only
```

Always run `--dry-run` first and show the user the plan. A live apply is a mutation on a shared board and follows the same approval stop as BoardSync. The tool keeps every option id, never deletes an option, field or view, and exits 2 if the post-apply re-plan still finds work.

For a new board: create the project in the UI (or `gh project create`), link its repos, write the config, dry-run, apply on approval, then do the printed UI steps.

