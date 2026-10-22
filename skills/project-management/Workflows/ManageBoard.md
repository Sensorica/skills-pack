# ManageBoard Workflow

Project board CRUD operations, column management, and workflow configuration via GitHub Projects V2.

## Trigger Phrases
- "manage board", "move items", "organize board"
- "board operations", "update board", "configure columns"

## Board Convention

Every board follows `../BoardConvention.md`. Use its Status vocabulary when moving items, never an ad hoc column name:

- **Needs decision** for an item waiting on the user. Add an issue comment naming the question they have to answer; a Needs decision item without that comment is not actionable.
- **In Review** for an item whose PR is open.
- **Ready** for scoped work in the current milestone, **Backlog** for everything later.

If the board's Status options do not match the convention (a fresh project starts with GitHub's default options), do not rename them by hand: run `bun ../Tools/BoardConvention.ts apply --config <config> --dry-run`, show the plan, and apply on approval. It renames in place and keeps every option id, so no item loses its status.

## Prerequisites
- GitHub repository with project board
- `github-projects` MCP server available

## Workflow Steps

### 1. Load Board State

```
1. list_projects → enumerate available projects
2. get_project_fields → discover columns/fields and their options
3. get_project_items → list all items with current positions
4. Build board model: columns, items, field types
```

### 2. Determine Operation

Route based on user request:

| Request | Operation | MCP Call |
|---------|-----------|----------|
| "add item" | Create + place | create_issue → add_issue_to_project |
| "move item to X" | Update field | update_project_item_field |
| "remove item" | Delete from board | delete_project_item |
| "create draft" | Draft issue on board | create_draft_issue |
| "show board" | Read-only display | get_project_items → format |

### 3. Execute Board Operation

**Add Item to Board:**
```
1. create_issue(title, body, labels) OR find existing issue
2. add_issue_to_project(project_id, issue_id)
3. update_project_item_field(item_id, "Status", initial_column)
```

**Move Item:**
```
1. Find item by title/number in project items
2. update_project_item_field(item_id, field_id, new_value)
3. Verify move succeeded by re-reading item
```

**Batch Operations:**
```
For bulk moves (e.g., "move all Done items to Archive"):
1. Filter items matching criteria
2. Execute updates sequentially (respect rate limits)
3. Report: {N} items moved from {source} to {target}
```

### 4. Display Board State

Format current board as visual output:

```
Project: {name}
==================

| Backlog (3) | Needs decision (1) | Ready (1) | In Progress (2) | In Review (1) | Done (5) |
|-------------|--------------------|-----------|-----------------|---------------|----------|
| Issue #12   | Issue #18          | Issue #20 | Issue #8        | Issue #15     | Issue #1 |
| Issue #14   |                    |           | Issue #10       |               | Issue #3 |
| Issue #16   |                    |           |                 |               | Issue #5 |
```

## Field Management

GitHub Projects V2 supports custom fields. Common field operations:

- **Status**: Move items between the convention's columns (Backlog, Needs decision, Ready, In Progress, In Review, Done)
- **Epic**: Set the item's theme; the options and their descriptions come from the board config
- **Milestone**: A repository field, not a project field. For a PR in an org, `gh pr edit --milestone` fails; use `gh api -X PATCH repos/<o>/<r>/issues/<n> -F milestone=<number>`
- **Estimate** and **Iteration**: Only on boards that added them; `../BoardConvention.md` says when a board should
- **Assignee**: Assign team members

Setting a field value through `gh project item-edit` needs the project node id and the field and option ids, from `gh project field-list <n> --owner <o> --format json`.

Defining fields, options or views is not this workflow's job; that is `../BoardConvention.md` and its tool.

## Error Handling

- If project not found: list available projects and ask user to select
- If field not found: list available fields and suggest closest match
- If item not found: search by title substring, suggest matches
