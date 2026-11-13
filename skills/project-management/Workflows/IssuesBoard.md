# IssuesBoard

Proposed issues are groomed on a board, not in a terminal. The Niceboard `issues` template (`niceboard/Tools/issues/`) turns one markdown source of epics, issues and open questions into a page where the reader marks each issue create, later or skip, rewrites what they want in their own words, and exports `plan.json`. This workflow files that plan on GitHub with `Tools/IssuesBoard.ts`.

## Done means

- Every issue the reader marked create or later exists on GitHub, with the plan's title and body, in its milestone, as a sub-issue of the plan's parent, on the board as Ready (create) or Backlog (later).

- Each body ends with a `Depends on #N` line for the issues it waits on, and every number in it names an issue that existed when the line was written.

- Nothing reached GitHub that the plan does not name, and nothing reached it before a dry run of the same bytes passed and the reader saw what it would write.

## The board

Build it from the source like any board: `bun niceboard/Tools/Board.ts <source>.md` writes the `.html` beside it. The source's frontmatter names `template: issues`, the `repo`, the project `board` number and the `parent` issue; its blocks are `board-epics`, `board-issues` and `board-questions` (format: `niceboard/Format.md`). `--check` validates without writing.

An issue body the reader did not rewrite opens with the repository's disclosure line, resolved at build time from `.local/state/disclosure.json` exactly as the PR board resolves it, and absent for a repository outside its scope. A body the reader rewrote carries none: it is their own text.

## Filing the plan

The plan comes from the reader. Never file a plan the board exported on your own initiative, and never edit one: a changed plan is a new plan, and it goes back to the reader.

```bash
bun Tools/IssuesBoard.ts apply <plan.json> --dry-run
```

The dry run reads GitHub (the repository, the parent issue, every milestone the plan names), prints each write a real run would make, and records the digest of the plan's bytes in `<plan.json>.dryrun.json`. It writes nothing to GitHub. Show its lines to the reader and wait for their go.

```bash
bun Tools/IssuesBoard.ts apply <plan.json>
```

The real run refuses without a dry run of these exact bytes. It files the issues in the plan's order, which is dependency order, and records each write in `<plan.json>.applied.json` the moment it lands.

The dry-run receipt guards against mistakes, not against anyone: it is a plain file beside the plan and can be written by hand. What it prevents is filing a plan nobody looked at, or one edited after it was looked at.

## What refuses

| Refusal | Why |
|---|---|
| a key the format does not define | the plan is the whole authority; an unknown field would be a write nobody reviewed |
| a dependency on an issue the plan does not file, or files later | its `Depends on` line could not name a real issue |
| a verdict other than create or later | skipped issues never reach the plan |
| an issue, filed now or later, that depends on a skipped one | the skipped issue is not in the plan, so its dependency cannot be named; the board flags the row before export, so settle it there |
| an id the board would refuse, or `reworded` that is not true or false | the plan did not come from the board as exported |
| a milestone the repository lacks, a missing or closed parent | caught by the dry run, before anything is written |
| no dry run, or a plan changed since its dry run | the reader approved other bytes |
| an `applied.json` from different bytes | a plan changed after it was partly filed is a new plan; move that file aside on purpose |

## A run cut short

Rerun the same command. `applied.json` holds every issue already filed, linked and given its status; the run picks up at the first step not recorded and never files an issue twice.

A create is recorded before it is sent, with no number. If `gh` fails or answers with something other than an issue URL, GitHub may still have filed it, so the rerun stops on that entry and names it. Look for the issue in the repository: set its number in `applied.json` if it is there, remove the entry if it is not, then run again.
