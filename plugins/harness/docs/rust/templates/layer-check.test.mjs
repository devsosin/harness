// node --test plugins/harness/docs/rust/templates/layer-check.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'layer-check.sh');

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'layer-check-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

function run(files) {
  const r = spawnSync('bash', [script, repo(files)], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

// Server + worker workspace laid out by the rules.
const axumToml = '[dependencies]\naxum = { workspace = true }\n';

const clean = {
  'crates/server/Cargo.toml': axumToml,
  'crates/server/src/main.rs': 'fn main() {}\n',
  'crates/server/src/orders/handler.rs': 'use axum::http::StatusCode;\nuse axum::extract::State;\n',
  'crates/server/src/orders/usecase.rs':
    '// sqlx stays in repository\nuse crate::db;\npub async fn pay(pool: &db::Pool) { let mut tx = db::begin(pool).await; repository::lock_order(&mut tx).await; tx.commit().await; }\n',
  'crates/server/src/orders/types.rs':
    '#[derive(Debug, Clone, Copy, sqlx::Type)]\n#[sqlx(type_name = "order_status", rename_all = "snake_case")]\npub enum OrderStatus { Paid }\n',
  'crates/server/src/orders/constants.rs': 'pub const PAGE_SIZE: i64 = 50;\n',
  'crates/server/src/db/mod.rs': 'pub type Pool = sqlx::PgPool;\npub type Tx = sqlx::Transaction<\'static, sqlx::Postgres>;\n',
  'crates/server/src/support/time.rs': 'pub fn now() {}\n',
  'crates/server/src/integrations/kakao/client.rs': 'use reqwest::Client;\n',
  'crates/worker/src/main.rs': 'fn main() {}\n',
  'crates/worker/src/integrations/backend/mod.rs': 'pub struct Backend(reqwest::Client);\n',
  'crates/repository/src/orders.rs':
    'pub async fn paid(c: &mut sqlx::PgConnection, s: OrderStatus) { sqlx::query!("SELECT id FROM orders WHERE status = $1", s); }\n',
  'crates/core/src/lib.rs': 'pub mod rules;\n',
};

test('workspace laid out by the rules passes', () => {
  const r = run(clean);
  assert.equal(r.code, 0, r.out);
});

test('single crate (src/) laid out by the rules passes', () => {
  const r = run({
    'src/main.rs': 'fn main() {}\n',
    'src/orders/repository.rs': 'pub async fn f(c: &mut sqlx::PgConnection) {}\n',
    'src/orders/usecase.rs': 'pub fn f() {}\n',
  });
  assert.equal(r.code, 0, r.out);
});

// Domain-first single crate: src/<domain>/{handler,usecase,repository}/ and sub-domains src/<domain>/<sub>/ (CLEAN_ARCHITECTURE §3).
const domainFirst = {
  'Cargo.toml': '[dependencies]\naxum = "0.8"\n',
  'src/main.rs': 'fn main() {}\n',
  'src/orders/handler/create.rs': 'use axum::extract::State;\n',
  'src/orders/usecase/pay.rs':
    'use crate::db;\npub async fn pay(pool: &db::Pool) -> Result<(), OrderError> { let mut tx = db::begin(pool).await?; repository::lock_order(&mut tx).await?; tx.commit().await?; Ok(()) }\n',
  'src/orders/repository/orders.rs':
    'pub async fn lock_order(c: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> { sqlx::query!("SELECT 1 FOR UPDATE").execute(c).await?; Ok(()) }\n',
  'src/orders/repository/mod.rs': 'mod orders;\npub use orders::*;\n',
  'src/orders/refunds/usecase.rs': 'pub async fn refund(tx: &mut db::Tx) -> Result<(), db::Error> { repository::insert(tx).await }\n',
  'src/orders/refunds/repository.rs': 'pub async fn insert(c: &mut sqlx::PgConnection) -> Result<(), sqlx::Error> { Ok(()) }\n',
  'src/orders/errors.rs': '#[derive(Debug, thiserror::Error)]\npub enum OrderError {\n    #[error("db")]\n    Db(#[from] db::Error),\n}\n',
  'src/orders/constants.rs': 'pub const PAGE_SIZE: i64 = 50;\n',
  'src/db/mod.rs':
    'pub mod enums;\npub type Pool = sqlx::PgPool;\npub type Tx = sqlx::Transaction<\'static, sqlx::Postgres>;\npub type Error = sqlx::Error;\npub async fn init(c: &mut sqlx::PgConnection) { sqlx::raw_sql("SET TIME ZONE \'UTC\'").execute(c).await; }\n',
  'src/db/enums.rs': 'macro_rules! string_enum { () => { impl sqlx::Type<sqlx::Postgres> for X {} } }\n',
  'src/worker/sender.rs': 'pub async fn tick(pool: &db::Pool) -> Result<(), db::Error> { let tx = db::begin(pool).await?; tx.commit().await }\n',
  'src/telemetry.rs': 'pub fn init() { EnvFilter::new("info,sqlx=warn"); } // keeps sqlx quiet\n',
};

test('domain-first crate with db:: aliases passes', () => {
  const r = run(domainFirst);
  assert.equal(r.code, 0, r.out);
});

const domainFirstViolations = {
  'query! in a sub-domain usecase': ['src/orders/refunds/usecase.rs', 'pub async fn f() { sqlx::query!("SELECT 1"); }\n', /refunds\/usecase\.rs:1:.*sqlx/],
  'sqlx::Error in errors.rs': ['src/orders/errors.rs', 'pub enum OrderError { Db(#[from] sqlx::Error) }\n', /errors\.rs:1:.*sqlx/],
  'sqlx pool in a worker': ['src/worker/sender.rs', 'pub async fn tick(pool: &sqlx::PgPool) {}\n', /sender\.rs:1:.*sqlx/],
  'sqlx impl in support/enums.rs': ['src/support/enums.rs', 'impl sqlx::Type<sqlx::Postgres> for X {}\n', /support\/enums\.rs:1:.*sqlx/],
  'connection init outside db/': ['src/state.rs', 'use sqlx::Executor;\n', /state\.rs:1:.*sqlx/],
};

for (const [name, [path, body, expected]] of Object.entries(domainFirstViolations)) {
  test(`domain-first: catches ${name}`, () => {
    const r = run({ ...domainFirst, [path]: body });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, expected);
  });
}

const violations = {
  'sqlx::query! in usecase': ['crates/server/src/orders/usecase.rs', 'pub async fn f() { sqlx::query!("SELECT 1"); }\n', /usecase\.rs:1:.*sqlx/],
  'sqlx type in usecase': ['src/orders/usecase/pay.rs', 'pub async fn f(tx: &mut sqlx::PgConnection) {}\n', /pay\.rs:1:.*sqlx/],
  'src/utils/ folder': ['crates/server/src/utils/time.rs', 'pub fn now() {}\n', /utils/],
  'helpers.rs file': ['src/orders/helpers.rs', 'pub fn f() {}\n', /helpers\.rs/],
  'mod common declaration': ['src/lib.rs', 'pub mod common;\n', /lib\.rs:1:.*common/],
  'reqwest outside integrations': ['crates/worker/src/backend/mod.rs', 'use reqwest::Client;\n', /backend\/mod\.rs:1:.*reqwest/],
  'axum in usecase': ['src/orders/usecase.rs', 'use axum::Json;\n', /usecase\.rs:1:.*axum/],
  'StatusCode in repository crate': ['crates/repository/src/x.rs', 'use http::StatusCode;\n', /x\.rs:1:.*StatusCode/],
  'axum in support': ['src/support/auth.rs', 'use axum::extract::Path;\n', /support\/auth\.rs:1:.*axum/],
  'axum in core crate': ['crates/core/src/rules.rs', 'use axum::Json;\n', /rules\.rs:1:.*axum/],
  'status literal in SQL': ['crates/repository/src/orders.rs', 'sqlx::query!("SELECT id FROM orders WHERE status = \'paid\'");\n', /orders\.rs:1:.*'paid'/],
  'status literal in .sql file': ['src/orders/repository/sql/paid.sql', "SELECT id FROM orders WHERE state IN ('a')\n", /paid\.sql:1/],
};

for (const [name, [path, body, expected]] of Object.entries(violations)) {
  test(`catches ${name}`, () => {
    const r = run({ ...clean, [path]: body });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, expected);
  });
}

