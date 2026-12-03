---
name: github-issue
description: 작업·버그·결정 사항을 어느 저장소에서든 같은 형식(개요·사용자 검토 필요·대상·선후관계·현재 상태·작업 내용·완료 조건·결정 기록)의 GitHub 이슈로 만들고 갱신·닫는다. 설정은 `.claude/github-issue.yml`. 사용자가 "이슈 만들어/올려줘", "ISSUE 로 남겨", "이슈 정리", "작업 계획을 이슈로" 라고 하거나, 나중에 할 작업·보류 결정·확인할 것이 생겼을 때, 이슈에 결정을 덧붙이거나 닫을 때 쓴다.
---

# GitHub issues

The reader is whoever picks the work up later — often an agent in a new session with nothing but the issue. From the issue alone they must know what to do and why, what a person still has to decide, which files to open, and what is already done.

Flow: **repo and config → duplicates and ID → body from the template → labels → create → update / close**.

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

## 3. Body

Use `.github/ISSUE_TEMPLATE/`, the config's `template`, or [assets/issue-template.md](assets/issue-template.md). Headings in the output language; English glosses:

| Section | Write |
|---|---|
| Overview | what and why in 2–4 sentences, with the evidence (log line, doc sentence, user request) |
| Needs user review | checklist of what a person must decide or confirm, each with options and a recommendation; production checks go here. "None" only after looking hard — this is why the issue exists |
| Target | changed or affected files and folders (backticks) you actually opened, the functions/types and what changes. Another repo only if it changes too. Related `#N` on the last line |
| Order | `Prerequisite: #N` + reason (same part of a file, assumes its result, same migration number or versioned doc) and `Parallel OK: #M`, else "None". implement will not start while a prerequisite is open |
| Current state | current behavior with evidence (file:line, real responses), personal data and tokens removed |
| Work | ordered checklist; a short code block for a design |
| Done when | checklist of verify commands (the config's `verify`) and behaviors to check |
| Decision log | `\| date \| decision \|` — only what the user decided, dated |

Never write secrets or `.env` values (key names only). Be careful with internal URLs, accounts and customer data in public repos.

## 4. Labels

From the config only: one type label; area labels whose `when` matches; the review label while "Needs user review" has open items; the on-hold label for issues on hold. A label not in the config → ask, add it to the config, then create it.

## 5. Create

Write the body to a file in the scratchpad and pass it with `--body-file` (no quoting problems):

```bash
gh issue create -R <repo> --title "[ID] summary" --body-file <tmp>/issue.md --label <type> --label <area>
```

Report the link (`[owner/repo#N](URL)`) and the open review items. Creating several: create all, then fill each "Order" and cross-references with the real numbers. From a task card (`docs/tasks/`, plan-tasks): start from its draft, then mark the card `issued` with the URL (plan-tasks §5).

## 6. Update and close

- A person decided or confirmed something → comment, tick the "Needs user review" item, add a "Decision log" row (`gh issue edit -R <repo> <N> --body-file …`); remove the review label when none is open.
- Work PRs carry `Closes #N` (`owner/repo#N` across repos) when they finish the issue, `Refs #N` when partial; after a partial PR merges, update the issue with what is left (implement §7).
- Order changed → update "Order" in both issues.
- Won't do or closed separately → `gh issue close -R <repo> <N> --reason completed|"not planned" --comment "<reason>"`.
- On hold → keep it open, add the on-hold label, write the reason and the resume condition in the decision log.
- Old issue files (OPEN_ISSUES.md …) get no new issues; with `index_file`, add only one line (ID and link).
