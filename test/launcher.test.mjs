import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { ROOT } from '../lib/common.mjs';
import { parseLaunchArgs, nativeArgs, runNative } from '../lib/launcher.mjs';

const exec = promisify(execFile);
const id = '11111111-2222-3333-4444-555555555555';
const fixture = path.join(ROOT, 'test/fixtures/fake-cli.mjs');
const script = path.join(ROOT, 'scripts/shared-session.mjs');

test('shared launcher preserves TUI flags and literal prompts without shell interpretation', () => {
  const prompt = 'exec $(not-a-command) `not-a-command`\n--no-daemon';
  const options = parseLaunchArgs(['--resume', id, '--prompt', prompt, '--', '-C', '/work/with spaces', '-c', 'key="a b"', '--model=test']);
  assert.deepEqual(nativeArgs(options, '/safe/daemon.sock'), ['--remote', 'unix:///safe/daemon.sock', '-C', '/work/with spaces', '-c', 'key="a b"', '--model=test', 'resume', id, '--', prompt]);
  assert.deepEqual(nativeArgs(parseLaunchArgs([]), '/safe/daemon.sock'), ['--remote', 'unix:///safe/daemon.sock']);
});

test('shared launcher refuses routing overrides, subcommands and ambiguous arguments', () => {
  for (const arg of ['--no-daemon', '--remote', '--remote=unix:///other', '--remote-auth-token-env=TOKEN', 'exec', 'delete', 'resume', '--unsupported']) {
    assert.throws(() => parseLaunchArgs(['--', arg]));
  }
  for (const argv of [['--resume', ''], ['--codex', ''], ['--resume', '--last'], ['--check', '--start-daemon'], ['--check', '--check'], ['--', '-m'], ['--', '--model='], ['--socket', '/other']]) {
    assert.throws(() => parseLaunchArgs(argv));
  }
});

test('native child receives argv exactly once and preserves its failure exit code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cma-child-'));
  const capture = path.join(dir, 'calls.jsonl');
  try {
    const args = [fixture, '--remote', 'unix:///fixture.sock', '--', 'literal $(text)'];
    assert.equal(await runNative(process.execPath, args, { stdio: 'ignore', env: { ...process.env, CMA_FIXTURE_CAPTURE: capture, CMA_FIXTURE_EXIT: '23' } }), 23);
    assert.deepEqual(fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse), [args.slice(1)]);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('read-only launcher preflight fails closed and never starts a session', { skip: process.platform !== 'darwin', timeout: 30000 }, async () => {
  const dir = fs.mkdtempSync('/private/tmp/cma-launcher-');
  const socket = path.join(dir, 'daemon.sock');
  const capture = path.join(dir, 'calls.jsonl');
  // Use an executable fixture without a shell and without any real Codex state.
  const cli = path.join(dir, 'fake codex');
  fs.copyFileSync(fixture, cli); fs.chmodSync(cli, 0o700);
  const server = http.createServer();
  const ws = new WebSocketServer({ server });
  let remote = 'connected', loaded = true;
  const methods = [];
  ws.on('connection', client => client.on('message', raw => {
    const msg = JSON.parse(raw); if (!msg.id) return;
    methods.push(msg.method);
    if (msg.params === undefined) {
      client.send(JSON.stringify({ id: msg.id, error: { code: -32600, message: 'params required' } })); return;
    }
    const results = { initialize: { userAgent: 'fake/1' }, 'remoteControl/status/read': { status: remote },
      'thread/loaded/list': { data: loaded ? [id] : [] }, 'thread/read': { thread: { id, status: { type: loaded ? 'idle' : 'notLoaded' } } } };
    client.send(JSON.stringify({ id: msg.id, result: results[msg.method] ?? {} }));
  }));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve); });
  const env = { ...process.env, HOME: dir, CMA_FIXTURE_SOCKET: socket, CMA_FIXTURE_CAPTURE: capture };
  const call = (args = [], overrides = {}) => exec(process.execPath, [script, '--codex', cli, ...args], { env: { ...env, ...overrides }, timeout: 10000 });
  try {
    const checked = await call(['--check', '--resume', id, '--prompt', 'PRIVATE_PROMPT']);
    const report = JSON.parse(checked.stdout);
    assert.equal(report.endpoint, 'unix://' + socket);
    assert.equal(report.thread.loaded, true);
    assert.equal(report.privateFallback, false);
    assert.equal(report.mobileUiVerified, false);
    assert.ok(!checked.stdout.includes('PRIVATE_PROMPT'));
    loaded = false;
    const saved = JSON.parse((await call(['--check', '--resume', id])).stdout);
    assert.equal(saved.thread.loaded, false);
    assert.ok(saved.warnings.some(w => w.includes('standalone writer')));
    remote = 'disabled';
    await assert.rejects(call(['--check']), /Host Remote is disabled/);
    const local = JSON.parse((await call(['--check', '--allow-remote-off'])).stdout);
    assert.equal(local.remote, 'disabled'); assert.equal(local.warnings.length, 1);
    await assert.rejects(call(['--check'], { CMA_FIXTURE_STATUS: 'stopped' }), /Shared daemon is not running/);
    await assert.rejects(call(['--check', '--start-daemon']), /read-only/);
    await assert.rejects(call(['--start-daemon']), /interactive terminal/);
    await assert.rejects(call(['--check'], { CMA_FIXTURE_SOCKET: path.join(dir, 'missing.sock') }), /ENOENT/);
    assert.ok(methods.every(method => ['initialize', 'remoteControl/status/read', 'thread/loaded/list', 'thread/read'].includes(method)));
    const calls = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(calls.every(args => JSON.stringify(args) === '["--help"]' || JSON.stringify(args) === '["app-server","daemon","version"]'));

    // Exercise the real TTY gate and native launch, never the real CLI/account.
    remote = 'connected'; loaded = true;
    const tty = (args, overrides = {}) => exec('python3', [path.join(ROOT, 'test/fixtures/pty-run.py'), process.execPath, script, '--codex', cli, ...args],
      { env: { ...env, CMA_FIXTURE_EXIT: '0', ...overrides }, timeout: 10000 });
    await tty(['--resume', id, '--prompt', 'literal $(text)', '--', '-C', '/work/with spaces']);
    let all = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(all.at(-1), ['--remote', 'unix://' + socket, '-C', '/work/with spaces', 'resume', id, '--', 'literal $(text)']);
    const daemonState = path.join(dir, 'daemon-state');
    fs.writeFileSync(daemonState, 'stopped');
    await tty(['--start-daemon'], { CMA_FIXTURE_STATUS_FILE: daemonState });
    all = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(all.filter(a => JSON.stringify(a) === '["app-server","daemon","start"]').length, 1);
    assert.deepEqual(all.at(-1), ['--remote', 'unix://' + socket]);
    await assert.rejects(tty([], { CMA_FIXTURE_EXIT: '23' }), e => e.code === 23);
    const after = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(after.length - all.length, 3, 'one help, one version, one native launch; no fallback/retry');
  } finally {
    for (const client of ws.clients) client.terminate();
    await new Promise(resolve => ws.close(resolve));
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true });
  }
});

