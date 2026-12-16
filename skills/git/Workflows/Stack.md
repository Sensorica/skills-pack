# Stack Workflow

**Domain:** chains of dependent pull requests, where each PR targets the one below it instead of the integration branch.

**Default:** a session building work that depends on an open PR stacks it here, natively where the client offers it and as a manual chain otherwise, without waiting to be asked.

**Why Git owns this:** a stack is a PR-graph concept. It can exist with no worktrees; it cannot exist without PRs. Everything else that touches the graph calls into this workflow rather than reimplementing it.

## Triggers

`stack`, `stacked PR`, `stacked PRs`, `gh stack`, `native stacked PR`, `submit the stack`, `sync the stack`, `merge the stack`, `split this PR`, `split the branch`, `restack`, `rebase the stack`, `land the bottom PR`, `chain of PRs`, `PR chain`, `what is this PR based on`

---

## Which path

GitHub shipped stacked pull requests to public preview on 2026-07-30. Where it is available, it is the path: GitHub owns the graph, rebases the chain server-side on merge, and shows reviewers a stack map. Everything we used to hand-roll for retargeting and restacking is now theirs to maintain.

Resolve the path once, at the start of any stack work:

1. **`gh stack view` returns exit code 9** ("stacked pull requests are not enabled for this repository"): manual path.
2. **Anything else:** native path.

Both paths share the `split` sub-flow, which is local surgery on commits and belongs to neither.

---

# Native path (GitHub)

## The tool

```bash
gh extension install github/gh-stack     # once per machine; needs gh >= 2.0 and gh auth login
```

| Command | Answers or does |
|---|---|
| `gh stack view [--short] [--json]` | What is the chain, and what is each layer's PR status? `⚠` marks a layer needing rebase. |
| `gh stack init [branches...] [-b base]` | Start a stack. Existing branches are adopted bottom-to-top; missing ones are created. |
| `gh stack add [branch] [-A\|-u] [-m msg]` | Append a fresh layer on top, optionally committing staged work in the same step. |
| `gh stack submit [--auto] [--open]` | Push every branch, open or update each PR, and create the stack object on GitHub. |
| `gh stack sync [--prune]` | Fetch, fast-forward trunk, cascade-rebase, atomic force-with-lease push, resync PR state. |
| `gh stack rebase [--downstack\|--upstack\|--no-trunk] [--continue\|--abort]` | Cascading rebase only, with conflict resolution. |
| `gh stack merge [<stack-n>\|<pr-n>] [--squash\|--rebase] [--yes]` | Atomic all-or-nothing merge of everything up to the chosen PR. |
| `gh stack link <branch-or-pr> <branch-or-pr> ...` | Turn PRs that already exist into a stack on GitHub, with no local tracking state. |
| `gh stack checkout`, `up`, `down`, `top`, `bottom`, `trunk`, `switch` | Navigate the chain. |
| `gh stack modify [--continue\|--abort]` | Interactively restructure the chain. Merged PRs' branches cannot be modified. |
| `gh stack unstack [<stack-n>]` | Dissolve the stack locally and on GitHub. |

## Five facts that change our procedure

1. **Merging a lower layer rebases and retargets everything above it, server-side.** The manual `restack-plan` ritual after landing the bottom slice is obsolete on this path. Run `gh stack sync` locally afterwards to pick up the new SHAs, nothing more.
2. **Branch protection and required checks apply to every layer**, including mid-stack PRs, and CI runs on each PR as if it targeted the trunk. A green mid-stack PR means something here, unlike in the hand-rolled version.
3. **`gh stack merge` is atomic.** Everything up to the chosen PR merges, or nothing does. Merge requirements cannot be bypassed for stacks.
4. **Pushes already use `--force-with-lease --atomic`.** Do not hand-roll the force-push; `sync` and `push` do it correctly.
5. **Cross-fork stacks are unsupported.** Every branch must live in the same repository. A contribution stack against an upstream we do not own still uses the manual path.

## Sub-flow: `view`

```bash
gh stack view --short
```

`⚠` on a layer means it needs a rebase; that is the native equivalent of the old `[behind parent by N]`.

## Sub-flow: `create` (start a chain)

```bash
gh stack init auth-layer api-routes ui-components     # bottom to top, one command
gh stack init --base develop my-feature               # non-default trunk
```

Then build, and append layers as the work divides:

```bash
gh stack add -Am "Add cap grant validation" feat/cap-grants
```

