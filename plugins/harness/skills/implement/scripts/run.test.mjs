// run.mjs: the command's own exit code, short output, everything in the log. Run: node --test <this file>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, utimesSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = join(dirname(fileURLToPath(import.meta.url)), 'run.mjs');
const skip = process.platform === 'win32' && 'needs bash on PATH';

function setup(t) {
  const TMPDIR = mkdtempSync(join(tmpdir(), 'run-'));
  t.after(() => rmSync(TMPDIR, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [RUN, '--', ...args], { encoding: 'utf8', env });
    const path = r.stdout.match(/^log: (.*)$/m)?.[1];
    return { code: r.status, out: r.stdout, path, log: path && readFileSync(path, 'utf8') };
  };
  // Prints the text and exits with the code.
  const says = (text, code) => {
    writeFileSync(join(TMPDIR, 'text'), text);
    return run(`cat '${join(TMPDIR, 'text')}'; exit ${code}`);
  };
  return { TMPDIR, env, run, says };
}

test('keeps the exit code, also of a command in a pipe', { skip }, (t) => {
  const { run } = setup(t);
  assert.equal(run('true').code, 0);
  assert.equal(run('sh', '-c', 'exit 7').code, 7);
  assert.equal(run('(echo a; exit 3) | tail -n 1').code, 3);
  assert.equal(run('no-such-command-x', 'y').code, 127);
  const killed = run('sh', '-c', 'kill -9 $$');
  assert.equal(killed.code, 137);
  assert.match(killed.out, /^exit: 137 \(SIGKILL\)/m);
});

test('arguments are passed as they are', { skip }, (t) => {
  assert.equal(setup(t).run('printf', '%s\n', 'a b', '$HOME;x').log, 'a b\n$HOME;x\n');
});

test('a long pass prints the last lines only, the log has everything', { skip }, (t) => {
  const { run } = setup(t);
  const r = run('for i in $(seq 1 5000); do echo "test t$i ... ok"; done; echo "error: expected by a test"; seq 1 30; echo err >&2');
  assert.equal(r.code, 0);
  assert.ok(r.out.length < 1000, r.out);
  assert.doesNotMatch(r.out, /failing parts|WARNING/);
  assert.match(r.out, /30\nerr\n$/);
  assert.equal(r.log.split('\n').length, 5033);
});

test('a failure far above the last lines is shown', { skip }, (t) => {
  const { says } = setup(t);
  const ok = Array.from({ length: 200 }, (_, i) => `test t${i} ... ok\n`).join('');
  const r = says(`${ok}test m::bad ... FAILED\n${ok}
failures:

---- m::bad stdout ----
thread 'm::bad' panicked at src/lib.rs:9:5:
assertion \`left == right\` failed
  left: 1
 right: 2

failures:
    m::bad

test result: FAILED. 400 passed; 1 failed; 0 ignored
${'later output\n'.repeat(50)}`, 101);
  assert.equal(r.code, 101);
  assert.match(r.out, /^201: test m::bad \.\.\. FAILED$/m);
  assert.match(r.out, /panicked at src\/lib\.rs:9:5/);
  assert.match(r.out, / right: 2/);
  assert.doesNotMatch(r.out, /\.\.\. ok/);
});

test('exit 0 with a failed test in the output warns', { skip }, (t) => {
  const r = setup(t).says(`not ok 1 - pays\n${'x\n'.repeat(40)}`, 0);
  assert.equal(r.code, 0);
  assert.match(r.out, /WARNING: exit 0/);
  assert.match(r.out, /^1: not ok 1 - pays$/m);
});

test('failing parts and long lines are capped', { skip }, (t) => {
  const { says } = setup(t);
  const r = says(`error: ${'y'.repeat(5000)}\n${'error: bad\n'.repeat(3000)}`, 1);
  assert.ok(r.out.length < 10_000, String(r.out.length));
  assert.match(r.out, /more matches in the log/);
});

test('counts of all cargo targets', { skip }, (t) => {
  const line = (p, g) => `test result: ok. ${p} passed; 0 failed; ${g} ignored; 0 measured; 0 filtered out\n${'\n'.repeat(30)}`;
  assert.match(setup(t).says(line(5, 1) + line(7, 0) + line(0, 0), 0).out, /3 targets: 12 passed, 0 failed, 1 ignored/);
});

test('old logs are deleted', { skip }, (t) => {
  const { run } = setup(t);
  const { path } = run('true');
  utimesSync(path, 1, 1);
  run('true');
  assert.ok(!existsSync(path));
});

test('the log path comes first, and a stop reaches the command', { skip, timeout: 20_000 }, async (t) => {
  const { env } = setup(t);
  const p = spawn(process.execPath, [RUN, '--', 'sleep', '60'], { env });
  let out = '';
  await new Promise((r) => p.stdout.on('data', (d) => { out += d; r(); }));
  assert.match(out, /^log: /);
  await new Promise((r) => setTimeout(r, 200));
  p.kill('SIGTERM');
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 143);
});
