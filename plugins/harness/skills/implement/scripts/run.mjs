#!/usr/bin/env node
// Runs one verify, test, e2e or build command with little output: everything goes to a log file; stdout gets the
// log's path, the exit code, the failing parts and the last lines. Exits with the command's own code.
// Usage: node run.mjs -- <command> [args...]
//        node run.mjs -- '<shell line>'      one argument: run by bash with pipefail (&&, |, VAR=1 cmd)
// Node 18+, no dependencies. Logs: <temp folder>/harness-run-<user>/, deleted after 7 days.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { constants, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

const LAST = 20;          // last lines
const AFTER = 12;         // lines shown after the start of a failure
const MAX_CHARS = 8000;   // failing parts in total
const MAX_LINE = 300;

// A failed test, whatever the exit code says (`cmd; echo done`, `cmd || true`).
const TEST_FAILED = /^\s*(test .* \.\.\. FAILED|not ok \d|✖ |✘ |× |FAIL(ED)?[\s:]|--- FAIL|● .* › )/;
// Where the explanation of a failure starts; only looked for after a non-zero exit.
const EXPLAINED = /^\s*(error(\[\w+\])?:|\S+: error\b|.*\berror TS\d+|---- .* stdout ----|.*\bpanicked at |(\w+\.)*\w*(Error|Exception)\b.*:|E\s{2,}\S|Diff in |npm ERR!|ERROR\b|FATAL\b|fatal:|\d+\) )|: FAILED\b|\bERR_[A-Z]/;
const ONE_LINE = /^\s*(test .* \.\.\. FAILED|error: test failed|npm ERR!)/;

const args = process.argv.slice(process.argv[2] === '--' ? 3 : 2);
if (args.length === 0) {
  console.error('usage: node run.mjs -- <command> [args...]');
  process.exit(2);
}

const dir = join(tmpdir(), `harness-run-${userInfo().username.replace(/\W/g, '_')}`);
mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const f of readdirSync(dir)) {
  try {
    if (Date.now() - statSync(join(dir, f)).mtimeMs > 7 * 86_400_000) rmSync(join(dir, f));
  } catch { /* another run deleted it */ }
}
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const log = join(dir, `${stamp}-${process.pid}.log`);
const fd = openSync(log, 'wx', 0o600);
console.log(`log: ${log}`);   // first, so a background run can be looked at

const start = Date.now();
const [cmd, rest] = args.length === 1 ? ['bash', ['-o', 'pipefail', '-c', args[0]]] : [args[0], args.slice(1)];
// The log is the command's own stdout and stderr: order kept, nothing buffered here.
const child = spawn(cmd, rest, { stdio: ['ignore', fd, fd] });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
child.on('error', (e) => {
  console.log(`exit: 127 (${e.message})`);
  process.exitCode = 127;
});
child.on('exit', (status, signal) => {
  closeSync(fd);
  const code = status ?? 128 + constants.signals[signal];
  report(code, signal);
  process.exitCode = code;
});

function report(code, signal) {
  const lines = readFileSync(log, 'utf8')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => l.replace(/\r$/, '').replace(/^.*\r/, ''));   // progress bars: the last state
  console.log(`exit: ${code}${signal ? ` (${signal})` : ''}, ${Math.round((Date.now() - start) / 1000)}s, ${lines.length} lines`);

  const tail = Math.max(0, lines.length - LAST);
  const shown = new Set();
  const failing = [];
  lines.forEach((l, i) => {
    if (!TEST_FAILED.test(l) && !(code !== 0 && EXPLAINED.test(l))) return;
    failing.push(i);
    const end = ONE_LINE.test(l) ? i : i + AFTER;
    for (let j = i; j <= end && j < tail; j++) shown.add(j);
  });
  if (failing.length && code === 0) console.log('WARNING: exit 0, but the output has failed tests');
  if (shown.size) {
    console.log('---- failing parts (line: text) ----');
    let chars = 0;
    let prev = -1;
    for (const i of [...shown].sort((a, b) => a - b)) {
      if (!lines[i].trim()) continue;
      const text = `${i + 1}: ${cut(lines[i])}`;
      if ((chars += text.length + 1) > MAX_CHARS) {
        console.log(`... cut at line ${i + 1}; ${failing.filter((f) => f >= i).length} more matches in the log`);
        break;
      }
      if (prev >= 0 && lines.slice(prev + 1, i).some((l) => l.trim())) console.log('...');
      console.log(text);
      prev = i;
    }
  }

  // Cargo prints one result per target, so the last lines alone do not hold the counts.
  const results = lines.map((l) => l.match(/^test result: .*? (\d+) passed; (\d+) failed; (\d+) ignored/)).filter(Boolean);
  if (results.length > 1) {
    const [p, f, g] = [1, 2, 3].map((n) => results.reduce((sum, r) => sum + Number(r[n]), 0));
    console.log(`cargo test, ${results.length} targets: ${p} passed, ${f} failed, ${g} ignored`);
  }
  console.log(`---- last ${lines.length - tail} lines ----`);
  for (const l of lines.slice(tail)) console.log(cut(l));
}

function cut(l) {
  return l.length > MAX_LINE ? `${l.slice(0, MAX_LINE)}… (+${l.length - MAX_LINE})` : l;
}
