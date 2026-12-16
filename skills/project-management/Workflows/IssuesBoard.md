# IssuesBoard

Proposed issues are groomed on a board, not in a terminal. The Niceboard `issues` template (`niceboard/Tools/issues/`) turns one markdown source of epics, new issues, open questions and changes to what exists (existing issues, milestones, the project board) into a page where the reader marks each new issue create, later or skip and each change apply, later or skip, rewrites what they want in their own words, and exports `plan.json`. This workflow files that plan on GitHub with `Tools/IssuesBoard.ts`.

## Done means

- Every issue the reader marked create or later exists on GitHub, with the plan's title and body, in its milestone, assigned to the logins the plan names, as a sub-issue of the plan's parent, on the board as Ready (create) or Backlog (later).

- Each body ends with a `Depends on #N` line for the issues it waits on, and every number in it names an issue that existed when the line was written. A dependency in another repository reads `Depends on owner/name#N`.

- Every change to what exists the reader marked apply (a milestone renamed, an issue edited, commented, closed or transferred, an item added to the board, a field set, an item archived) is on GitHub as the plan states it, and each transferred issue's new number is recorded beside its old one.

- Nothing reached GitHub that the plan does not name, and nothing reached it before a dry run of the same bytes passed and the reader saw what it would write, every change as before and after.

- The board was a full ProjectManagement pass tied to the requirements and the architecture before it was handed over, as § A full pass lists, not only a list of new issues.

## The board

Build it from the source like any board: `bun niceboard/Tools/Board.ts <source>.md` writes the `.html` beside it. The source's frontmatter names `template: issues`, the `repo`, the project `board` number and the `parent` issue; its blocks are `board-epics`, `board-issues` and `board-questions`, and for changes to what exists `board-edits` (an existing issue), `board-milestones` (a milestone) and `board-project` (the project board) (format: `niceboard/Format.md` § The issues template). `--check` validates without writing.

