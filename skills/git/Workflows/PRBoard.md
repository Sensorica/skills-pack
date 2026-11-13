# PRBoard Workflow

Turn a pull request into a board compiled by the Niceboard skill: one markdown source, built into a sketch board with stickies, decision cards, diagrams and a "copy my answers" export, plus the plain reference page.

A PR board is **optional, always**. It is offered, never imposed: the user wants to test it, fine-tune it and adopt it themselves first. No step of `PR.md` or `PRReview.md` may require one, and a run that declines the offer loses nothing.

The compiler is `bun ../../niceboard/Tools/Board.ts <source.md> --out <page.html> [--theme <css>]`. The source format is `niceboard/Format.md`: read it before writing a source, since a malformed block fails the build. Decision cards follow its § Writing a decision card.


**Draft successor, 14 October:** the PR Niceboard template (`niceboard/Format.md` § The PR template) replaces the sticky-based layout below with an editor over the diff. While the user iterates on it, a review board is built with that template; the modes below stay for the author board until it gets the same treatment.

---

## Ideal state

The board answers the question its reader brought to the PR, in the order the reader needs it, with every number traceable to a tool run. An author board can be opened by a reviewer who has never seen the branch and leaves knowing what changed, why, how it was verified and what is being asked of them. A review board gives the user the PR's claims set against its diff, the risks with the code paths they touch, and the comments worth posting as cards they answer themselves. Nothing on either board was typed from memory.

---

## When it is offered

- **On request**: the user asks for a board for a PR (triggers in `SKILL.md`).
- **By `PR.md`**, after the PR is created, when it has 3 or more commits or a meeting is ahead (a QA call, a team review, a demo).
- **For specific projects**, or when we know a board will help us or a reviewer who is open to it. Never on a reviewer who has not signalled they want one.

An offer is one line and a yes or no. A no ends it; do not re-offer on the same PR.

---

## Two modes

### Author mode: our own PR, for its reviewers

Ordered for the reader, not as a journal. Written in the **public register from the first line**: no private notes, no who-decided-what timestamps, no speaker notes, no local `file://` links. A board that is later published must need no scrubbing. If a line would embarrass the project when a stranger reads it, it does not belong in the source at all.

The zone skeleton:

- **Hero**: title, one paragraph saying what the PR is and what the reader is asked to do, a `board-idea` with the one-line point.
- **`## Agenda and links {wide}`**: the order of the board, then the Links zone: the PR, its prerequisite PRs, the issue or task, the docs inside the branch. Every URL checked before reporting.
- **`## Where we are`**: where the work stands, with a `board-tally` of measured counts (tests before and after, files, job durations).
- **One numbered zone per change**: a lede, a Mermaid diagram of the mechanism, a `board-compare` with before and after, and `board-stickies` for what makes the change safe (kind `works`), what to know (`model`), and what comes next (`idea`).
- **The commits in order**: each commit with the evidence that verified it (test run, job, screenshot).
- **A finding or known-gaps zone**: bugs found on the way and gaps left open, in their own zone so they cannot hide inside a change.
- **`## Questions for reviewers {wide}`**: a `board-decisions` block, one card per call the PR needs from them.
- **`## Next`** and, where useful, a `## Whiteboard {wide}` sketch wall.

Build it with `--public` whenever it may be published: the compiler then resolves no local link and writes no `.files/` folder, so nothing from this machine travels with the page. A local build without the flag is fine for your own preview, never for the published copy.

Theme and diagrams: pass the project's professional theme with `--theme`. Every Mermaid block sets `look: classic` and `fontFamily: "Noto Sans, sans-serif"` in its frontmatter config (see Gotchas).

### Review mode: someone else's PR, for the user

Private, local, built with the repo's own theme, dark. It holds:

- **What the PR claims against what the diff does**: the description's statements, each checked against the diff, mismatches flagged.
- **Changes grouped by intent, not by file.**
- **CI state, conflicts with base, tests added or missing.**
- **Risks, and the code paths they touch.**
- **Comments worth posting, as decision cards.** The comments are the user's to write, so the cards carry no `lean` and no `lean_why`: facts and readings of the question, never my conclusions.

**A review board always comes with an up-to-date author board of the same PR**, built or refreshed in the same run, so the user has the PR's full context beside the review. If the PR's author published a board of their own, link it; otherwise build the author board from the diff, in the public register, as above.

---

## Counts are measured, never typed

Every number on a board comes from a tool run, and the board says which, in the lede or in a sticky. Examples:

- Commits: `git rev-list --count <base>..<head>`
- Files and lines: `git diff --stat <base>...<head>`
- Tests: the runner's list mode (`playwright test --list`, `bun test --list`, `phpunit --list-tests`)
- CI: job logs and durations through `gh run view`, with the job id on the board

A figure that cannot be measured is left off or written as "not measured", never rounded from memory. Re-run the commands when refreshing a board; a refreshed board with old numbers is the failure.

---

## Where sources live

In the repo the PR belongs to:

- `.local/brainstorms/pr<N>-author-board-<YYYY-MM-DD>.md`
- `.local/brainstorms/pr<N>-review-board-<YYYY-MM-DD>.md`

Built pages sit beside their sources: same name, `.html` (and `.plain.html` for the reference page). Build as in the Niceboard Build workflow, then open the page in a real browser with `?ephemeral` and look at it before handing it over.

---

## Answers into PendingReview

On a review board, the user works the comments on the board. The board saves everything in localStorage, so nothing is lost on reload, and element comments can be pinned on any part of the board. Their "copy my answers" export comes back to the session.

**The comments are their words.** A message a person reads as the user speaking is not drafted by the assistant. The export is fed to `PendingReview.md` as the comments they wrote; my pass corrects typos and obvious errors, nothing else. No rewrite, no smoother register, no restructure, no sentence they did not write. Then the pending review is built on the forge for them to submit; they submit, never a session.

PendingReview is GitHub only, like this pack.

**Bullets in their review summary are points to fold, on every send.** A send from the board carries their summary under `## Verdict`. When it holds bullet points, each one is a point they want the review to make. Folding that send (`niceboard/Workflows/Live.md` § Folding a send), I reformat the bullets into prose and fold them into the proposed summary, the source's `board-body`. Every point is kept with its meaning and none is dropped, and their words change only as far as turning a list into sentences needs. Then the board is rebuilt, and the `say` names which of their points were folded. The result stays a proposal they take with **Use this**, so their own note is never overwritten. This holds on any send, not only on Prepare.

---

## Publishing author boards

**Not built yet.** The workflow stops at the built local board until a reports repo exists. The intended shape:

- One reports repo, served by GitHub Pages.
- A folder per PR, holding the page built with `--public` and its assets. A `.files/` folder or a local link never goes with it.
- The link goes in the PR description.

Only author boards are ever published; a review board never leaves the machine.

---

## Gotchas

Measured facts, not advice.

- **`mmdc` cannot measure Inter**, so a label was clipped. Diagrams on shared boards use `fontFamily: "Noto Sans, sans-serif"` at the top level of the frontmatter config, as `Format.md` § Mermaid says.
- **Shared boards use `look: classic`.** The hand-drawn look reads as a draft to a reviewer outside our circle.
- **Mermaid subgraphs placed side by side stack vertically in the render.** A `direction LR` with subgraphs does not give columns. Split them into separate diagrams.

---

## Boundaries

- Never create, edit or comment on the PR from this workflow except to add the board link once publishing exists.
- Never submit a review; never merge.
- A review board never reaches the forge, a public page, or the PR author.
