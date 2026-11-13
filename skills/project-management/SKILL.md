---
name: project-management
category: meta
description: "GitHub project management: manage a project board, report its status, reconcile issues and the board against every branch, PR and doc, export a board to CSV, and apply one board convention to every project. USE WHEN project management, GitHub issues, project board, status report, manage board, backlog, requirements analysis, sync docs to issues, set up project board, new board, board convention, board views, export board, dump board, board to CSV, export issues as CSV, board sync."
argument-hint: "[ManageBoard | StatusReport | BoardSync | BoardConvention | Export]"
---

> **Make this skill yours.** It was written for another person's setup and exported from their library. Before you rely on it, and whenever it does not fit, adapt it to this machine and its user: replace paths, tools, project names, themes and conventions that do not exist here with the ones that do, drop the steps your user does not need, and ask your user when a choice is theirs to make. Edit this skill in place; it is now your user's copy.

# ProjectManagement Skill

Keep a GitHub project board and its issues honest: move items, report progress, reconcile the board against what the branches and PRs actually hold, and give every project the same board shape.

**MCP Integration:** uses the `github-projects` MCP server for board operations (list_projects, create_issue, add_issue_to_project, update_project_item_field, get_project_items, get_project_fields) and `gh` for everything else. `gh` must be authenticated.

## Workflow Routing

Route to the appropriate workflow based on the request.

| Trigger | Workflow | Description |
|---------|----------|-------------|
| manage board, move items, organize board, board operations | `Workflows/ManageBoard.md` | Project board CRUD operations and workflow configuration |
| status report, progress, metrics, report | `Workflows/StatusReport.md` | Generate progress reports from project board state |
| board sync, analyze requirements, sync docs to issues, requirements analysis, update board from docs, update issues from specs, triage from docs | `Workflows/BoardSync.md` | Reconcile issues and board against all branches, PR history, and docs (tool: `Tools/BoardSync.ts`) |
| set up board, new project board, board convention, apply convention, board views, status options, epic field | `BoardConvention.md` | The board convention every project board follows (tool: `Tools/BoardConvention.ts`) |
| export board, dump board, board to CSV, export issues, one CSV per roadmap / milestone / drop | `Workflows/Export.md` | Read-only dump of any board: every item, the view's filter, one CSV per slice value, a board summary (tool: `Tools/Export.ts`) |

**Board convention.** Every board follows `BoardConvention.md`: Status is Backlog, Needs decision, Ready, In Progress, In Review, Done; an Epic field holds themes; milestones stand in for a roadmap; five views (Backlog, Board, Release, Epics, Decisions). Every workflow here uses that vocabulary: an item waiting on a decision is **Needs decision**, an item with an open PR is **In Review**. Setting up or conforming a board is `Tools/BoardConvention.ts`, dry-run first.

### Workflow Boundary Notes

Similar-sounding workflows own distinct domains, so route precisely:

| Question | Correct Workflow | Why NOT the other |
|----------|-----------------|-------------------|
| "Show me progress percentages and burn rate" | StatusReport | BoardSync does NOT compute metrics |
| "Create issues from the docs/ folder" | BoardSync | StatusReport reads the board, not external docs |
| "Which branches hold work nobody is tracking?" | BoardSync | ManageBoard moves items; it never sweeps branches |
| "Move item to In Progress manually" | ManageBoard | BoardSync reconciles in bulk |
| "Set up the board for a new project" | BoardConvention | ManageBoard moves items; it does not define fields or views |

## Boundaries

**Will:**
- Manage project boards and backlog through the github-projects MCP and `gh`
- Generate status reports from the board
- Reconcile issues and board against every branch, PR history, and docs (BoardSync)
- Apply the board convention to a project, dry-run first

**Will Not:**
- Decide what the project should build (this skill tracks, not decides)
- Implement features
- Manage non-GitHub project management tools
