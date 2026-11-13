# BatchBoard Workflow

The first stage of the batch review flow: one board over a release batch, built from what `Batch.ts` measured on the forge. A batch is a milestone (brainstorm card 1). Each open PR of the repo is sorted into a lane (ready, review, waiting, ours, out), the order inside a lane is a stack parent before its child then the PR number, and a hand order with a reason per PR can override it. Each PR on the board links to its PR board (`Workflows/PRBoard.md`) once one is built, from the head of its row and from the strip of board chips at the top of its lane.

Owned here because a batch is a queue of PR boards, and nothing in it is specific to one repo. A project's own release skill calls it for that project.

## Ideal state

The reviewer opens one page and sees where the release stands: how many PRs are ready, how many wait on a review, which are blocked and why, which are ours, and which open PRs the milestone does not reach. Every number on it comes from one gatherer run, with the time of that run on the page. Every PR to review is one click from its board. What the reader writes on the page (a note per PR, the membership pick) leaves through copy my answers or Live's Send, and nothing on the forge changes from the board.

## Do

1. Measure the batch (read-only on the forge):
   ```bash
   bun ../../niceboard/Tools/batch/Batch.ts --repo <owner/name> --milestone "<full milestone title>" --dir <repo checkout> [--source <batch-board.md>]
   ```
   It writes `<repo>/.local/forge/queues/<repo>-<milestone>.batch.json`. Once the board's source exists, pass it with `--source`: its `board-order` is written into the JSON, so every PR board's Next in batch walks the order the batch board shows (the Watch does the same on every pulse). Pass the milestone title whole: GitHub matches it exactly, suffix included.
2. Write the source beside it, `<repo>/.local/forge/queues/<topic>-batch-<date>.md`:
   ```markdown
   ---
   template: batch
   batch: <repo>-<milestone>.batch.json
   ---
   # <Release>, the *batch*
   What the batch is and what the order means.
   ```
   Optional blocks: `board-order` (a lane to a list of `{ pr, why }`, the PRs set first in that order) and `board-membership` (`propose: [N, …]`, `why:`), one card proposing the milestone for PRs reviewed with the release but not tied to it. Full format: `niceboard/Format.md` § The batch template.
3. Build it: `bun ../../niceboard/Tools/Board.ts <source.md>` writes `<source>.html` beside the source. The forge folder's Live server serves it at `/queues/<name>.html`.
4. Keep it current with the batch Watch, run as a Monitor:
   ```bash
   bun ../../niceboard/Tools/batch/Watch.ts <source.md> [--every=60]
   ```
   Each pulse re-measures the batch, prints one `BATCH <what moved>` line per change (a PR joining or leaving, a lane, a head, CI, a review decision, an issue closed or claimed; nothing for PRs out of the batch), appends each to the progress log with its evidence, writes the batch JSON, and rebuilds the batch board and every PR board whose next in lane changed. A quiet pulse writes nothing. Add `log: <name>.log.jsonl` to the source so the board shows the log.
5. A line of your own in the same log: `bun ../../niceboard/Tools/batch/Watch.ts log <source.md> "<what happened>" [--evidence <url>]`.

## Limits of this slice

- The lifecycle bar learns the batch-review flow in a separate change; leave `lifecycle:` out until it lands.
- Nothing is posted: a membership pick is an answer for the session, which applies it through `gh` only on the reader's word.
