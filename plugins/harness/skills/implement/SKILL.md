---
name: implement
description: GitHub 이슈를 받아 확인 → 테스트 → 구현 → 검증 → PR → 이슈 갱신까지 하고 멈춘다. merge 지시가 오면 merge → 정리 → 이슈 갱신. 사용자가 "이슈 #N 구현해/진행해", "owner/repo#N 해결", "ISSUE-ID 작업 시작", "#5~#8 진행해" 라고 하거나 이슈 링크만 주고 "이거 해줘" 라고 할 때, 이슈 PR 을 "머지해" 라고 할 때 쓴다. 이슈 없이 코드를 크게 바꿀 때도 먼저 이슈를 만들고 이 스킬로 진행한다.
---

# Implementing an issue

Nobody answers mid-run: what needs a person goes into the issue's "Needs user review" and the final report. Sources: the issue and the repo docs.

- **Run**: §1–§6, then **stop**. **Merge instruction**: §7.
- Branch names, commits, checks, PR text, merging: the github-pr skill.
- **Several issues, an epic, or an issue with a parent** (`gh issue view <N> --json parent`) → read `references/several-issues.md` first.

Output language: `language` in `.claude/github-issue.yml`, else the user's. Section names are github-issue's glosses ("Needs user review" = `사용자 검토 필요`).

## 1. Prepare

1. **Issue**: `gh issue view <N> -R <repo> --json number,title,state,labels,body,comments`. The decision log and comments override Work and Target. Open "Needs user review" items: skip the parts they decide, do the rest, list them in the report; never guess the decision.
2. **Prerequisites** ("Order"): `gh issue view <M> --json state,closedByPullRequestsReferences`. Not closed with a merged PR → stop and report what remains. Build on its branch only when told to.
3. **Repo**: `.claude/github-issue.yml`, `CLAUDE.md`, `README.md`, `docs/REPO_ARCHITECTURE.md`. Repo docs beat this skill and the guides.
4. **Guides**, by the files that change: `${CLAUDE_SKILL_DIR}/../../docs/<lang>/CODE_STYLE.md` and `CLEAN_ARCHITECTURE.md` (`.rs`/`Cargo.toml` → `rust`); React, `.ts`/`.tsx` → `${CLAUDE_SKILL_DIR}/../frontend/SKILL.md` and the references its §0 names. No guide → repo conventions, noted in the PR. Missing lint config → suggest it.
5. **Test environment**: run `test_env.check`; without one, the first test run shows what is missing. Something missing → temp stack from `test_env.setup` or the README (`references/environment.md`). Impossible → partial verification: skipped checks "Not verified", draft PR.
6. **Branch**: dirty working tree → report and stop. Else branch from the latest `origin/<default>`, named per github-pr §1.
7. **Baseline**, only for a refactor or legacy removal: the PR check (github-pr §1) once on the clean branch start; keep test names and counts.

## 2. Classify and write tests

By content, not labels. Mixed → split commits by kind, suggest splitting the issue.

- **New feature / bug fix** → `references/feature.md`: tests for the new behavior first, **see them fail**, then implement.
- **Refactor / legacy removal** → `references/refactor.md`: remaining behavior **unchanged**, removed proven gone.

Turn "Done when" and "Work" into a test list; each test proves an item. What no test can prove → "Not verified"; depends on production data you cannot see → read `references/production-data.md`. Follow the repo's existing tests; those needing external services stay out of the default run (Rust `#[ignore]`). Never claim a run you did not do; a command that matched no test, file or package is "not checked", even with exit 0.

## 3. Implement

- **Only the issue's scope**, smallest diff that meets "Done when"; no unrelated refactors, renames or reformatting, even to match the guides. Other problems → issues (github-issue) at the end.
- **Screen, content or design-dependent work**: stop after the first verifiable slice (mockup, trial build or one passing acceptance test). Draft PR, report; build the rest only once the user's OK is in the decision log.
- **Reuse before creating.** Before a new endpoint, table, module, DTO, dependency, constant, helper or client, search for one to extend (CLEAN_ARCHITECTURE §8 names) and add to the owner's file. New endpoint, table, module or dependency → note the candidate and why it did not fit.
- **New module, domain or feature** → copy the file split and constant placement of the closest existing one; name it in the PR.
- Contract changes (API, DB) additive first.
- **While working, run only what the change touches** (one crate, one test file; commands in the guides of §1.4, limits in `references/environment.md`).
- **Verify, test, e2e and build commands** run through `node ${CLAUDE_SKILL_DIR}/scripts/run.mjs -- <command>` (or a quoted shell line): full output in a log file; prints exit code, failing parts, last lines. No `| tail`; search the log instead.
- **Waiting**: run long commands in the background; wait for completion notice or exit code, at most 5 minutes per wait.
  Never loop on `sleep` or `tail`.
- Never hand-edit generated files; for those, migrations and versioned docs read `references/environment.md`.

## 4. Verify

1. `git fetch`; default branch moved → merge it before the check. With `verify_pr`: github-pr §4.
2. Diff, commit, checks, and when no run is needed: github-pr §1.
3. Refactor or removal: names and counts against the baseline (`references/refactor.md`). Other work: a failure you cannot explain → run that one test on the branch start; if it fails there too, say so in the PR.
4. Each "Done when" item: passing evidence (test name, output) or "not verified (reason)". With `verify_pr`, an item that needs the full `verify` is "at merge": it keeps neither `Closes` nor a ready PR back.

A failed test → run it once more, alone. Fails again → find the cause before any other run. Passes → flaky: name it in the PR, open an issue, run the check again. Still failing after three fixes → stop and report what you tried.

## 5. PR

Use github-pr. Add §4 evidence, every unverified "Done when" item and the reuse notes ("참고").

## 6. Update the issue, then stop

- **Body** (one `gh issue edit <N> --body-file`): tick finished "Work", and "Done when" only with §4.4 evidence. "Decision log": a dated row per decision **the user** made; your own choices go in the PR. Tick a review item only when the user answered it.
- **Comment**: PR link, what is not done, unverified items with the reason, new user checks.

**Stop** — no merge, no cleanup (review fixes reuse the branch and stack). Report: PR link, not verified, open review items, new issues, deploy cautions, waiting issues, still running.

## 7. On a merge instruction

1. **Merge** per github-pr §4 "Merging". Failing checks or a conflict you cannot fix on the branch → report and stop.
2. **Clean up** with the cleanup skill.
3. **Issue**: tick the "Done when" items that waited for the full `verify`. `Closes` → confirm it closed, else close it with a comment naming the PR. `Refs` → body and comment: what is left and where it continues. Parent epic → `references/several-issues.md`.
4. **Report**: merged PR, cleaned, left for a person, issue and epic state, what can start now.
