# Templates

One row per niceboard template this pack ships. A template is a surface for one kind of work: its source format is in `Format.md`, its code is in `Tools/`, and this file is the index.

| Board | Source format | Source and output | Shape |
|---|---|---|---|
| PR Niceboard | `Format.md` § The PR template | `<repo>/.local/forge/pr<N>/pr<N>.md` (`template: pr`), built to `pr<N>.html` in the PR's own folder beside the `pr<N>.pr.json` and the `pr<N>.code` worktree that `Tools/pr/Gather.ts` writes, served live from `.local/forge/` | an editor, not a wall: changed-file tree and the whole repo at the head sha, tabs, split or unified diff with folding, findings under their lines, a comment on any line, a review panel with verdict, findings, claims and CI checks; a Reviewer / Author switch shows the review or hides it |
| Meeting | `Format.md` § The meeting template | the meeting journal itself (`template: meeting` in its frontmatter), built to `.local/meetings/<slug>-niceboard-<date>.html` in the project repo | reading-first: contents rail, header with attendees and context, the recording when local, a timeline of the meeting, every Updates and Discussion paragraph as an entry with minute chips and a comment field, decisions to agree with or question, open questions with a note and settle, actions by owner with ticks |

## What every template states

- **Where the source lives**, by the `.local/` naming rule: boards stay in the repo's ignored `.local/` folder.
- **The zone order**, written for the reader's question, not the run's chronology.
- **Which block each kind of content becomes**, so two runs of the same template produce the same board shape.
- **What a card's options are** when the board's cards always offer the same picks, so the export reads as a work order.
- **What comes back**: what the session does with the "copy my answers" export, or with a Send when the board is live.
