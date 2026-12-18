---
name: implement
description: GitHub 이슈를 받아 확인 → 테스트 → 구현 → 검증 → PR → 이슈 갱신까지 하고 멈춘다. merge 지시가 오면 merge → 정리 → 이슈 갱신. 사용자가 "이슈 #N 구현해/진행해", "owner/repo#N 해결", "ISSUE-ID 작업 시작", "#5~#8 진행해" 라고 하거나 이슈 링크만 주고 "이거 해줘" 라고 할 때, 이슈 PR 을 "머지해" 라고 할 때 쓴다. 이슈 없이 코드를 크게 바꿀 때도 먼저 이슈를 만들고 이 스킬로 진행한다.
---

# Implementing an issue

Runs without anyone to answer mid-run (user → hub agent → this agent). Never wait for an answer: what needs a person goes into the issue's "Needs user review" and the final report. The only sources are the issue (body, comments, decision log) and the repo docs.

- **Run**: 1 prepare → 2 tests → 3 implement → 4 verify → 5 PR → 6 update the issue → **stop**.
- **Merge instruction**: 7 merge → clean up → update the issue.
- Several issues: §8 first.

Output language: `language` in `.claude/github-issue.yml`, else the user's. Section names are the github-issue skill's glosses ("Needs user review" = `사용자 검토 필요`).

## 1. Prepare

