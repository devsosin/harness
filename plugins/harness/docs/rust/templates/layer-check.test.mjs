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
const clean = {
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

test('no src/ or crates/*/src/ is a usage error', () => {
  assert.equal(run({ 'README.md': '' }).code, 2);
});
