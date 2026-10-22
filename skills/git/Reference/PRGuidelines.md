# PR and Issue Guidelines

The minimum the Git workflows lean on when they build or review a pull request or an issue. It is the default: a project's own `CONTRIBUTING.md`, `.github/pull_request_template.md` or `.github/ISSUE_TEMPLATE/` replaces it wherever it speaks, and `REVIEW.md` (or the project's review skill) replaces the review rules. Edit this file to match how your team works.

## Principles

**Why comes first.** Every PR and issue answers "why does this exist?" before "what does it do?". The diff already shows the how.

**Organize by concern, not by file.** "Updated `zome.rs`, `types.rs` and `tests/`" tells nothing. "Separated claim validation from resource creation so claim logic can evolve independently" tells everything.

**Match depth to significance.** A one-line fix gets a one-line description. An architectural decision gets a Decisions block and a paragraph of context.

**Summary visible, details folded.** A PR opens with one visible `## Summary` that says what it proposes and names every change, readable on its own. Everything else (changes by concern, decisions, how to test) goes into `<details><summary>...</summary>` blocks below it. A blank line after `</summary>` and before `</details>`, or the markdown inside does not render. A closing keyword (`Closes #N`) stays outside the folds.

**Write the Summary for the person who decides**, in their vocabulary. A reviewer who is not the implementer should not need crate names or file paths to know what merges and why.

**Tables earn their place.** Only for real comparisons: options considered, before and after, tradeoffs.

## Title convention

`{type}({scope}): imperative verb + specific scope`, with the conventional types `feat`, `fix`, `chore`, `refactor`, `docs`, `test`. Good: `fix(offers): offer expiry not triggering in multi-agent scenario`. Bad: `feat: various improvements`, `fix: fixing the bug`, gerunds, past tense. On someone else's repository, follow the title style that repository already uses.

## Default PR template

Used when the project has no `.github/pull_request_template.md`.

```markdown
## Summary
[What this PR proposes and why, then every change in a sentence or a short bullet each.]

<details><summary><b>Changes</b></summary>

[By concern. No file lists.]

</details>

<details><summary><b>Decisions</b></summary>

- **[What was chosen]:** [Why this over the alternative, in one sentence.]

</details>

<details><summary><b>How to test</b></summary>

[Steps a reviewer can run, or the CI job that covers the change.]

</details>

## Related
Closes #[issue]
```

Delete the Decisions block when no architectural choice was made. Add `## Documentation` (the doc files the branch changed) only when docs changed, and `## Pre-open review` last when a pre-open review ran. Related keywords: `Closes #N` fully resolves the issue, `Impl #N` means the code is done and tests or documentation are still owed (the issue stays open), `Related #N` is a reference only.

## Default issue template

Used when the project has no `.github/ISSUE_TEMPLATE/`.

```markdown
## Context
[What triggered this, and what breaks or is blocked without it.]

## Scope
**In scope:** ...
**Out of scope:** ...

## Acceptance criteria
- [ ] [A concrete, testable statement]

## Related
- Blocks / blocked by: #
```

## PR lifecycle: draft and ready

- **Open as a draft**, once the pre-open review reads `READY TO OPEN`.
- **Draft to ready** when CI is green (or every failing check also fails on the base branch's latest run and a PR comment names it as pre-existing), no Request Changes item is unresolved, and the branch has no conflict with its base.
- **Ready back to draft, at once,** when a review, a failing CI run or a new conflict reveals a blocker: `gh pr ready --undo {N}`, then one comment listing each blocker with its location.
- **Ready back to draft before pushing a new change**, a rebase onto a moved base included: what merges must be what the review saw. Push, run the review again, then mark ready.
- **Merging** is the user's, only from ready, unless the authorisation below is present.

## Merge authorisation

The default never changes: take a PR to ready and stop. The merge is handed over in exactly two ways: `--merge-when-ready` (short form `-mwr`) written in the prompt that opens, reviews or finishes that PR, or a direct instruction in the session that names the PR ("merge #24"). The authorisation lasts for that run only, covers that PR once it is ready (the ready conditions above still apply in full), and is never inferred from a goal like "finish this". Merge through the forge (`gh pr merge {N} --merge`, or `--squash` / `--rebase` when the repository's convention says so), never with `git merge` plus `git push`, then fetch and fast-forward the local base branch. Never force-push, rewrite history or delete a branch on this authorisation.

## Documentation in PRs

Before creating a PR, check that the docs reflect the code. List the changed files (`git diff {base}...HEAD --name-only`); if a docs folder exists (`docs/`, `documentation/`, `specs/`, `requirements/`), code changed and no doc file did, update the docs first. Branches prefixed `docs/` or `chore/` and branches that only touch config files are exempt, as is a project with no docs folder.

## Filing issues on a repository you do not maintain

A public act, so the issue must stand alone. Search first (`gh issue list --repo {owner/repo} --search "{keywords}" --state all`) and comment on a duplicate instead of opening a new one. Read the repository's `CONTRIBUTING.md`: some projects route questions elsewhere or ask for a minimal reproduction. Use a plain imperative title with no type prefix. A bug report leads with what happened, what you expected, how to reproduce, the environment and a minimal example. A feature request frames the ecosystem benefit: the use case, the current limitation, the proposed behavior, the alternatives considered. Strip project-internal names and acronyms the reader cannot know.

## AI disclosure

When an AI assistant did the substantive drafting of a review, issue or PR body posted to a repository whose project asks for disclosure, the body opens with one line, above the first heading, followed by a blank line:

```markdown
> **AI-assisted analysis.** Drafted with an AI assistant, reviewed and posted by the account owner.
```

The PR Niceboard writes it for you, on the board and in the body its publish step prepares, on repositories inside the disclosure's scope. Out of the box the scope is the owners in `DISCLOSED_OWNERS` (Niceboard's `Tools/pr/PR.ts`) and the text is the line above. Set your own in `.local/state/disclosure.json` at the root of the repository you review from (the nearest one above the board's folder wins):

```json
{
  "text": "> **AI-assisted review.** Drafted with an AI assistant, reviewed and posted by me.",
  "scope": ["your-org", "another-org/one-repo"]
}
```

`text` is the line a review body opens with. `scope` lists owners (every repository they own) or `owner/repo` names (that one repository), compared without case. `"off": true` turns the disclosure off everywhere. A key you leave out keeps its default, and a malformed file stops the build rather than falling back silently. `bun Tools/pr/Publish.ts ... --disclosure` adds the line to one review outside the scope.

Skip it for words you wrote yourself that the assistant only formatted, and never put it in a commit message. Commit messages carry no AI attribution of any kind.