1. **Issue**: `gh issue view <N> -R <repo> --json number,title,state,labels,body,comments` (`--comments` alone omits the body). The decision log and comments override Work and Target. A sub-issue also follows its parent epic's decision log (`--json parent`, then read the parent). Given an epic itself → work its open sub-issues as several issues (§8); never implement the epic directly. Open "Needs user review" items (`- [ ]`): skip the parts they decide, do the rest, list them in the report — a guessed decision gets reverted.
2. **Prerequisites** ("Order"): `gh issue view <M> --json state,closedByPullRequestsReferences`. Not closed with a merged PR → stop and report what remains. Build on its branch only when told to, and say so in the PR.
3. **Repo**: `.claude/github-issue.yml` (`verify`, `test_env`), `CLAUDE.md`, `README.md`, `docs/REPO_ARCHITECTURE.md`. Repo docs beat this skill and the guides.
4. **Guides**, by the language of the files that change: `${CLAUDE_SKILL_DIR}/../../docs/<lang>/CODE_STYLE.md` and `CLEAN_ARCHITECTURE.md` (`Cargo.toml`/`.rs` → `rust`). Frontend (`react`, `.ts`/`.tsx`) → `${CLAUDE_SKILL_DIR}/../frontend/SKILL.md` and the references its §0 names. No guide → repo conventions, noted in the PR. Missing lint config is out of scope (suggest in the PR's "Notes").
5. **Test environment**: run `test_env.check`, else `verify` once. Something missing → bring it up from `test_env.setup` or the README as a temp stack ([references/environment.md](references/environment.md)). Still impossible → continue with partial verification: skipped checks under "Not verified", draft PR.
6. **Branch**: `<type>/<id-lowercase>-<2–5 kebab words>` from the latest `origin/<default>` (e.g. `fix/auth-003-refresh-race`). One issue = one branch = one PR. Started on an unpushed tool branch (`claude/…`) → `git branch -m <name>`. Never commit to the default branch; a dirty working tree → report and stop.
7. **Baseline**: run `verify`, record test names and pass/fail counts.

## 2. Classify and write tests

Classify by the issue's content, not its labels. Mixed → split commits by kind and suggest splitting the issue in the report.

| Kind | Examples | Test principle | Read |
|---|---|---|---|
| New feature / bug fix | new API, rule change, bug | tests for the new behavior first, **see them fail**, then implement | [references/feature.md](references/feature.md) |
| Refactor / legacy removal | moving structure, enums, removing paths or columns | remaining behavior **unchanged**; removed behavior proven gone | [references/refactor.md](references/refactor.md) |

Turn "Done when" and "Work" into a test list; each test proves at least one item. Items no test can prove (production checks) go on the "Not verified" list. Follow the repo's existing tests; keep tests that need external services out of the default run (Rust `#[ignore]`); never claim a run you did not do. A tests-only first commit is fine.

## 3. Implement

- **Only the issue's scope.** Other problems go on a "found, not fixed" list and become issues (github-issue) at the end.
- **Reuse before creating.** Before a new endpoint, table, module, DTO or dependency, search for an existing one that can be extended (query, domain function, DTO, endpoint, config — e.g. an update endpoint that already accepts the field). Extend it when it fits; otherwise note the candidate and why it did not fit, for the PR.
- **Smallest diff.** The smallest change that meets "Done when"; no unrelated refactors, renames or reformatting. Contract changes (API, DB) additive first.
- New module, domain or feature → first find the closest existing one of the same kind (sibling domain, similar feature) and copy its folder and file split and where its constants live; name it in the PR.
- Search before creating a constant, helper or client (CLEAN_ARCHITECTURE §8 names); add to the owner's file.
- Align with the guides only in the code this issue touches.
- Commit per unit of work in the github-pr §2 format; add files by path.
- Generated files, schema-derived files, migrations, versioned docs: [references/environment.md](references/environment.md). Never hand-edit generated files.

## 4. Verify

1. Default branch moved (`git fetch`; `git log HEAD..origin/<default>`) → merge it and re-measure the baseline (PR "Baseline").
2. Every `verify` command (none → the guide's defaults; Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`). With `code_order` (Rust without it: `src` + existing `tests`, `examples`, `benches`): `node ${CLAUDE_SKILL_DIR}/../code-order/scripts/<lang>.mjs <paths...>` (fix as a separate `style:` commit).
3. Against the baseline: zero new failures; count changes match the intent (bars in the references).
4. Each "Done when" item: passing evidence (test name, output) or "not verified (reason)".
5. Read `git diff <default>...HEAD` in full: unintended changes, debug code, references to deleted code, secrets, hand-made generated files; new modules against their reference module (structure, constants only in `constants.rs`, no duplicate constants, file size); nothing unrelated mixed in (refactors, renames, formatting); every new endpoint, table, module or dependency has its reuse note (§3).

The same failure three times → stop and report what you tried.

## 5. PR

github-pr skill. Title = issue title; body = commit summary + §4 results + every unverified "Done when" item + for each new endpoint, table, module or dependency, the existing one considered and why it was not reused ("참고").

- `Closes #N` when all of the issue's work is done and no review item is open; otherwise `Refs #N`.
- Behavior depends on production data you cannot see → `Refs #N`; add to "Needs user review" the read-only query and what each result changes; add the `needs-review` label; quote the query in the report.
- Draft when verification was partial.

## 6. Update the issue, then stop

One body edit (`gh issue edit <N> --body-file`):

- **Work**: tick what is done. **Done when**: tick only items with §4.4 evidence.
- **Decision log**: a dated row per decision **the user** made during this work. Your own choices go in the PR body. Tick a review item only when the user answered it.

Comment: the PR link, what is not done, unverified items with the reason, new user checks.

**Stop** — no merge, no cleanup (review fixes reuse the branch and stack). Report: PR link, not verified, new issues, cautions (deploy order), issues waiting on this one, what is left running. Review belongs to the pr-reviewer skill in a different session.

## 7. On a merge instruction

From the user directly or relayed by the hub agent:

1. **Merge** with github-pr (merge order, verify before merge). Failing checks or a conflict → fix on the branch, or report and stop.
2. **Clean up** with the cleanup skill: this work's temp stack and containers, worktree, temp files, background jobs, the merged branch (local; remote if not auto-deleted).
3. **Issue**:
   - `Closes` → confirm it closed (`gh issue view <N> --json state`), else close it with a comment naming the PR.
   - `Refs` → update the body and comment with what is left and where it continues.
   - Parent epic (`--json parent`) → tick this sub-issue in the epic's list and check `gh issue view <epic> --json subIssuesSummary`; all completed and the epic's other "Done when" checked → close the epic with a comment (github-issue §7). GitHub never closes it for you.
4. **Report**: merged PR, what was cleaned and what is left for a person, issue and epic state, issues that can start now.

## 8. Several issues

Plan before implementing. Read each issue's "Order" and "Target".

- **Serial** (after the earlier one merges): a stated prerequisite; it assumes the earlier result (baseline, test environment, removed code); the same part of the same file, generated files, migration number or versioned doc.
- **Parallel** otherwise, each in its own session and worktree; different parts of one file → parallel with a fixed merge order.

Report the plan as `order | issue | prerequisite | parallel group | overlapping files | merge order`, correct wrong "Order" fields with github-issue, and start only the parallel group.
