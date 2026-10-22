# Git Sync Workflow

Bring a local branch level with its remote when the two have moved apart: behind, ahead, diverged, a push rejected mid-task, uncommitted edits in the way. A plain `git pull` covers the easy case; this workflow exists for the one where a blind pull or reset would lose work or bury a conflict.

## Done means

- `git status -sb` shows the branch level with its upstream (no `ahead`, no `behind`), or the remaining gap is stated with the reason it stays.
- Every local commit that was not on the remote is either on it now, or proven superseded by a remote commit (`git range-diff` shows `=` or only the intended difference), or still local with a stated reason. None vanished unaccounted.
- Every uncommitted hunk that existed before the sync is either still in the working tree, or dropped with the reason it no longer makes sense against the new base, and a backup patch of the original dirty state exists either way.
- The synced tree was proven with the project's own cheapest check (`nix eval` of a host attribute, `bun test`, `cargo check`, the build), not assumed from a clean git status.
- The report names what moved, what was dropped and why, and where the backup patch lives.

## Tool contracts

**Measure before moving.**

```bash
git fetch origin
git status -sb                                   # ahead N, behind M
git log --oneline HEAD..@{u}                     # what is coming in
git log --oneline @{u}..HEAD                     # what only exists locally
git range-diff @{u}...HEAD                       # local commits the remote already has in another form
git diff --stat HEAD @{u} -- <dirty files>       # did the remote touch what I have edited?
```

`git range-diff` is the instrument for "were my local commits replayed or cherry-picked upstream". A `=` row means identical; a `!` row shows exactly how the two versions differ.

**Back up the dirty tree first, always.**

```bash
git diff > <scratchpad>/<repo>-uncommitted-$(date +%Y%m%d-%H%M).patch
git diff --staged >> <same file>                 # if anything is staged
git status --short                               # untracked files are not in the patch; list them
```

**Judge each dirty hunk against the incoming base, not just whether it applies.** A hunk can apply cleanly and still be wrong: the incoming commits may have started depending on the very thing the hunk removes. Read the remote version of each dirty file (`git show @{u}:<path>`) before deciding to keep, adapt, or drop it.

**Move without a hard reset.**

| Situation | Move |
|---|---|
| Behind only, dirty files untouched upstream | `git merge --ff-only @{u}` (dirty tree carries over) |
| Local commits all superseded upstream (range-diff proves it) | `git reset --keep @{u}` |
| Local commits still unique | `git rebase @{u}` on a clean tree, then reapply the patch |
| Dirty file also changed upstream | revert that file (`git checkout -- <path>`, backup already taken), move, then `git apply --3way <patch>` for the hunks judged still valid |

`reset --keep` refuses rather than overwrite a locally modified file that differs between HEAD and the target, so a refusal is information, not an obstacle to force past.

**Push rejected while the main checkout is dirty.** Do not stash-and-rebase someone's working tree to get a commit out. Replay the commits onto the remote in a temporary worktree, push from there, then sync the main checkout:

```bash
git worktree add --detach <scratchpad>/<repo>-push @{u}
cd <scratchpad>/<repo>-push && git cherry-pick <local commits> && git push origin HEAD:<branch>
cd - && git worktree remove <scratchpad>/<repo>-push   # --force only for hook-written untracked files, after checking them
```

Before pushing, re-read what the replayed commits say against the new base: a doc or config written against a stale checkout can be factually wrong once the remote's commits are underneath it.

## Verified gotchas

- **Prefer a patch file to `git stash`**: it is visible, named, and survives a failed pop.
- Worktrees in `.worktrees/` share the object store: `git fetch` in the main checkout updates them too, but their branches still need their own sync.
