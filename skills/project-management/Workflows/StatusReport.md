# StatusReport Workflow

Generate progress reports from project board state and sprint metrics.

## Trigger Phrases
- "status report", "progress report", "project status"
- "metrics", "how are we doing", "sprint status"

## Prerequisites
- GitHub project board with items
- `github-projects` MCP server available

## Workflow Steps

### 1. Gather Data

```
1. get_project_items → all board items with status fields
2. Calculate metrics from board state (never from item text)
```

### 2. Compute Metrics

```
Board Metrics:
  - Items by status: {Backlog: N, In Progress: N, Review: N, Done: N}
  - Completion rate: Done / Total
  - In-flight: In Progress + Review
  - Blocked: items with "blocked" label

Sprint Metrics (if sprint active):
  - Points completed: {N} / {committed}
  - Days remaining: {N}
  - Burn rate: {points_per_day}
  - Projected completion: {on_track / at_risk / behind}
```

### 3. Generate Report

```markdown
# Project Status Report
**Date:** {YYYY-MM-DD}
**Project:** {project_name}

## Summary
{One paragraph: overall health, key achievements, blockers}

## Board Status

| Column | Items | % |
|--------|-------|---|
| Backlog | {N} | {%} |
| In Progress | {N} | {%} |
| Review | {N} | {%} |
| Done | {N} | {%} |
| **Total** | **{N}** | **100%** |

## Sprint Progress (if applicable)

| Metric | Value |
|--------|-------|
| Sprint | {N} |
| Velocity (target) | {N} points |
| Completed | {N} points |
| Remaining | {N} points |
| Days left | {N} |
| Status | {on_track / at_risk / behind} |

## Blockers & Risks

{List any blocked items with reason and mitigation}

## Next Actions

{Top 3-5 priority items for immediate attention}
```

### 4. Trend Analysis (Optional)

If historical data available, show trends:

```
Completion Trend (last 4 sprints):
  S1: ████████░░ 80%
  S2: █████████░ 90%
  S3: ████████░░ 85%
  S4: ██████████ 100% (current)
```

## Output Formats

- **Standard**: Full markdown report (default)
- **Brief**: 3-bullet summary for quick check-ins
- **Detailed**: Full report with item-level breakdown

## Integration

- Generates from live GitHub project state — always current
- Can be saved to a file under `.local/` for history
