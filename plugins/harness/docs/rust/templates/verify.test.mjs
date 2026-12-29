// verify.sh: a pass is reused only for the same code; failed tests can be run again alone; one heavy turn per run.
// Real git, fake cargo, rustc, docker, heavy. Run: node --test <this file>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const skip = process.platform === 'win32' && 'needs a POSIX shell on PATH';

const FAKE_CARGO = `#!/bin/sh
echo "$*" >> "$FAKE/calls"
case "$1" in
  metadata) cat "$FAKE/metadata" ;;
  test) [ ! -f "$FAKE/fail" ] || { cat "$FAKE/fail"; exit 1; }; echo 'test b::two ... ok'; echo 'test a::one ... ok'; echo 'test result: ok. 2 passed; 0 failed; 1 ignored; 0 measured' ;;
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
  const run = (cwd = repo, env = {}, args = []) => {
    metadata(env.MANIFEST ?? join(cwd, 'Cargo.toml'));
    writeFileSync(join(dir, 'calls'), '');
    writeFileSync(join(dir, 'heavy'), '');
    const r = spawnSync('bash', ['scripts/verify.sh', ...args], {
      cwd, encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE: dir, HARNESS_DIR: join(HERE, '../../../../..'), VERIFY_FORCE: '',
        VERIFY_TURN: '', AGENT_HUB_HEAVY_HELD: '1', ...env },   // HELD: a real heavy on PATH is not used
    });
    const calls = readFileSync(join(dir, 'calls'), 'utf8');
    const turns = readFileSync(join(dir, 'heavy'), 'utf8').split('\n').filter(Boolean);
    return { code: r.status, out: r.stdout + r.stderr, calls, turns, tested: /^test/m.test(calls) };
  };
  return { dir, repo, exe, git, commit, run };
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

// What cargo prints when a target fails; the first "failures:" part shows a test's own output.
const failure = (target, ...names) => `running 3 tests
test x ... FAILED

failures:

---- x stdout ----
failures:
    not a test name

failures:
${names.map((n) => `    ${n}\n`).join('')}
test result: FAILED. 1 passed; ${names.length} failed; 0 ignored

error: test failed, to rerun pass \`${target}\`
`;

test('failed tests: prints the command that runs only those', { skip }, (t) => {
  const { dir, run } = setup(t);
  writeFileSync(join(dir, 'fail'), failure('-p a --lib', 'm::one', 'm::two'));
  assert.match(run().out, /^  cargo test -p a --lib -- --exact m::one m::two$/m);
  writeFileSync(join(dir, 'fail'), failure('-p a --doc', 'src/lib.rs - f (line 1)'));
  const cmd = run().out.match(/^  cargo test (-p a --doc .*)$/m)[1];
  const words = execFileSync('bash', ['-c', `printf '%s\\n' ${cmd}`], { encoding: 'utf8' });
  assert.equal(words, '-p\na\n--doc\n--\n--exact\nsrc/lib.rs - f (line 1)\n');
  writeFileSync(join(dir, 'fail'), 'error: could not compile `a` (lib test) due to 1 previous error\n');
  assert.doesNotMatch(run().out, /run only the failed/);
});

test('prints one line per step and only the failing part; the full output is in the log', { skip }, (t) => {
  const { dir, repo, run } = setup(t);
  const log = () => readFileSync(join(repo, '.git/harness-verify.log'), 'utf8');
  const passed = run();
  assert.doesNotMatch(passed.out, /test a::one/);
  assert.match(log(), /test a::one \.\.\. ok/);
  const noise = 'test ok ... ok\n'.repeat(500);
  writeFileSync(join(dir, 'fail'), noise + failure('-p a --lib', 'm::one'));
  const failed = run(undefined, { VERIFY_FORCE: '1' });
  assert.equal(failed.code, 1);
  assert.doesNotMatch(failed.out, /test ok/);
  assert.match(failed.out, /---- x stdout ----/);
  assert.match(failed.out, /Full output: .*harness-verify\.log/);
  assert.ok(log().includes(noise));
  writeFileSync(join(dir, 'fail'), `error[E0308]: mismatched types\n${'x\n'.repeat(300)}`);
  const compile = run(undefined, { VERIFY_FORCE: '1' }).out;
  assert.match(compile, /E0308/);
  assert.match(compile, /201 more lines/);
});

