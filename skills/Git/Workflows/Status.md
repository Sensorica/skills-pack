# Git Status Workflow

Comprehensive repository state analysis with actionable recommendations and workflow optimization.

## Procedure

### Step 1: Gather Repository State

Run these commands to build a complete picture:

```bash
git status                              # Working tree state
git log --oneline -10                   # Recent commit history
git branch -a --sort=-committerdate    # All branches by activity
git stash list                          # Any stashed changes
git diff --stat                         # Unstaged change summary
git diff --staged --stat                # Staged change summary
```

### Step 2: Analyze and Categorize

Organize findings into clear categories:

**Working Tree:**
- Staged changes (ready to commit)
- Unstaged modifications (tracked files with changes)
- Untracked files (new files not yet added)
- Deleted files
- Renamed/moved files

**Branch State:**
- Current branch name
- Tracking branch and ahead/behind count
- Last commit date and message
- Whether the branch is up to date with remote

**Repository Health:**
- Any merge in progress
- Any rebase in progress
- Stashed changes count
- Detached HEAD state

### Step 3: Generate Recommendations

Based on the analysis, provide actionable next steps. Examples:

| Situation | Recommendation |
|-----------|----------------|
| Staged changes exist | "You have staged changes ready to commit. Run `/Git commit` to generate a message and commit." |
| Unstaged modifications | "You have N modified files. Stage them with `git add <files>` when ready." |
| Branch is behind remote | "Your branch is N commits behind origin. Consider `git pull` to sync." |
| Branch is ahead of remote | "You have N unpushed commits. Consider `git push` when ready." |
| Stashed changes exist | "You have N stashed change sets. Review with `git stash list` and apply or drop." |
| Untracked files | "N untracked files detected. Add to `.gitignore` or stage with `git add`." |
| Long time since last commit | "Last commit was X days ago. Consider committing your work in progress." |
| Many modified files | "Consider breaking your changes into smaller, focused commits." |
| Merge in progress | "Merge in progress. Resolve conflicts and complete with `git commit`." |

### Step 4: Output Summary

Present a clean, scannable summary:

```
Repository: <repo name>
Branch: <current branch> (tracking: <remote branch>)
Status: <clean / dirty / merge in progress / etc.>

Staged:     N files
Modified:   N files
Untracked:  N files
Stashed:    N sets

Recommendations:
1. <most important action>
2. <second action>
3. <third action if applicable>
```

Keep recommendations prioritized by importance and limited to 3-5 items maximum.
