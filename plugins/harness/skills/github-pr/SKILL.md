---
name: github-pr
description: 이슈 하나를 PR 하나로 올린다 — 작업 단위 커밋, diff 확인, 이슈 제목과 같은 PR 제목, 커밋 요약 + 검증 + Closes 본문. 사용자가 "PR 만들어/올려/생성해", "커밋하고 PR", "작업 마무리해서 올려" 라고 하거나 이슈 작업을 끝내고 올릴 때 쓴다. 이슈가 없으면 먼저 github-issue 스킬로 만든다.
---

# GitHub PR

One PR = one issue. The real work is the implementation and reading the diff; the PR body does not restate the issue, it only summarizes the commits.

Output language: PR titles and bodies follow the repo setting `language` in `.claude/github-issue.yml` (if missing, the user's language). Commit messages follow §2.

## 1. Before pushing
- Confirm the issue ID and number (title `[ID] summary`). For another repo's issue use `owner/repo#N`.
- Branch: `<type>/<id-lowercase>-<2–5 english kebab words>` (e.g. `refactor/order-002-remove-v1-order`), one per issue. If the session started on a tool-made branch (`claude/…` etc.), rename it with `git branch -m` before the first push. Never commit directly to the default branch.
- **Read the diff yourself**: `git status`, `git diff --stat`, the full `git diff`, and after committing the full `git diff origin/<default>...HEAD`. Look for unintended changes: secrets, `.env`, temp files, debug code, references to deleted code, hand-edited generated files, unrelated refactors, renames or formatting, other work.
- If the repo requires review before committing (CLAUDE.md etc.), show the change and commit after approval.
- Then, on the committed code, the item order check for `code_order` (Rust without it: `src` + existing `tests`, `examples`, `benches`): `node ${CLAUDE_SKILL_DIR}/../code-order/scripts/<lang>.mjs <paths...>` per language (must exit 0; on 1, reorder with the code-order skill as a separate `style:` commit). `scripts/verify.sh` includes it. After it, run the **PR check** and make it pass: `verify_pr` from `.claude/github-issue.yml` if set (the full `verify` then runs at merge, §4 "Merging"), else `verify` (if missing, the verify commands in the repo docs, else the language guide's defaults; Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`). **Once per code state**: a pass on the same code still counts when only commits, `log/` or docs that no check reads came after it. A `verify_pr` pass never counts as a `verify` pass; leaving `verify` for the merge is not partial verification, only a line in the PR body ("full check at merge"). If some check cannot run, follow implement §1.5 (bring the environment up, else partial verification); a push with partial verification is a draft PR.

## 2. Commits

Conventional Commits plus the issue ID — so `git log --oneline` alone shows the kind and the issue.

```text
<type>: <summary> (<issue ID>)

<body — why it changed and what is different. The diff shows what was done>

Refs #<issue number>
<trailers the repo or environment requires (Co-Authored-By etc.)>
```

- `type`: `feat` (feature) · `fix` (bug) · `refactor` (structure change or removal, same behavior) · `test` (tests only) · `docs` (docs only) · `build` (dependencies, build, Docker) · `chore` (dev environment, config, scripts). Changing behavior makes it `feat`/`fix`, not `refactor`.
- Summary: imperative, at most 72 characters, no trailing period. Language follows the repo's existing commits (English if none).
- Link the issue with `Refs #N` only — `Closes` goes in the PR body (so the issue does not close the moment a commit reaches the default branch).
- One commit per unit of work; moves and edits in separate commits. Several commits per PR is normal.
- Add files by path (no `git add -A` / `git add .`). For renames add both paths (`git add -A <old> <new>`). Check `git diff --cached --stat` before committing.

## 3. Creating the PR
- Title = the issue title exactly (`[ID] summary`) — 1:1 with the issue.
- Body from [assets/pr-template.md](assets/pr-template.md): per-commit summary, verification results, issue link. Do not restate the issue's background or decisions.
- Issue link: `Closes #N` if this PR finishes all of the issue's work and no review item is open, otherwise `Refs #N`.
- Write the body to a temp file and run `gh pr create -R <repo> --base <default branch> --title "<issue title>" --body-file <tmp>`.
- If a PR already exists, push more commits and align it with `gh pr edit --title/--body-file`.

## 4. After pushing
- Repos whose CI does not run on PRs (Rust services with `scripts/verify.sh`, any base, the release PR `develop` → `deploy` included): local `verify` is the merge condition. The summary of the PR check (§1; the lines `scripts/verify.sh` prints at the end) goes into the PR body's verification section, for the tree that is pushed. Re-run the PR check after a later push that changes code. Where a workflow does run on the PR, watch it with `gh pr checks <n> -R <repo> --watch` and report the result; on failure, fix on the branch, push and watch again.
- If the default branch moved ahead and conflicts (or, with `verify_pr`, the PR needs a change from it), merge the default branch instead of force-pushing, then re-run the PR check. Otherwise leave the branch as it is. If you must build on a prerequisite PR's branch, merge that branch (no rebase, no force push).
- Address review feedback in new commits.
- Tell the user the PR link (`[owner/repo#N](URL)`) and what could not be verified.

### Merging

Merge only when the user asks (directly or relayed by a hub agent); for an issue's PR, merge, cleanup and the issue update run together as implement §7. Nothing merges before a full `verify` pass; a `verify` with skipped checks is not a pass → report and stop.

- **One PR, no `verify_pr`**: the §1 pass is the condition.
- **One PR, `verify_pr` set**: `git fetch`; merge the default branch into the PR branch if it moved; run `verify` on that commit; push; put the summary into the PR body; merge. The default branch moved again before the merge → repeat.
- **Several PRs, one by one**: the first as above; after each merge, merge the default branch into the next PR, run `verify`, then merge.
- **Several PRs, one `verify`** (any repo):
  1. In a temporary worktree, make a local branch from the latest `origin/<default>` and merge every PR's pushed head into it in merge order, one merge commit (`--no-ff`) per PR. Note the head SHAs.
  2. Run `verify` once on the result.
  3. It fails → run the failed test alone (Rust: the command `scripts/verify.sh` prints), then at the start of the branch and after each merge commit, to find the PR that brings it. Drop only that PR and any built on it, rebuild the branch from step 1 and run the full `verify` again. The dropped PR stays open; report why. Fails at the start too → no PR is the cause: stop and report. No cause found → one by one.
  4. It passes → put the summary and the list of PRs checked together into each PR body, then merge the PRs in the same order. Before each one, `git fetch`: the PR head is the noted SHA and the default branch has gained only this batch's merges; if not, go back to step 1 with the PRs that are left. A PR that now conflicts → merge the default branch into it with the resolution from step 1; its tree must equal the temporary branch's at that PR's merge commit (`git diff --quiet`), then push and merge.
  5. After the last merge, or if you stop partway, `git fetch` and compare `origin/<default>` with the tree that passed: any difference → run `verify` on the default branch now and report the result. Then remove the temporary worktree and branch.
- **Migrations**, every way above: before merging a PR with migrations, verify generated files against a DB with those migrations applied (`cargo sqlx prepare --check` etc.); if the repo uses a shared dev DB, apply the migration there right after merging so other sessions share the same baseline.
