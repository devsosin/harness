---
name: github-cd
description: 저장소에 GitHub Actions CD(deploy 브랜치 → Docker Hub 이미지 빌드, 운영 브랜치 → 서버 배포)를 필요할 때 붙인다. 이미지 이름·운영 브랜치·서비스별 배포 대상·서버 경로·docker sudo·SSH 접근(열림 / AWS OIDC 임시 SG 규칙)·프론트 서빙 방식을 묻고, 맞는 템플릿을 복사한 뒤 Actions 설정 표(이름·범위·variable/secret)와 서버 쪽 수동 단계를 출력한다. 사용자가 "CD 설정", "배포 자동화", "Actions 로 배포", "release/cd 워크플로", "서버 배포 붙여", "Docker Hub 이미지 배포", "OIDC 로 SSH 열기", "파트너 서버에 배포", "프론트 배포 방식" 이라고 하거나, CI 만 있는 저장소에 배포를 더할 때 쓴다. 저장소 init(workspace-claude-md)은 브랜치 전략과 CI 만 다룬다.
---

# GitHub Actions CD

Adds release + deploy workflows to a repo that already has the branch strategy and CI from init (`workspace-claude-md`): `develop` (work) → `deploy` (release candidate) → production branch (`main`/`master`). This skill adds:

- **release** — push to `deploy` (after `gate` confirms the commit is the merge of a PR into `deploy` whose head has the same tree; no checks run on GitHub, local verify is the merge condition for every PR) builds each deploy unit's image on the runner and pushes it to Docker Hub, tagged by the **git tree hash** (`git rev-parse HEAD^{tree}`): the only value the `deploy` push and the `deploy` → production merge share.
- **cd** — push to the production branch checks the images exist, SSHes to the server and swaps to them. The server never builds.

Templates: [templates/](templates/). Output language: reports follow the user's language; files written into the repo follow its own conventions.

## 1. Ask — every time

Ask even when CLAUDE.md already has answers (confirm them; never keep one silently). Record the answers in the repo CLAUDE.md `## Deploy` (§5).

