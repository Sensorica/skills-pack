# Export Workflow

Dump a GitHub Projects V2 board to CSV and a markdown summary: every item with every field, the view's filtered set, and one CSV per value of a slice field (roadmap, drop, milestone, iteration). Read-only; nothing on the board changes.

Tool: `Tools/Export.ts` (tests: a file not included in this pack).

## Trigger Phrases

- "export the board", "export issues as CSV", "dump the board", "board to CSV"
- "export each roadmap", "one CSV per milestone / drop / iteration"
- a pasted `github.com/orgs/<o>/projects/<n>/views/<v>` URL with "export" or "CSV"

## What done looks like

- A directory holding `board.md`, `board.json`, `items.csv`, and, when a view or slice applies, `view.csv` and `<slice-field>/<value>.csv`.
- Every filter term of the view either applied or listed as **not applied** in `board.md`. A term the tool cannot evaluate is never quietly ignored.
- Slice row counts summing to `view.csv` for a single-valued field.
- The terminal reply names the directory and the counts that matter; the files hold the rest.

## Running it

```bash
T=../Tools

# From a view URL. The slice field is inferred from sliceBy[value], and every value of it is exported, not only the one in the URL.
bun $T/Export.ts --url 'https://github.com/orgs/holochain/projects/11/views/22?sliceBy%5Bvalue%5D=_Holochain+0.8'

# By number, with a view's filter and an explicit slice field
bun $T/Export.ts --owner happenings-community --number 2 --view 7 --slice Drop

# Only some slices
bun $T/Export.ts --url '<view url>' --slice-match Holochain

# Full dump, no view, no slices
bun $T/Export.ts --owner <login> --number <n>
```

Default output: `.local/board-export/<owner>-<number>-<date>/` under the current directory. Put it in the repo the board belongs to when there is one (its `.local/` is already ignored). `--out <dir>` overrides.

Fetching is the slow part (about 40 s for 1700 items). To re-slice without fetching again, save a snapshot once and pass it back:

```bash
bun $T/Export.ts snapshot --owner <login> --number <n> > snap.json
bun $T/Export.ts --owner <login> --number <n> --snapshot snap.json --view <v> --slice <field>
```

## Known limits

- **sliceBy is UI-only.** The API does not expose a view's slice field. `--url` infers it from the slice value; without a URL, pass `--slice`, or the view's group-by field is used.
- **Filter grammar subset.** Supported: `field:a,b`, `-field:v`, `has:`/`no:`, `is:open|closed|merged|issue|pr|draft`, `label:`, `assignee:`, `milestone:`, `repo:`, `type:` (issue type), free text against the title. Not evaluated, and reported as such: date and number comparisons, ranges, `@me`, `@today`, unknown fields.
- **Archived items** are excluded unless `--include-archived`, matching what the board shows.
- **Dates** are written in the system timezone (`--tz` to override), as `YYYY-MM-DD HH:MM`.
- **Draft issues** have no repository, number or URL; they keep title, status and fields.

## Board-specific notes

- **R&O** (`happenings-community` project 2): the release grouping is `Drop`; the Backlog table view (7) filters `-status:Done`.
- **Holochain** (`holochain` project 11): the Release view (22) slices by `Roadmap`. Leading underscores in roadmap names are sort prefixes and are dropped from filenames.