// Single-crate API client library: providers directly in src/<provider>/ (CLEAN_ARCHITECTURE §3).
const library = {
  'src/lib.rs': 'pub mod errors;\npub mod solapi;\npub type Result<T> = std::result::Result<T, errors::Error>;\n',
  'src/http.rs': 'pub fn client() -> reqwest::Client { reqwest::Client::new() }\n',
  'src/solapi/mod.rs': 'pub struct Solapi(reqwest::Client);\n',
  'src/solapi/errors.rs': 'pub enum Error { Transport(reqwest::Error) }\n',
};

test('library with src/<provider>/ passes', () => {
  const r = run(library);
  assert.equal(r.code, 0, r.out);
});

test('library: catches reqwest in support/', () => {
  const r = run({ ...library, 'src/support/retry.rs': 'use reqwest::Error;\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /support\/retry\.rs:1:.*reqwest/);
});

test('bin crate still needs integrations/ for reqwest', () => {
  const r = run({ ...library, 'src/main.rs': 'fn main() {}\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /solapi\/mod\.rs:1:.*reqwest/);
});

test('library: catches axum', () => {
  const r = run({ ...library, 'src/solapi/webhook.rs': 'use axum::Json;\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /webhook\.rs:1:.*axum/);
});

// Test code is not checked: tests.rs, tests/ folders, and the #[cfg(test)] part of a file.
test('test code is skipped', () => {
  const r = run({
    ...domainFirst,
    'src/orders/usecase/tests.rs': 'use axum::http::StatusCode;\nuse sqlx::PgConnection;\n',
    'src/orders/usecase/tests/pay.rs': 'use sqlx::PgConnection;\n',
    'src/orders/usecase/pay.rs': 'pub fn pay() {}\n\n#[cfg(test)]\nmod tests {\n    use axum::http::StatusCode;\n    use sqlx::PgPool;\n}\n',
  });
  assert.equal(r.code, 0, r.out);
});

test('code above #[cfg(test)] is still checked', () => {
  const r = run({ ...domainFirst, 'src/orders/usecase/pay.rs': 'use sqlx::PgPool;\n#[cfg(test)]\nmod tests {}\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /pay\.rs:1:.*sqlx/);
});

// The crate-level errors module classifies DB errors for the HTTP response, in either file shape.
for (const path of ['src/errors.rs', 'src/errors/mod.rs']) {
  test(`server ${path} may name sqlx::Error`, () => {
    const r = run({ ...domainFirst, [path]: 'impl From<sqlx::Error> for ServerError { fn from(e: sqlx::Error) -> Self { todo!() } }\n' });
    assert.equal(r.code, 0, r.out);
  });
}

test('domain errors/mod.rs still uses db::Error', () => {
  const r = run({ ...domainFirst, 'src/orders/errors/mod.rs': 'pub enum OrderError { Db(#[from] sqlx::Error) }\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /orders\/errors\/mod\.rs:1:.*sqlx/);
});

test('bin: HTTP layer rules do not apply, reqwest rule does', () => {
  const bin = { 'src/main.rs': 'fn main() {}\n', 'src/support/time.rs': 'pub fn now() {}\n', 'src/integrations/backend/mod.rs': 'pub struct B(reqwest::Client);\n' };
  assert.equal(run(bin).code, 0);
  const r = run({ ...bin, 'src/collector/mod.rs': 'use reqwest::Client;\n' });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /collector\/mod\.rs:1:.*reqwest/);
});

test('no src/ or crates/*/src/ is a usage error', () => {
  assert.equal(run({ 'README.md': '' }).code, 2);
});