test('configure, attach and launch agree when discovery points to a different daemon', { skip: process.platform !== 'darwin' }, async t => {
  const dir = fs.mkdtempSync('/private/tmp/cma-two-daemons-');
  const selected = path.join(dir, 'selected.sock');
  const discovered = path.join(dir, 'discovered.sock');
  const cli = path.join(dir, 'codex');
  const capture = path.join(dir, 'calls.jsonl');
  const calls = new Map();
  const servers = [];
  t.after(async () => {
    for (const { server, ws } of servers) {
      for (const client of ws.clients) client.terminate();
      await new Promise(resolve => ws.close(resolve));
      await new Promise(resolve => server.close(resolve));
    }
    fs.rmSync(dir, { recursive: true });
  });
  for (const socket of [selected, discovered]) {
    calls.set(socket, []);
    const server = http.createServer();
    const ws = new WebSocketServer({ server });
    ws.on('connection', client => client.on('message', raw => {
      const msg = JSON.parse(raw);
      if (!msg.id) return;
      calls.get(socket).push(msg.method);
      const result = msg.method === 'initialize' ? { userAgent: 'fixture' } : { status: 'connected' };
      client.send(JSON.stringify({ id: msg.id, result }));
    }));
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve); });
    servers.push({ server, ws });
  }
  fs.copyFileSync(fixture, cli);
  fs.chmodSync(cli, 0o700);
  const env = { ...process.env, HOME: dir, CMA_FIXTURE_SOCKET: discovered, CMA_FIXTURE_CAPTURE: capture, CMA_FIXTURE_EXIT: '0' };
  const manage = path.join(ROOT, 'scripts/multi-access.mjs');
  const run = (program, ...args) => exec(process.execPath, [program, ...args], { env, timeout: 10000 });
  const configDir = path.join(dir, 'state');
  const app = path.join(dir, 'Fixture.app');
  fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents/Info.plist'), '<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>fixture</string><key>CFBundleVersion</key><string>1</string></dict></plist>');
  const configure = (...args) => run(manage, 'configure', '--codex', cli, '--socket', selected, '--desktop-app', app, ...args);
  const expected = 'unix://' + selected;

  await configure();
  assert.equal(JSON.parse((await run(script, '--check')).stdout).endpoint, expected);
  const flags = ['--state-dir', configDir];
  await configure(...flags);
  assert.ok((await run(manage, 'attach-command', ...flags)).stdout.includes(expected));
  const check = () => run(script, '--check', ...flags);
  assert.equal(JSON.parse((await check()).stdout).endpoint, expected);
  await exec('python3', [path.join(ROOT, 'test/fixtures/pty-run.py'), process.execPath, script, ...flags], { env });
  const invocations = fs.readFileSync(capture, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(invocations.at(-1), ['--remote', expected]);

  // Existing schema-1 configurations predate socketSource.
  const saved = path.join(configDir, 'config.json');
  const config = JSON.parse(fs.readFileSync(saved, 'utf8'));
  delete config.socketSource;
  fs.writeFileSync(saved, JSON.stringify(config));
  assert.equal(JSON.parse((await check()).stdout).endpoint, expected);
  assert.ok(calls.get(selected).includes('initialize'));
  fs.unlinkSync(selected);
  await assert.rejects(check(), /ENOENT/);
  await assert.rejects(run(script, '--check', '--state-dir', path.join(dir, 'missing')), /No v1 configuration/);
  assert.deepEqual(calls.get(discovered), []);
});