Publish when the chain is worth reviewing. **Pre-open gate first, on every layer** (own repos, mandatory): for each layer, bottom to top, draft its title and body file and run `PRReview.md` in Pre-open mode with `$BASE_BRANCH` set to its parent layer, not the trunk, fix until `READY TO OPEN`, and append the `## Pre-open review` section to that layer's body file. A fix on a lower layer means `gh stack rebase` before reviewing the layers above it. Then submit:

```bash
gh stack submit          # interactive editor: pick which PRs to open, titles, draft state
gh stack submit --auto   # non-interactive; creates drafts unless --open
```

`submit` takes descriptions from its editor or, with `--auto`, generates them, so it never reads the reviewed body files. Paste each reviewed body into the editor, or submit with `--auto` and then set every layer's PR from its file before marking anything ready: `gh pr edit {N} --title "$PR_TITLE" --body-file "$PR_BODY_FILE"`.

State each layer's position in its own PR body anyway. GitHub renders a stack map, but the body is what a reviewer reads first and what shows up in notifications:

> Stacked on #408. Review only this layer's diff; everything below belongs to the parent PR.

## Sub-flow: `adopt` (hand-rolled chain becomes a native stack)

This is the migration path for every stack we opened before 2026-07-30, including chains created by other tools.

```bash
gh stack link 114 115 116 117            # by PR number, bottom to top
gh stack link feat/a feat/b feat/c       # or by branch; branches are pushed and PRs created as needed
gh stack link 7 118                      # append PR #118 to the top of existing stack 7
```

`link` needs no local tracking state, so it works on a chain someone else built. It also creates a PR for any branch argument that has none yet, with an auto-generated body: run the Pre-open gate on each such branch with `$BASE_BRANCH` set to its parent first, as in `create`, and set the PR from the reviewed body file with `gh pr edit {N} --body-file "$PR_BODY_FILE"` right after linking. Linking PRs that already exist opens nothing and needs no gate.

## Sub-flow: `restack` (the chain needs repair)

**Ready layers go back to draft before a sync** (`gh pr ready --undo` on each, `Reference/PRGuidelines.md` § PR Lifecycle): `sync` force-pushes every layer, and a push to a ready PR is a change no review has seen. Each layer returns to ready after its review runs again, one at a time from the bottom.

```bash
gh stack sync            # the normal case: fetch, rebase the cascade, push atomically, resync PR state
gh stack sync --prune    # same, and delete local branches whose PRs merged
```

`sync` restores every branch to its original state if it detects a conflict, and tells you to resolve interactively:

```bash
gh stack rebase              # cascading rebase with conflict handling
gh stack rebase --continue   # after resolving
gh stack rebase --abort      # restores all branches
```

**Conflicts are still never auto-resolved.** Halt, name the layer, surface it to the user. That rule predates the native feature and survives it.

## Sub-flow: `land` (merge)

1. `gh stack view` and confirm every layer you intend to land is open, non-draft, and green.
2. **Merging is outward-facing.** On a the user repository a stack lands only when every layer being landed passes its own gates and none carries `demo:hold`; on any other repository, only on the user's word covering every layer (`Reference/PRGuidelines.md` § Merge authorisation).
3. Merge:
   ```bash
   gh stack merge           # interactive: choose how far up, and the merge method
   gh stack merge 42        # everything up to and including PR #42
   gh stack merge --yes --squash
   ```
4. `gh stack sync --prune` locally. Do not hand-restack the survivors; GitHub already did.

If the base branch uses a merge queue, the stack enters the queue and lands when the queue processes it.

## Native-path gotchas

