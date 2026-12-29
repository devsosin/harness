# Several issues and epics

## Epics and sub-issues

- Given an epic itself → work its open sub-issues as several issues (below); never implement the epic directly.
- A sub-issue also follows its parent epic's decision log: `gh issue view <N> --json parent`, then read the parent.

## Plan before implementing

Read each issue's "Order" and "Target".

- **Serial** (after the earlier one merges): a stated prerequisite; it assumes the earlier result (baseline, test environment, removed code); the same part of the same file, the same data file in any part (content, JSON/YAML, seeds, fixtures), generated files, migration number or versioned doc.
- **Parallel** otherwise, each in its own session and worktree; different parts of one code file → parallel with a fixed merge order.

Report the plan as `order | issue | prerequisite | parallel group | overlapping files | merge order`, correct wrong "Order" fields with github-issue, and start only the parallel group.

## After a merge

The merged issue has a parent epic → tick the sub-issue in the epic's list and check `gh issue view <epic> --json subIssuesSummary`. All completed and the epic's other "Done when" checked → close the epic with a comment (github-issue §7). GitHub never closes it for you.