| # | Question | Decides |
|---|---|---|
| 1 | Docker Hub namespace, private or public | `DOCKERHUB_USERNAME`, image names, server `docker login` |
| 2 | Image per deploy unit (suggest `<namespace>/<repo>-<bin>`, lowercase) | release `matrix.include`, cd `IMAGES`/`TARGETS`, `compose.prod.yaml` `image:` |
| 3 | Production branch: `main` or `master` | `branches:` in cd.yml |
| 4 | Deploy target per service: which server(s); one server, or several (e.g. partner servers) | one job, or a matrix with one GitHub Environment per server |
| 5 | Directory on each server (relative to the SSH user's home) | `DEPLOY_DIR` (default `app`) |
| 6 | Docker on the server: SSH user in the `docker` group, or `sudo` | `DOCKER_SUDO` |
| 7 | SSH reachability: open to GitHub runners, or closed (owner IP only) on AWS EC2 | AWS OIDC option (§4) |
| 8 | Frontend only — how it is served: host nginx + files copied on the host / compose nginx + named volume / its own nginx image | template set (§2) |
| 9 | Frontend only — does it call an API on another domain (`VITE_API_BASE_URL=https://api…`)? | cross-domain checklist (§6) |

The image tag is never asked: it is always the tree hash.

## 2. Pick templates

Copy into the repo; workflow names become `.github/workflows/release.yml` and `cd.yml`, the Dockerfile goes to the root as `Dockerfile`.

| Repo | Dockerfile | release.yml | cd.yml | On the server |
|---|---|---|---|---|
| Rust service (EC2 + compose) | `rust.Dockerfile` | `rust-release.yml` | `compose-cd.yml` | `compose.prod.yaml`, `.env` |
| Frontend, host nginx, files copied on the host | `frontend.Dockerfile` | `frontend-release.yml` | `files-cd.yml`, `SERVE: host` | `copy-assets.sh`; nginx mounts `./web`, serves `web/<target>/current` |
| Frontend, compose nginx, named volume | `frontend.Dockerfile` | `frontend-release.yml` | `files-cd.yml`, `SERVE: volume` | `<target>-assets` service (below) |
| Frontend in its own nginx image | `frontend-nginx.Dockerfile` | `frontend-release.yml` | `compose-cd.yml` | `compose.prod.yaml` service for the image |

Rust service: the repo also needs `scripts/verify.sh` (harness `docs/rust/templates/verify.sh`, normally copied at init) and a `rust.yml` with only `workflow_dispatch` — an older `rust.yml` that runs on the release PR is replaced by the current template, since `gate` no longer reads its result.

Server layout (`compose.prod.yaml`, edge nginx, certbot): the `harness:local-run` skill `references/deploy.md`.

Fill in: `<production-branch>`, `<namespace>/<image>`, the release matrix (one entry per deploy unit/target), `IMAGES` or `TARGETS` (same images as the matrix), `WAIT_SEC`/`PRE_DEPLOY` (compose-cd), `SERVE` (files-cd). Several servers: uncomment the `strategy.matrix.server` + `environment:` block in cd.yml and list one Environment per server.

Extra gates that look up another workflow's runs (e.g. cd.yml checking that `release.yml` succeeded for the same tree): never filter with `status=success` (or `conclusion=`) in the query — the runs API returns only part of the successful runs under that filter, and a just-finished run can be missing, so the gate fails and blocks the deploy. List without it, filter in jq, and look again a few times:

```bash
for i in 1 2 3; do
  shas=$(gh api "repos/$REPO/actions/workflows/release.yml/runs?branch=deploy&per_page=50" \
    --jq '.workflow_runs[] | select(.status == "completed" and .conclusion == "success") | .head_sha')
  # … match $shas against the current tree, `break` on a match …
  [ "$i" -lt 3 ] && sleep 10
done
```

The templates' own gates do not use the runs list: cd.yml checks the images exist (`docker manifest inspect`), release.yml's `gate` reads the commit's merged PRs (`commits/<sha>/pulls`) and compares tree hashes.

Rust image (`rust.Dockerfile`): cargo-chef (pinned) builds the dependencies in their own `cook` layer, so a code-only release reuses it from the gha cache (`mode=max`) instead of rebuilding every dependency. Keep `ARG REVISION` right before the RUN that uses it (below `cook` and `COPY . .`): every RUN after an ARG depends on its value, and REVISION changes on every release. Private git dependencies: the Dockerfile's variant puts `--mount=type=secret,id=netrc` on the planner, cook and build RUNs with `CARGO_NET_GIT_FETCH_WITH_CLI=true`; the token is never a build-arg.

The image build only proves the release binary compiles. Everything else (fmt, clippy, tests, DB tests, `cargo sqlx prepare --check`, item order) is local verify (`scripts/verify.sh`, harness `docs/rust/templates/verify.sh`), required before every PR.

Checking a Dockerfile change before the PR:
- No secret mount: build it, also inside an agent container — `DOCKER_BUILDKIT=0 docker build --build-arg BIN=<bin> .` — and record the result in the PR.
- With secret mounts: BuildKit is required, and the agent container's Docker proxy blocks it. Do not build; list it in the PR as not verified, and check the next release run.

Volume mode — one-shot service per target. The image's ENTRYPOINT copies `/dist` into `/dst/releases/<RELEASE>` and swaps `/dst/current`; without the ENTRYPOINT `compose run` copies nothing.

```yaml
services:
  mall-assets:                       # run by cd.yml (`compose run --rm mall-assets`), never by `up`
    image: docker.io/<namespace>/<image>:${TAG:?}
    environment: { RELEASE: "${TAG:?}" }
    volumes: [mall-web:/dst]
    profiles: [assets]
  nginx:
    volumes: [mall-web:/srv/web/mall:ro]   # serve /srv/web/mall/current — mount the volume, not current/
volumes: { mall-web: {} }
```

## 3. Output — settings table and manual steps

After copying, print for the user (they register settings; this skill does not touch repo or AWS settings without being asked):

1. **Actions settings table** — merge the header tables of the copied workflows, keep only the rows that apply (drop `AWS_*` without the OIDC option, `DOCKER_SUDO` for the docker group, `<TARGET>_BUILD_ENV` for Rust), fill the values you know:

   | Name | Kind | Where | Value |
   |---|---|---|---|
   | `DOCKERHUB_USERNAME` | variable | repo | `<namespace>` |
   | `DOCKERHUB_TOKEN` | secret | repo | Docker Hub token, Read & Write |
   | `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`, `EC2_KNOWN_HOSTS` | secret | repo, or each server's Environment | … |
   | `DEPLOY_DIR`, `DOCKER_SUDO` | variable | repo, or each server's Environment | `app`, `true` |
   | `AWS_ROLE_ARN`, `AWS_REGION`, `EC2_SG_ID` | variable | repo, or each server's Environment | §4 |

   Say it plainly: a **variable** is read as `vars.NAME`, a **secret** as `secrets.NAME`; a variable registered as a secret reads as empty.
2. **Manual steps on each server**, in order:
   - `DEPLOY_DIR` exists with `compose.prod.yaml`, `.env` (and `copy-assets.sh` for host mode, executable).
   - Private Docker Hub repo: `docker login` with a separate **Read-only** token — `sudo docker login` when `DOCKER_SUDO` is true (root's credentials are the ones used). Public: none.
   - `DOCKER_SUDO`: the SSH user has passwordless sudo for docker (`sudo -n docker ps` works); `sudo -n` fails the job instead of hanging.
   - `ssh-keyscan <host>` output, checked once against the server, goes into `EC2_KNOWN_HOSTS`.
   - `flock` is installed (util-linux) — every deploy into the same `DEPLOY_DIR` waits on `$DEPLOY_DIR/.deploy.lock`, so two repos deploying to one server run in turn (GitHub's `concurrency` group is per repo).
3. **AWS steps** when the OIDC option is on (§4).

Deliver through the repo's issue/PR flow like any other change (github-issue → implement → github-pr).

## 4. AWS OIDC — SSH closed to the world

The server's port 22 is usually open only to the owner's IP, and GitHub runner IPs change every run. With `AWS_ROLE_ARN` set, cd.yml assumes a role through OIDC, adds the runner's `/32` to the security group on port 22 (description `gha-<repo>-<run_id>`), and removes it in an `if: always()` step — also on failure or cancel. Full checklist and policies: [references/aws-oidc.md](references/aws-oidc.md). The trust policy's `sub` must match exactly; read the prefix from GitHub, never guess it:

```bash
gh api repos/<owner>/<repo>/actions/oidc/customization/sub
```

## 5. CLAUDE.md `## Deploy`

Write (or update) this section in the repo CLAUDE.md, and add to `## Branches` that the `develop` → `deploy` merge builds images (`release.yml`) and the `deploy` → production merge deploys (`cd.yml`):

````markdown
## Deploy

| Deploy unit | Image (Docker Hub) | Server (Environment) | DEPLOY_DIR |
|---|---|---|---|
| `<bin or target>` | `docker.io/<namespace>/<image>` (<private | public>) | `<host or env name>` | `app` |

Production branch: `<main|master>`. Tag: git tree hash (`git rev-parse HEAD^{tree}`), built by `release.yml` on push to `deploy`, deployed by `cd.yml` on push to `<main|master>`. Frontend serving: `<host | volume | nginx image>`.

Release:
- Merge every PR to ship into `develop` **before** opening `develop` → `deploy`. The deploy ships what `develop` held at that merge; a PR merged later needs another release PR.
- The production branch gets only `deploy` merges — never a commit of its own. Any other change makes its tree hash differ from every image tag, and cd.yml stops at "Images exist".
- Every PR, the release PR `develop` → `deploy` included, passes local `scripts/verify.sh` before merging, with its summary in the PR body. GitHub runs no checks on PRs (`rust.yml` is manual only).
- `deploy` changes only through a PR: `gate` builds the image only when the `deploy` commit is the merge of a PR whose head has the same tree (any head branch); a direct push is stopped.
- Hotfix: branch `hotfix/<name>` from `deploy`, run `scripts/verify.sh`, PR into `deploy` and merge. Then merge `deploy` into `develop` (PR, `scripts/verify.sh`) **before** the next release PR: otherwise that release merge's tree differs from its `develop` head and `gate` stops it.
- Re-running release overwrites the same tree-hash tag; a redeploy always re-pulls (cd.yml does).
- Server `compose.prod.yaml`/`.env` changes are applied by hand, reviewed, before the `deploy` → production merge.
````

## 6. Frontend calling an API on another domain

When the frontend calls `https://api.<domain>` from `https://<app-domain>`, check before the first deploy (an nginx 404 without CORS headers shows up in the browser as a CORS error):

- The backend's CORS allow-list contains the frontend origin (scheme + host + port).
- The API domain's edge nginx proxies **every path prefix** the frontend calls (`/api/v1`, `/admin`, `/qr`, …) — one `location` per prefix, or one catch-all.
- When the backend sends the CORS headers, nginx does **not** `add_header Access-Control-*` (duplicate headers fail the browser check).
- Cookies across domains: `SameSite=None; Secure`, cookie domain/host changed → users log in again once.

Check with curl:

```bash
curl -i -X OPTIONS https://api.<domain>/<path> -H 'Origin: https://<app-domain>' -H 'Access-Control-Request-Method: GET'
```

HTML 404 → nginx does not proxy that prefix; JSON 401/403/404 → the request reached the backend (look at its CORS/auth); `Access-Control-Allow-Origin` twice → remove the nginx `add_header`.