- **`gh stack merge` takes a stack or PR number, never a URL, and has no `-R` flag.** A URL is refused with `expected a stack number or pull request number` (#865, 2026-11-28); `gh stack merge <PR number> --merge --yes`, run in the repository's checkout, merged #865 alone.
- **`gh stack submit` opens PRs; `gh stack sync` never does.** A chain that seems not to have published is usually a `sync` where a `submit` was meant.
- **`sync` aborts without pushing when the local and remote stacks have diverged in a non-interactive terminal.** Read the final line: "Stack synced" means the GitHub stack object matches; "Branches synced" means branches moved but no stack object was created, which is the normal state below two PRs.
- **`modify` cannot touch a merged PR's branch.**
- **`gh stack submit --open` marks every new and existing PR ready for review at once, so on our own repos it is never used.** Submit as drafts (`--auto`, or the editor's CREATE AS toggle) and mark each layer ready one at a time from the bottom with `gh pr ready {N}`, per `Reference/PRGuidelines.md` § PR Lifecycle, including the return to draft when a blocker is found. The standing PM rule (each PR marked Ready individually, in merge order, so the user and any reviewing agent can do a final review before anything merges) demands the same.

---

# Manual path (GitHub without stacks)

Everything below is the pre-2026-07-30 machinery. It is unchanged and still correct on a repository where stacks are not enabled. Do not use it on a GitHub repo where `gh stack` works.

## The tool

```bash
bun ../Tools/Stack.ts <subcommand> [--repo <path>] [--branch <name>] [--json]
```

| Subcommand | Answers |
|---|---|
| `chain` | What is the shape of the graph, and where is each slice checked out? |
| `status` | Which slices have drifted from their own parent? |
| `base` | What is the integration branch really? |
| `parent` | What is this branch built on? |
| `children` | Is anything stacked on this branch? Empty output means it is safe to squash or delete. |
| `restack-plan` | What are the exact ordered steps to repair the chain? |

**The Tool is read-only.** `restack-plan` emits steps; this workflow executes them. That split is deliberate: rebasing a shared stack force-pushes several branches, and that belongs in front of a human, not inside a tool call.

### The integration base is a graph root, not a vote

The base ref that is not itself the head of an open PR. Every base-resolving surface in the library uses this rule. It matters because the obvious alternative, "the branch most open PRs target", is right on a flat repo only by accident and silently wrong the moment a stack exists.

### `view`

```bash
bun ../Tools/Stack.ts status
```

`[behind parent by N]` marks a slice whose parent moved under it; `[+N]` is what the slice itself contributes, which is the number its PR description should match.

### `create`

1. Resolve the parent: the branch the new work builds ON, not the integration branch.
   ```bash
   PARENT=$(bun ../Tools/Stack.ts parent --branch <existing-slice>)
   ```
2. Create the worktree from that parent: `git worktree add <path> -b <branch> <parent>`. A worktree created without a start point branches from whatever HEAD happens to be, which is the most common way a slice silently ends up rooted in the wrong place.
3. Build and commit.
4. Run `PRReview.md` in Pre-open mode with `$BASE_BRANCH` set to the parent (own repos, mandatory), fix until `READY TO OPEN`, then open the PR from the reviewed body file against the parent, never the default branch.
5. State the position in the body so a reviewer knows what they are looking at.

### `restack`

Two causes: a parent advanced (someone pushed to it), or a parent changed (a slice below landed, or the chain was reordered).

1. Get the plan. Nothing has moved yet.
   ```bash
   bun ../Tools/Stack.ts restack-plan --branch {branch}
   bun ../Tools/Stack.ts restack-plan --branch {branch} --onto {new-parent}
   ```
2. Read it back to the user before executing. Every step force-pushes a shared branch.
3. Execute in order, bottom-up. The plan names the worktree each step runs in. `git rebase --onto {new-parent} {old-parent} {branch}` is the only correct form: a plain `git rebase {new-parent}` replays every commit below the branch as well.
4. **Halt at the first conflict.** Report the step number and branch. Do not continue: every remaining step rebases onto a branch whose final SHAs are not yet decided, so continuing past a conflict corrupts the rest of the chain.
5. Re-run `status` afterwards. Every slice should read `[current]`.

### `land`

1. Confirm the slice is really the bottom: `parent` returns the integration base.
2. Confirm CI is green.
3. **Merging is outward-facing.** On a the user repository the slice merges once its gates pass and it is not held; elsewhere ask the user before merging, then merge (`Reference/PRGuidelines.md` § Merge authorisation).
4. Immediately restack the children onto the integration base, since their parent no longer exists as a PR. On this path nothing retargets or rebases for you.
5. Re-run `status` and confirm the chain is clean.

### Manual-path gotchas

- **A manual stack handed to the user to merge by hand is never "merge A, then B".** Once A merges and its branch is kept, B still targets A's branch, and merging B lands it there, not on the integration base. That has happened: #6 was squashed into `master`, then #7 merged into the dead feature branch, and #8 had to cherry-pick it back. The handoff names the step between the merges: after A merges, retarget B to the integration base (`gh api -X PATCH repos/{o}/{r}/pulls/{B} -f base={base}`) or restack it per `land` step 4, and only then merge B. Better still, do that retarget yourself as soon as A merges, and tell the user B is ready.
- **Squash-merging a slice with open children rewrites the SHAs its children are built on.** Always `children --branch {b}` first; non-empty means restack the children in the same sitting or do not squash at all.
- **`--force-with-lease`, never bare `--force`.**
- **A slice's PR body should describe only its own diff.** `status` shows `[+N]`: that is the slice's own commit count.
- **Do not encode chain position in worktree folder names.** PR numbers already sort correctly, and a positional prefix has to be renamed every time the chain reshuffles.

---

# Sub-flow: `split` (one fat branch becomes a chain)

Platform-neutral, and the one part of this workflow GitHub does not do for us. `gh stack init` adopts branches that already exist; it will not carve a fat branch into them. This is that carving.

A large branch is unreviewable, but its final state is usually verified, and that is the asset to exploit.

**Slice by file from the verified tip, not with `git rebase -i`.** With more than a handful of interdependent commits, interactive rebase fights you at every conflict, and the intermediate states it produces were never tested. The tip was. So build each slice as "the final state of these files":

```bash
git checkout -b slice-1-<name> {parent}
git checkout {fat-branch} -- <paths for this slice>
git commit
```

Use `git cherry-pick` only where two slices genuinely touch the same file and ordering matters.

## Procedure

1. **Enumerate the churn to drop.** Files added then removed on the branch, and large deletions that undo earlier commits, are pure reviewer tax. They vanish in a rebuilt chain:
   ```bash
   git log --format=%H {parent}..{fat-branch} | while read c; do git show --name-only --format="" $c; done | sort | uniq -c | sort -rn
   ```
   Cross-check the high-count files against the tip. A file touched by three commits that does not exist at the tip was added and removed: never re-add it.
2. **Find the serialization points.** Files touched by many commits force slice ordering. Everything else is file-disjoint and can be sliced freely.
3. **Order the slices** so each one builds standalone: infrastructure and test surfaces first, then bug fixes, then features, then the tests that need those features.
4. **Build each slice** on the previous one, with a build gate per slice. **Per-slice gates are the real parity test** and are stronger than proving the endpoint: they prove every intermediate state is mergeable, which is exactly what a reviewer merging bottom-up will encounter.
5. **Hand the finished branches to the chain.** First run the Pre-open gate on each slice against its parent, bottom to top (see `create` above). On GitHub: `gh stack init slice-1 slice-2 slice-3` then `gh stack submit`, then set each PR from its reviewed body file. Elsewhere: open each PR against its parent per the manual `create` flow.
6. **Keep the original branch and PR.** Tag it (`git tag backup/pr{N}-{date}`) and make the original PR the TOP of the stack. As each slice merges beneath it, its diff shrinks toward zero and it closes on its own. Do not build a parallel chain and swap at parity: the new chain only reaches parity on the day the last slice lands, which is exactly when the backup stops being needed.

---

## Boundaries

**Will:**
- Resolve the path first, and prefer GitHub's native stacked PRs wherever they are available.
- Read the chain and report per-layer status, drift, parents, children and the integration base.
- Adopt an existing hand-rolled chain into a native stack with `gh stack link`.
- Repair a chain with `gh stack sync` on GitHub, or an ordered `restack-plan` executed bottom-up elsewhere, halting at the first conflict.
- Split a fat branch into an ordered chain by slicing files from its verified tip, with a build gate per slice, then hand the branches to whichever path applies.

**Will Not:**
- Use the manual `Stack.ts` machinery on a GitHub repo where `gh stack` works, or hand-restack children after a native merge that already rebased them.
- Force-push, rebase, retarget or merge from inside `Stack.ts`. The Tool only ever emits the plan.
- Continue a restack past a conflict, or auto-resolve one, on either path.
- Merge a stack or a slice whose gates do not pass, that carries `demo:hold`, or, off a the user repository, that the user has not named, or mark one ready while CI is failing or pending.
- Squash, rebase or delete a branch that has open children on the manual path, without restacking them first.
- Delete the original branch or its PR when splitting. It is tagged and becomes the top of the stack.

## Marking a stack Ready when a peer session is building it

When you coordinate stacked PRs toward a shared milestone with a peer Claude session, mark each PR Ready **individually, never in a batch**, so the user and the other reviewing agents can do the final review in merge order before any PR is merged.