A question the user answers through Send is settled in the source (`picked`, and `answer` for the user's words; `niceboard/Workflows/Live.md` § Folding a send), never answered by appending prose to its `context`.

A board that proposes changes to what exists carries them as `board-milestones`, `board-edits` and `board-project` items, never as question cards (format: `niceboard/Format.md` § The issues template).
The build reads their current state from GitHub with `gh` and caches it beside the page as `<page>.forge.json`; `--no-gh` builds offline from that cache and the page says so.

An issue body the reader did not rewrite opens with the repository's disclosure line, resolved at build time from `.local/state/disclosure.json` exactly as the PR board resolves it, and absent for a repository outside its scope. A body the reader rewrote carries none: it is their own text.

## A full pass

**An issues board is a full ProjectManagement pass tied to the requirements and the architecture, not only a list of new issues.**
Before it is handed over it carries, each as something the reader decides on the page, in the block that files it:

- The requirements the milestone must meet, each traced to the architecture decision and component it comes from and to the issue, new or existing, that carries it.
  A requirement no issue carries is a gap card: a `board-questions` card naming the requirement, with options such as filing an issue for it, moving it to a later milestone or dropping it.
  When the project has no requirements board, the requirements are measured from its docs, ADRs, issues and architecture board, and the page says so.

- A `board-edits` item for every open issue in scope that should change: a new title, the body text written out, labels, milestone, a transfer, or a close as done, or as superseded by a named issue (a `close` with its `close_comment`).
  An open issue in scope that should not change is named in the hero or its epic's `why`, with the reason.

- A `board-project` item for each change to the GitHub project board (an item to add, a field to set such as Status, an item to archive) and a `board-milestones` item for each milestone to rename or describe.

- A `board-questions` card for every judgement the author made while drafting: sizes, order, epic, what is in the milestone and what waits, labels, who does each step, including the reader's own gestures such as creating a repository or tagging a release.

- Every new issue's and every edit's text written out in the source, so the side panel the template opens on a row shows it whole and the reader can rewrite it there.

- **Every issue crystallises the stages before it, so it can be built without reopening them.**
  When the V ran requirements, architecture, interfaces or proofs boards before this one, each issue body carries, under its own headings: the falsifiable done checks; the architecture components and each ADR decision that binds it, quoted; every requirement it carries with its full statement; the interface contract written out (types, signatures, files, data shapes, invariants) in code blocks; each test and what it must assert; and the proof gate with who verifies it and on what evidence.
  A body that names a contract or a requirement only by its id or by a link is not done; where a stage has no contract for the issue, the body says so and names what is missing.

A card exists only where a real call exists; the board does not pad.
Cost of breaking it, from the night it was written: on 2026-11-15 the nixos-holochain v0.1.0 board shipped with sixteen new issues and three questions, and the user had to ask three times.
At 22:31 « Tu ne propose pas de modifications à faire sur les issues ? », at 22:33 « Le board est très mince et ne pose que les 3 questions » and at 22:34 « Ce board est sensé faire une passe complete de /ProjectManagement lié aux exigenceset à l'architecture. »
On 2026-11-28 the Herdr SoushUI tranche 1 board filed seventeen issues that named their files and tests but pointed at the accepted interfaces instead of carrying them, the night after requirements, architecture and interfaces boards were all settled.
At 02:22 the user: « Lors des phases de /ProjectManagement, les issues ne sont pas assez précise compte tennu qu'on venait de faire une passe d'architecture, dpecifications et interfaces. Le but de faire un /Niceboard de /ProjectManagement est de cristaliser les étapes précédentes du flow, tu as oublié !? », then at 02:23 « Règle cela dans le flow ! »

## Filing the plan

The plan comes from the reader. Never file a plan the board exported on your own initiative, and never edit one: a changed plan is a new plan, and it goes back to the reader.

```bash
bun Tools/IssuesBoard.ts apply <plan.json> --dry-run
```

The dry run reads GitHub (every repository the plan names, the parent issue, every milestone the plan names or changes, and for changes to what exists each issue an edit names, the repository's labels, each assignee (of an edit and of an issue still to be created), each transfer destination, and the project board's fields and items), prints each write a real run would make, and records the digest of the plan's bytes in `<plan.json>.dryrun.json`. It writes nothing to GitHub. Show its lines to the reader and wait for their go.

```bash
bun Tools/IssuesBoard.ts apply <plan.json>
```

The real run refuses without a dry run of these exact bytes. It files the issues in the plan's order, which is dependency order, and records each write in `<plan.json>.applied.json` the moment it lands.

## One plan, several repositories

An issue or an edit in the plan may carry its own `repo: owner/name` (the board writes it when the source's item names one); an item without it is in the plan's `repo`. The plan's `repo` stays the home of the parent issue, the milestone renames and the project changes, and its `board` stays the one project board: every issue, whatever its repository, is created in its own repository (`gh issue create --repo`) and added to that board by its own URL.

The dry run reads each repository the plan names: that it is reachable, its milestones (an item's milestone must exist in the item's own repository, which is where a plan built from one repository's milestones is caught), its labels for an edit's `labels_add`, each assignee against the repository the issue is in, and each edit's issue where the edit says it lives. Its lines name the repository of every item that is not the plan's.

## The apply order

A plan with changes to what exists applies them around the new issues, in this order:

1. Milestone renames and descriptions, so a new issue or an edit naming the new title finds it (one naming the old title is filed under the new one).
2. The new issues, as above, each created with its plan `assignees` (a login the repository cannot assign is refused by the dry run).
3. The edits to existing issues, in the plan's order: one `PATCH` for the issue itself (title, body, labels, assignees, milestone), then the comment, then the close with its reason and closing comment.
4. The project board: add an item, set its fields, archive it.
5. The transfers, last, because a transfer changes the issue's URL; the new repository, number and URL are recorded in `applied.json` and printed beside the old number.

The dry run reads the current state of everything the plan changes and prints each change as before and after: titles, the body as a line diff, labels, assignees, milestone, state, the project fields, and the full text of every comment it would post.
A body is computed from the body GitHub holds at apply time, by the board's own rule: a `replace` passage must occur exactly once, and one missing or found twice fails the dry run rather than being guessed at.
The receipt records what the reader saw of each edited issue and each changed milestone, and a real run refuses one that changed on GitHub since the dry run: its before is not the one approved.
The check holds for every step not yet done, so a rerun after a partial run is refused too; after each of its own writes the run records what it left, so its own edit is never mistaken for someone else's.
A close and a transfer read the issue again right before they are sent.
A project item is the plan's only when the board names its repository and it is the plan's, since a board spans repositories.
A dry run that finds a problem still prints every write it would make, then the problems, and records no receipt.

The dry-run receipt guards against mistakes, not against anyone: it is a plain file beside the plan and can be written by hand. What it prevents is filing a plan nobody looked at, or one edited after it was looked at.

## What refuses

| Refusal | Why |
|---|---|
| a key the format does not define | the plan is the whole authority; an unknown field would be a write nobody reviewed |
| a dependency on an issue the plan does not file, or files later | its `Depends on` line could not name a real issue |
| a verdict other than create or later | skipped issues never reach the plan |
| an issue, filed now or later, that depends on a skipped one | the skipped issue is not in the plan, so its dependency cannot be named; the board flags the row before export, so settle it there |
| an id the board would refuse, or `reworded` that is not true or false | the plan did not come from the board as exported |
| a milestone the item's own repository lacks (an item in another repository is not judged against the plan's), a repository this login cannot reach, a missing or closed parent | caught by the dry run, before anything is written |
| a `repo` that is not owner/name on an issue or an edit, two edits of one issue in one repository | the item would be filed or read somewhere nobody named |
| an edit of an issue that does not exist, a PR, or an issue already moved to another repository | the edit would land somewhere nobody reviewed |
| a `replace` passage missing from the body, or found more than once | the change cannot be placed without a guess |
| a label the repository lacks, an assignee who cannot be assigned, a transfer destination this login cannot reach, a close of an issue already closed | GitHub would refuse it halfway through the run |
| a project item set or archived that is not on the board and not added earlier in the plan, a field the board lacks, an option the field lacks, a field type apply does not write | the field write has nothing to land on |
| an edited issue that changed on GitHub since the dry run, checked at every step not yet done and read again right before a close or a transfer | the reader approved a different before; after a partial run, the run's own last write is the before it expects |
| a milestone whose title or description changed on GitHub since the dry run | its rename or description would overwrite words nobody reviewed |
| a dry-run receipt older than 24 hours | what GitHub holds has had a day to move; the refusal names the receipt's age |
| a repository segment starting with a hyphen, or `.` or `..` | it is no GitHub name, and a hyphen reads as a flag |
| no dry run, or a plan changed since its dry run | the reader approved other bytes |
| an `applied.json` from different bytes | a plan changed after it was partly filed is a new plan; move that file aside on purpose |

## A run cut short

Rerun the same command. `applied.json` holds every issue already filed, linked and given its status; the run picks up at the first step not recorded and never files an issue twice.

A comment, a close and a transfer are recorded the same way, before they are sent: a rerun stops on a comment or a transfer that was never confirmed rather than post or move it twice, and treats a close as done when GitHub shows the issue closed.
The project writes are idempotent and are simply sent again.
The issue `PATCH` and the milestone rename are not: each is recorded only once it has landed, so a run cut off between the two (the write landed, the record did not) leaves a rerun that finds the issue or the milestone changed since the dry run, and refuses it.
Check on GitHub whether the change landed as the plan states it, and take what is left back to the reader as a new plan without it.
**Never redo the dry run to get past that refusal:** the new dry run takes the landed change as its before, and a real run then applies it again on top, so an `append` lands a second time (a `replace` whose passage is already gone fails that dry run instead).

A create is recorded before it is sent, with no number. If `gh` fails or answers with something other than an issue URL, GitHub may still have filed it, so the rerun stops on that entry and names it. Look for the issue in the repository: set its number in `applied.json` if it is there, remove the entry if it is not, then run again.
