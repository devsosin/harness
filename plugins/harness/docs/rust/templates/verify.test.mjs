// verify.sh: a pass is reused only for the same code. Real git, fake cargo and rustc. Run: node --test <this file>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const skip = process.platform === 'win32' && 'needs a POSIX shell on PATH';

const FAKE_CARGO = `#!/bin/sh
echo "$*" >> "$FAKE/calls"
case "$1" in
  metadata) cat "$FAKE/metadata" ;;
  test) [ ! -f "$FAKE/fail" ] || exit 1; echo 'test b::two ... ok'; echo 'test a::one ... ok'; echo 'test result: ok. 2 passed; 0 failed; 1 ignored; 0 measured' ;;
esac
`;

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  for (const d of [bin, join(repo, 'src'), join(repo, 'scripts'), join(repo, 'log')]) mkdirSync(d, { recursive: true });
  const exe = (name, text) => { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); };
  exe('cargo', FAKE_CARGO);
  exe('rustc', '#!/bin/sh\necho "rustc 1.99.0 (fake)"\n');
  copyFileSync(join(HERE, 'verify.sh'), join(repo, 'scripts/verify.sh'));
  writeFileSync(join(repo, 'Cargo.toml'), '[package]\nname = "x"\n');
  writeFileSync(join(repo, 'src/lib.rs'), 'pub fn a() {}\n');
  writeFileSync(join(repo, 'log/a.md'), 'x\n');
  const metadata = (manifest) => writeFileSync(join(dir, 'metadata'), JSON.stringify({ packages: [{ source: null, manifest_path: manifest }] }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  const commit = () => { git('add', '-A'); git('commit', '-q', '-m', 'x'); };
  commit();
  const run = (cwd = repo, env = {}) => {
    metadata(env.MANIFEST ?? join(cwd, 'Cargo.toml'));
    writeFileSync(join(dir, 'calls'), '');
    const r = spawnSync('bash', ['scripts/verify.sh'], {
      cwd, encoding: 'utf8',
      env: { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE: dir, HARNESS_DIR: join(HERE, '../../../../..'), VERIFY_FORCE: '', ...env },
    });
    return { code: r.status, out: r.stdout + r.stderr, tested: /^test/m.test(readFileSync(join(dir, 'calls'), 'utf8')) };
  };
  return { dir, repo, git, commit, run };
}

test('the same code is checked once, also from another worktree', { skip }, (t) => {
  const { dir, git, run } = setup(t);
  const first = run();
  assert.equal(first.code, 0, first.out);
  assert.ok(first.tested);
  const again = run();
  assert.equal(again.code, 0, again.out);
  assert.ok(!again.tested);
  assert.match(again.out, /already passed/);
  assert.match(again.out, /2 passed, 1 ignored/);
  const names = again.out.match(/^test names: (.*)$/m)[1];
  assert.equal(readFileSync(join(dir, 'repo', names), 'utf8'), 'test a::one ... ok\ntest b::two ... ok\n');
  git('worktree', 'add', '-q', '-b', 'w', join(dir, 'w'));
  assert.ok(!run(join(dir, 'w')).tested);
  assert.ok(run(undefined, { VERIFY_FORCE: '1' }).tested);
});

test('log and docs changes keep a pass, code changes do not', { skip }, (t) => {
  const { repo, commit, run } = setup(t);
  run();
  appendFileSync(join(repo, 'log/a.md'), 'more\n');
  assert.ok(!run().tested, 'uncommitted log line');
  commit();
  assert.ok(!run().tested, 'committed log line');
  appendFileSync(join(repo, 'src/lib.rs'), 'pub fn b() {}\n');
  const dirty = run();
  assert.ok(dirty.tested);
  assert.match(dirty.out, /uncommitted changes/);
  assert.ok(run().tested, 'a pass on uncommitted code is not kept');
  commit();
  assert.ok(run().tested);
  assert.ok(!run().tested);
});

test('failures and code outside the repo are never reused', { skip }, (t) => {
  const { dir, repo, run } = setup(t);
  writeFileSync(join(dir, 'fail'), '');
  const failed = run();
  assert.equal(failed.code, 1);
  assert.match(failed.out, /FAILED at step "Test"/);
  assert.ok(!existsSync(join(repo, '.git/harness-verify')));
  rmSync(join(dir, 'fail'));
  const MANIFEST = join(dir, 'sibling/Cargo.toml');
  assert.ok(run(undefined, { MANIFEST }).tested);
  assert.ok(run(undefined, { MANIFEST }).tested);
});