test('a migration that fails stops the run, also when a later one passes', { skip }, async (t) => {
  const { repo, exe, commit, run } = setup(t);
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  exe('docker', `#!/bin/sh
case "$1" in port) echo "127.0.0.1:${server.address().port}" ;; inspect) echo 127.0.0.1 ;; exec) case "$*" in *psql*) ! grep bad ;; esac ;; esac
`);
  mkdirSync(join(repo, 'migrations'));
  writeFileSync(join(repo, 'migrations/1.sql'), 'bad;\n');
  writeFileSync(join(repo, 'migrations/2.sql'), 'select 1;\n');
  commit();
  const r = run();
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAILED at step "Schema"/);
});

test('with a DB: the printed command brings its own and records no pass', { skip }, async (t) => {
  const { dir, repo, exe, commit, run } = setup(t);
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  exe('docker', `#!/bin/sh
echo "$*" >> "$FAKE/docker"
case "$1" in port) echo "127.0.0.1:${server.address().port}" ;; inspect) echo 127.0.0.1 ;; exec) case "$*" in *psql*) cat ;; esac ;; esac
`);
  mkdirSync(join(repo, 'migrations'));
  writeFileSync(join(repo, 'migrations/1.sql'), 'select 1;\n');
  commit();
  writeFileSync(join(dir, 'fail'), failure('-p a --test db', 'one'));
  assert.match(run().out, /^  scripts\/verify\.sh --only -p a --test db -- --exact one$/m);
  rmSync(join(dir, 'fail'));
  writeFileSync(join(dir, 'docker'), '');
  const args = ['--only', '-p', 'a', '--test', 'db', '--', '--ignored', '--test-threads=1', '--exact', 'one'];
  const only = run(undefined, {}, args);
  assert.equal(only.code, 0, only.out);
  assert.equal(only.calls, `test ${args.slice(1).join(' ')}\n`);
  assert.match(only.out, /Not a verify pass/);
  const docker = readFileSync(join(dir, 'docker'), 'utf8');
  assert.match(docker, /psql/);
  assert.match(docker, /^rm -f verify-pg-/m);
  assert.ok(!existsSync(join(repo, '.git/harness-verify')));
});

// heavy as in agent-hub: runs the command, with HELD when the queue is on.
const heavy = (held) => `#!/bin/sh
echo "$*" >> "$FAKE/heavy"
${held ? 'export AGENT_HUB_HEAVY_HELD=1' : ''}
exec "$@"
`;
const TURN = ['bash scripts/verify.sh'];

test('heavy: one turn for a run, none when the code already passed', { skip }, (t) => {
  const { dir, exe, run } = setup(t);
  exe('heavy', heavy(true));
  const TMPDIR = join(dir, 'tmp');
  mkdirSync(TMPDIR);
  const first = run(undefined, { AGENT_HUB_HEAVY_HELD: '', TMPDIR });
  assert.equal(first.code, 0, first.out);
  assert.ok(first.tested);
  assert.deepEqual(first.turns, TURN);
  assert.deepEqual(readdirSync(TMPDIR), [], 'temp folders are removed');
  const again = run(undefined, { AGENT_HUB_HEAVY_HELD: '' });
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /already passed/);
  assert.deepEqual(again.turns, []);
  assert.deepEqual(run(undefined, { AGENT_HUB_HEAVY_HELD: 'light', VERIFY_FORCE: '1' }).turns, TURN, 'a light turn is not enough');
  const held = run(undefined, { VERIFY_FORCE: '1' });
  assert.ok(held.tested);
  assert.deepEqual(held.turns, [], 'inside a full turn');
});

test('heavy with its queue off: still one re-run, failures keep their exit code', { skip }, (t) => {
  const { dir, exe, run } = setup(t);
  exe('heavy', heavy(false));
  writeFileSync(join(dir, 'fail'), '');
  const failed = run(undefined, { AGENT_HUB_HEAVY_HELD: '' });
  assert.equal(failed.code, 1, failed.out);
  assert.deepEqual(failed.turns, TURN);
  rmSync(join(dir, 'fail'));
  const passed = run(undefined, { AGENT_HUB_HEAVY_HELD: '' });
  assert.equal(passed.code, 0, passed.out);
  assert.ok(passed.tested);
  assert.deepEqual(passed.turns, TURN);
});
