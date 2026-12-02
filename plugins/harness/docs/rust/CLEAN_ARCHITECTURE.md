# Rust Project Structure

Shared module and file layout rules for Rust repositories. For code rules, see [CODE_STYLE.md](CODE_STYLE.md).

> **The repository's own document comes first.** If a repository has `docs/REPO_ARCHITECTURE.md`, read it first for the actual structure (module list, per-service folders, exceptions) and use this guide for anything it does not cover. If they disagree, follow `REPO_ARCHITECTURE.md`.

## 1. Principles

- **Dependencies point inward.** Domain types do not know external formats (HTTP responses, DB rows, screens). Conversion between an external format and the domain lives in the `types.rs` of the module that talks to that external system (the adapter).
- **Keep entry points thin.** `main.rs`, HTTP handlers and trait implementations take input, call the workflow and return the result.
- **Group by feature (domain)**, not by layer (`models/`, `services/`, `controllers/`) first. Layers live *inside* a feature (web service: handler → usecase → repository, §3).
- **Share only what two or more places actually use.** Otherwise keep it where it is used.
- Create a file only for a clear responsibility. A small feature can be a single `mod.rs`.
- **Once a module has child modules, its `mod.rs` holds only connecting code**: `mod` declarations, re-exports, entry points (including the module's entry type, e.g. the client struct) and the workflow's step order. Other types, conversions and helper logic move into the children.

## 2. Feature folder (all shapes)

| File | Owns | Does not contain |
|---|---|---|
| `mod.rs` | Entry points (trait impls, public functions) and the workflow: ordering, retries, concurrency, collecting results | Wire types, request body assembly details |
| `types.rs` | Request/response DTOs (serde), external ↔ domain conversion, local validation, the feature's enums | Network or DB calls |

Web service domains add layers on top of this (`handler`, `usecase`, `repository`, optional `dto/`, `constants.rs`) — see §3 "Domain feature layout".

## 3. Layout by project shape

Each shape below is one crate. Two or more deploy units in one repo → a workspace of these crates (§7).

### API client library (lib)

A library that wraps external services *is* its integrations, so providers sit directly under `src/` (`src/<provider>/`, public path `<crate>::<provider>`) — no `integrations/` folder. Web services and executables keep `src/integrations/<provider>/`.

```text
src/
  lib.rs       module declarations, crate `Result` alias, re-exports of entry types
  config.rs    factory (config → implementation), e.g. get_api()
  errors.rs    crate `Error`: one variant per provider error (`Error::<Provider>(<provider>::Error)`, `From`), the reaction per error (stop / re-login / retry)
  traits.rs    traits the caller uses (ports)
  types/       unified domain (provider-agnostic)
  http.rs      HTTP client helpers used by two or more providers
  support/     shared helpers that call no external service: retry, time, ... (no reqwest)
  <provider>/  one per external service
    mod.rs       client struct, from_env, submodules
    client.rs    request helpers (get/post/put): auth injection, mutations, envelope parsing
    types.rs     request/response types, response envelope enum + into_data
    errors.rs    provider `pub enum Error` and the provider's error/status codes callers match on
    constants.rs host, limits and other fixed values of this provider
    <feature>/   mod.rs (trait impl, workflow) + types.rs
```

Callers use only the factory, traits and the crate `Result`; expose concrete provider types only when needed.

### Executable (bin — collectors, workers, CLIs)

```text
src/
  main.rs      read config, start runtime/logging, handle shutdown, call the lib entry (no logic)
  lib.rs       module declarations — keep logic in the lib so it can be tested
  config/      config types and validation (mod.rs + types.rs)
  <job>/       one per job (e.g. collector/): cycle/step workflow (mod.rs), mapping rules (mapping.rs, ...)
  integrations/<provider>/  clients for external services (e.g. integrations/backend/), shaped like a library provider module
  support/     shared helpers used by two or more jobs
  heartbeat.rs, halt.rs — one named file per program-level concern
```

### Web service (HTTP API server)

```text
src/
  main.rs      config, DB pool, start server (no logic)
  app.rs       Router assembly: middleware order, then `.merge(<domain>::router())` per domain
  <domain>/    business unit (e.g. orders/, inventory/) — layered inside, see below
  http/        shared extractors (validated JSON/query/path), response shapes, middleware
  auth/        authentication, caller extractors, permission scopes
  errors.rs    domain error → HTTP response (status, body) in one place
  db/          pool, transaction and DB error: `Pool`, `Tx`, `Error` aliases, `begin(&pool) -> Tx`, connection init (`after_connect`), macros that implement sqlx traits (`db/enums.rs`) — migrations live at the repository root
  worker/      background jobs — same rules as a use case (db:: aliases, no SQL)
  integrations/<provider>/  external API and AI clients (`reqwest`), normalized to domain types
  support/     shared helpers with no HTTP and no SQL, used by two or more domains
  constants.rs values jointly owned by two or more domains (CODE_STYLE §2) — optional
```

There is no crate-wide `routes/` folder: each domain owns its HTTP boundary.

#### Domain feature layout

Three layers per domain, called in one direction only: **handler → usecase → repository**.

```text
<domain>/
  mod.rs          submodule declarations and `pub fn router() -> Router<AppState>` (path table only)
  handler.rs      HTTP boundary
  usecase.rs      use cases
  repository.rs   SQL
  types.rs        domain types and enums shared by the layers
  constants.rs    fixed values (limits, page sizes, reserved ids) — optional
  dto/            API request/response shapes, when they no longer fit in types.rs — optional
  errors.rs       domain errors — the DB case is `Db(#[from] db::Error)` — optional
  <sub>/          sub-domain (e.g. orders/refunds/), same layout — optional
```

Layers are found by name at any depth (`<domain>/usecase/`, `<domain>/<sub>/repository.rs`), so the rules below apply the same to domains and sub-domains.

| Layer | Owns | Does not contain |
|---|---|---|
| `handler` | Extracting the request, validating request objects (and the caller/permission), calling one use case, validating what goes out (response object contract, status), wrapping it in the HTTP response and mapping errors, audit-log wrapping | Business logic, building the response object from domain data, SQL, transactions |
| `usecase` | Business logic for one operation: opening and committing the transaction (`db::begin(&pool) -> db::Tx`, `tx.commit()`, errors as `db::Error`), lock order (calling the repository's lock functions), rules, combining repository calls, **converting entities/records into the response object** (dto) | HTTP types (`StatusCode`, extractors, headers), SQL strings, any other sqlx (queries, `PgConnection`/`Transaction` types, rollback) |
| `repository` | DB communication only: one function per query, taking a connection/transaction (`&mut PgConnection`) and returning `entity`/`record` types; also locks (advisory lock, `SELECT … FOR UPDATE`), acquire/release and explicit rollback as named functions | `begin`/`commit`, business decisions, dto conversion, HTTP |

**sqlx stays in `repository/` and `db/`.** Elsewhere the only sqlx is a status enum's `#[derive(sqlx::Type)]` and its `#[sqlx(...)]` attributes (CODE_STYLE §2), plus `#[sqlx::test]` on tests. The crate-level errors module (`src/errors.rs` or `src/errors/`) may name `sqlx::Error` to classify DB errors into responses. Use cases, workers and domain errors (`errors.rs` or `errors/`) name the DB only through `db::Pool`, `db::Tx`, `db::Error` and `db::begin`; a macro that hand-implements `sqlx::Type`/`Encode`/`Decode` and connection setup (`SET TIME ZONE …`) live in `db/`. A crate that is itself the repository layer (`crates/repository/`) counts as `repository/`. `integrations/` (in a library: `src/<provider>/` and `http.rs`) is the only place for `reqwest`; `usecase`, `repository`, `support` and `integrations` never see `axum`. [templates/layer-check.sh](templates/layer-check.sh) checks these (§8).

```rust
// src/db/mod.rs
pub type Pool = sqlx::PgPool;
pub type Tx = sqlx::Transaction<'static, sqlx::Postgres>;
pub type Error = sqlx::Error;
pub async fn begin(pool: &Pool) -> Result<Tx, Error> { pool.begin().await }

// src/orders/errors.rs
#[derive(Debug, thiserror::Error)]
pub enum OrderError {
    #[error("database error")]
    Db(#[from] db::Error),
}

// src/orders/usecase/pay.rs
pub async fn pay(pool: &db::Pool, id: OrderId) -> Result<PayResponse, OrderError> {
    let mut tx = db::begin(pool).await?;
    let order = repository::lock_order(&mut tx, id).await?; // repository takes &mut PgConnection; Tx derefs to it
    repository::mark_paid(&mut tx, id).await?;
    tx.commit().await?;
    Ok(PayResponse::from(order))
}
```

- Reads go through a use case too, even when it only calls one repository function — one rule, and a natural place for the next rule.
- **Every response object is built in the use case** — including batch results (per-item failure codes and messages), export rows (CSV columns and labels) and page metadata. The handler only turns that object into bytes and headers (JSON body, CSV encoding/BOM, `Content-Disposition`, status code) and maps errors to HTTP.
- `entity`/`record` types never reach the API: the use case converts them into the response dto (a `From` impl in `dto/` is fine — the use case calls it).
- The name is `usecase`, not `service`: in Axum `Service` is the tower trait, and "service" is often already a domain word (service accounts, sending services).

#### Splitting a layer into a folder

Turn a layer file into a folder of the same name when it passes ~250 non-test lines or mixes responsibilities (§4). Keep the folder names below so every domain reads the same.

```text
<domain>/
  handler/
    mod.rs        re-exports only
    get.rs        list / detail / export (GET)
    create.rs     POST that creates
    update.rs     PUT / PATCH
    delete.rs     DELETE or POST …/delete
                  (or action names for non-CRUD endpoints: cancel.rs, resend.rs, charge.rs)
  usecase/
    mod.rs        re-exports only
    <action>.rs   one file per use case or tight group (create.rs, cancel.rs, charge.rs)
  repository/
    mod.rs        re-exports only
    entity.rs     table row types — one struct per table, columns as stored (names, nullability)
    record.rs     SELECT result types — joined, aggregated or partial rows (`query_as!` targets)
    <group>.rs    queries grouped by what they read/write (orders.rs, search.rs, stock.rs)
    sql/          very long statements as .sql files (`sqlx::query_file!`), named like the function
  dto/
    request.rs    request bodies and query parameters (serde, validation attributes)
    response.rs   response bodies (serde names as in the API spec)
```

- `entity` vs `record`: an `entity` mirrors a table and is used for inserts/updates and whole-row reads; a `record` is whatever a particular SELECT returns. Do not widen an entity to fit a join — add a record.
- Split a long query out of a group file into its own file (or `sql/`) before splitting the group by tables.
- Types used by two or more layers stay in `types.rs` (domain enums, ids, value objects); request/response shapes go to `dto/`; plain fixed values go to `constants.rs`.

## 4. Split rules

1. **Split inside the feature folder first.** When a file passes ~250 non-test lines or mixes two or more responsibilities, split it into responsibility-named files.
   - Large `types.rs`: `request.rs`, `response.rs`, rule names (`pricing.rs`, `grouping.rs`); in a web service domain, request/response shapes go to `dto/` and fixed values to `constants.rs` (§3)
   - Large `mod.rs` workflow: step names (`detail.rs`, `batch.rs`, `session.rs`); `mod.rs` keeps entry points and step order only.
2. **Used by two or more features of the same parent → move to that parent's root** (e.g. a provider's `client.rs`, `session.rs`).
3. **Used by two or more parents → move to a crate-level shared module**: `support/<role>.rs`, or `integrations/` (library: `src/http.rs`) when it talks to an external service.
4. **Several files → make a folder** (`x.rs` → `x/mod.rs` + children). Children default to `pub(super)`.
5. Name modules by role. No `utils`, `helpers`, `common`, `misc` modules or folders anywhere — shared helpers go to `support/`. No per-repo exceptions.
6. Move tests together with the code they cover.
7. If a file stays above ~250 lines unsplit, say why in the PR.

## 5. Long automation flows (browsers, multi-step auth)

- Shared tooling (e.g. `support/selenium/`): one file per responsibility — session lifecycle (`mod.rs`), options, waits, cookies, error classification.
- Service-specific flows: one file per screen or step (`login.rs`, `email.rs`, `wait.rs`, `page.rs`); `mod.rs` holds only the lifecycle and step order. Keep fragile selectors in the screen file or a `selectors.rs`.
- If one screen grows again, turn only that screen into a folder.

## 6. Verification

A structure-only PR does not change behavior: the same tests pass in the same number, and every supported feature combination builds.

## 7. Workspace (several crates)

One deploy unit is one crate. When a repo ships two or more (an API server and a worker, a server and a scheduled collector), make it **one Cargo workspace in one repo** — not separate repos for the DB code and each program, which would keep two copies of the schema and queries in step by hand.

```text
Cargo.toml          [workspace] members, [workspace.dependencies], [workspace.lints]
Cargo.lock          committed
migrations/         the only migrations folder (SQLx)
.sqlx/              offline query data for every crate
crates/
  server/           bin — HTTP API (web service layout, §3)
  worker/           bin — jobs, collectors (executable layout, §3)
  core/             lib — use cases and domain types both bins use
  repository/       lib — SQL: entity/record types and query functions
```

- **A bin crate never depends on another bin crate.** What both need moves into a lib crate.
- **Shared use cases go to `core` only when both bins use them**; otherwise they stay in the bin that uses them (§1 "share only what two or more places actually use").
- **`repository` does not know the web framework**: no Axum, extractors or `StatusCode` — connections in, entity/record types out. `core` does not know it either; HTTP stays in `server`.
- Migrations live in one place (root `migrations/`); every crate runs against the same schema.
- External dependency versions are declared once in the root `[workspace.dependencies]`; members write `serde = { workspace = true }`.
- Lints are declared once in `[workspace.lints]`; each member has `[lints] workspace = true` ([templates/lints.toml](templates/lints.toml)).
- Commands take `--workspace`: `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `cargo sqlx prepare --workspace -- --all-targets`.

### A crate from another repo

When a crate lives in its own repo (a shared API client library):

- Depend on it by git with a pinned `rev` (or tag): `client = { git = "https://github.com/<owner>/<repo>", rev = "<sha>" }`.
- Commit `Cargo.lock`, and build the Docker image with `--locked` so the image uses exactly the locked revision.
- Updating is an issue/PR **in the repo that depends on it** (bump `rev`, run checks), never a side effect of the library's own PR.

## 8. Finding things, checking a repo

Repo CLAUDE.md files carry no folder map: the fixed names above are the map. **Before creating a constant, helper or external client, search for one** — duplicates come from not looking.

| Looking for | Where |
|---|---|
| a domain's fixed value | `src/<domain>/constants.rs` (owner), then `src/constants.rs` (joint) |
| a shared helper | `src/support/` |
| an external API client | `src/integrations/<provider>/` (library: `src/<provider>/`) |
| DB pool / transaction / DB error alias | `src/db/` |

In a workspace, the same names under `crates/*/src/`.

```bash
grep -rn "PAGE_SIZE\|MAX_" --include=constants.rs src crates   # constants by name
ls src/support src/integrations crates/*/src/{support,integrations} 2>/dev/null
grep -rn "pub fn" src/support src/integrations                  # helper and client functions
```

Add to the owner's file when nothing fits; never copy a value or helper into a second place.

**Checking a repo**: `bash <harness>/docs/rust/templates/layer-check.sh` lists every violation of §3–4 and of status literals (exit 1). It checks each crate by its kind — server (depends on `axum`), bin (`main.rs`/`src/bin/`), lib (the rest) — and skips test code (`tests.rs`, `tests/`, the `#[cfg(test)]` part of a file). It runs in `verify` and in CI ([templates/rust-ci.yml](templates/rust-ci.yml)). For an existing repo, run it once and turn the list into that repo's own "align structure" issue.
