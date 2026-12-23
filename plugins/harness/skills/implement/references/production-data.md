# Behavior that depends on production data

You cannot see the data, so a person has to run the check.

1. Add to the issue's "Needs user review" the read-only query and what each result changes.
2. Add the review label (`labels.review` in `.claude/github-issue.yml`, default `needs-review`).
3. The PR carries `Refs #N`, not `Closes`: the review item is still open.
4. Quote the query in the final report.
