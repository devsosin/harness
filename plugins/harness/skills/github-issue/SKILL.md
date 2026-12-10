---
name: github-issue
description: 작업·버그·결정을 GitHub 이슈로 만들고 갱신·닫는다. 작업량이 있으면 에픽에 작업 목록부터 구성하고, PR 하나 크기의 하위 이슈(sub-issue)로 나눠 각 하위 이슈가 코드베이스·현재 상태 확인부터 시작하게 한다. 본문은 이 스킬의 템플릿, 설정은 `.claude/github-issue.yml`. 사용자가 "이슈 만들어/생성해/작성해", "에픽 만들어", "하위 이슈로 나눠", "이슈 정리", "작업 계획을 이슈로" 라고 하거나, 나중에 할 작업·확인할 것이 생겼을 때, 이슈에 결정을 덧붙이거나 닫을 때 쓴다.
---

# GitHub issues

The reader is whoever picks the work up later — often an agent in a new session with nothing but the issue. From the issue alone they must know what to do and why, what a person still has to decide, which files to open, and what is already done.

Flow: **repo and config → duplicates and ID → investigate → size (issue or epic) → body from the template → labels → create → update / close**.

Output language: the config's `language`, else the repo docs' language, else the user's. Never translate code identifiers, paths, endpoints, IDs or config keys.

## 1. Repo and config

- **Repo** = the one that owns the target files (`git remote get-url origin` there). Work that also changes another repo → an issue in each, linked both ways (`owner/repo#N` in each "Target").
- **Config** = `.claude/github-issue.yml` at that repo's root; format and keys in [references/config.md](references/config.md).
- **No config** → labels last long and others see them, so never invent them: draft area labels and an ID prefix from the repo structure and ask the user once; write their answer to the config, create the labels, commit when asked. If nobody can answer now, use only the default type labels and put the config draft in the report.

## 2. Duplicates and ID

```bash
gh issue list -R <repo> --state all --search "<keywords>" --limit 20
gh issue list -R <repo> --state all --search "<PREFIX>- in:title" --limit 200 --json title -q '.[].title'
```

- A matching issue exists → comment on it (decisions also go into its "Decision log") instead of creating one.
- Title per `title_format` (default `[<PREFIX>-<number>] <summary>`), next number after the highest existing one. IDs are never renumbered. No fitting prefix → a new short uppercase one, added to the config (say so).

## 3. Investigate, then size: one issue = one PR

**Investigate before planning.** Open the code the work touches and check its current state: the files and functions involved, how it behaves now (file:line, a real run or response), recent commits and open PRs/issues on the same files, existing tests. Plan from what you saw, not from the request's wording — this is where Target, Current state and the split come from.

An issue is what one PR finishes: one reviewable change in one area. Anything bigger is an **epic** with sub-issues. When in doubt — more than one PR, several areas or layers, steps that depend on each other, or a design not yet settled — make the epic: a task list up front plans better than one big issue.

1. **Epic first — the task list** ([assets/epic-template.md](assets/epic-template.md)): overview, the decisions needed before splitting ("Needs user review"), scope, the full list of planned sub-issues with their order, done when. Create the epic before any sub-issue.
2. **Review**: sub-issues that depend on an open review item wait until it is decided; the rest can be created now.
3. **Sub-issues**, one per task in the list: `gh issue create … --parent <epic N>`, each with the normal template and its own ID. Then replace the epic's planned list with `#N` and fill each sub-issue's "Order".
4. **Every sub-issue starts with a check.** The first "Work" item is always the codebase and current-state check (§4): it is picked up later, often in a new session after its siblings merged, so what the issue says may no longer hold.

Link **only** as GitHub sub-issues (`--parent`, `gh issue edit <epic> --add-sub-issue <N,…>`). No "Epic: #N" / "Part of #N" text or labels — text links do not count toward the epic's progress, so it never closes. Convert old text links with `--add-sub-issue`. Decisions in the epic's log apply to every sub-issue; a sub-issue's log holds only its own.

## 4. Body

Always this skill's templates — [assets/issue-template.md](assets/issue-template.md) or [assets/epic-template.md](assets/epic-template.md) — never a repo's own `.github/ISSUE_TEMPLATE/` copy, so every repo's issues look the same. Headings in the output language; English glosses:

| Section | Write |
|---|---|
| Overview | what and why in 2–4 sentences, with the evidence (log line, doc sentence, user request) |
| Needs user review | checklist of what a person must decide or confirm, each with options and a recommendation; production checks go here. "None" only after looking hard — this is why the issue exists |
| Target | changed or affected files and folders (backticks) you actually opened, the functions/types and what changes. Another repo only if it changes too. Related `#N` on the last line |
| Order | `Prerequisite: #N` + reason (same part of a file, assumes its result, same migration number or versioned doc) and `Parallel OK: #M`, else "None". implement will not start while a prerequisite is open |
| Current state | current behavior with evidence (file:line, real responses), personal data and tokens removed |
| Work | ordered checklist; a short code block for a design. **First item always**: check the codebase and current state — open the Target files, confirm "Current state" still holds and prerequisites' results are in, run `verify` for a baseline; anything different → update the issue before changing code |
| Done when | checklist of verify commands (the config's `verify`) and behaviors to check |
| Decision log | list items `- YYYY-MM-DD: decision` — only what the user decided |

**No Markdown tables** in issue bodies or comments — they are hard to read on GitHub. Use headings, bullet lists and checklists; for per-item fields write one bullet per item (`- <item> — <field>: <value>, <field>: <value>`) or nested bullets.

Never write secrets or `.env` values (key names only). Be careful with internal URLs, accounts and customer data in public repos.

## 5. Labels

From the config only: one type label; area labels whose `when` matches; the review label while "Needs user review" has open items; the on-hold label for issues on hold. A label not in the config → ask, add it to the config, then create it.

## 6. Create

Write the body to a file in the scratchpad and pass it with `--body-file` (no quoting problems):

```bash
gh issue create -R <repo> --title "[ID] summary" --body-file <tmp>/issue.md --label <type> --label <area> [--parent <epic N>]
```

Report the link (`[owner/repo#N](URL)`) and the open review items. From a task card (`docs/tasks/`, plan-tasks): start from its draft, then mark the card `issued` with the URL (plan-tasks §5).

## 7. Update and close

- A person decided or confirmed something → comment, tick the "Needs user review" item, add a "Decision log" item (`gh issue edit -R <repo> <N> --body-file …`); remove the review label when none is open.
- Work PRs carry `Closes #N` (`owner/repo#N` across repos) when they finish the issue, `Refs #N` when partial; after a partial PR merges, update the issue with what is left (implement §7).
- **Epics do not close by themselves.** When a sub-issue closes, check `gh issue view <epic> --json subIssuesSummary`; `completed == total` and the epic's other "Done when" items checked → close the epic with a comment listing the sub-issues.
- Order changed → update "Order" in both issues.
- Won't do or closed separately → `gh issue close -R <repo> <N> --reason completed|"not planned" --comment "<reason>"`.
- On hold → keep it open, add the on-hold label, write the reason and the resume condition in the decision log.
- Old issue files (OPEN_ISSUES.md …) get no new issues; with `index_file`, add only one line (ID and link).
