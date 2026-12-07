import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { statePath, ROOT, validateEndpoint, validatePort, quote, launchCommand, identityMatches,
  privateDir, writeJson, readJson } from '../lib/common.mjs';
import { updateDockRoute } from '../lib/dock.mjs';

test('rejects non-loopback transports and invalid ports', () => {
  for (const e of ['ws://0.0.0.0:80/rpc', 'ws://example.com:80/rpc', 'wss://127.0.0.1:80/rpc', 'ws://127.0.0.1:0/rpc', 'ws://127.0.0.1:65536/rpc', 'ws://127.0.0.1:80/rpc?secret=1']) assert.throws(() => validateEndpoint(e));
  assert.equal(validateEndpoint('ws://127.0.0.1:4500/rpc'), 'ws://127.0.0.1:4500/rpc');
  for (const p of [-1, 65536, NaN, 1.2, '80']) assert.throws(() => validatePort(p));
});
test('runtime state cannot be placed inside the distributed package or a broad root', () => {
  for (const p of [ROOT, path.join(ROOT, 'data'), '/', os.homedir(), os.tmpdir()]) assert.throws(() => statePath(p));
});
test('printed launch command shell-quotes paths without executing them', () => {
  assert.equal(quote("a'b"), "'a'\"'\"'b'");
  const cmd = launchCommand('/Applications/My ChatGPT.app', 'ws://127.0.0.1:4500/rpc');
  assert.ok(cmd.endsWith("-a '/Applications/My ChatGPT.app'"));
  assert.ok(cmd.includes("'CODEX_APP_SERVER_WS_URL=ws://127.0.0.1:4500/rpc'"));
});
test('process identity requires product, path, state directory and unique instance', () => {
  const instance = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const state = { product: 'codex-multi-access', pid: 123, worker: path.join(ROOT, 'lib/worker.mjs'), instance, stateDir: '/safe/state' };
  const args = `node ${state.worker} --state-dir /safe/state --instance ${instance}`;
  assert.equal(identityMatches(state, args, '/safe/state'), true);
  assert.equal(identityMatches(state, 'node unrelated.mjs', '/safe/state'), false);
  assert.equal(identityMatches({ ...state, instance: 'wrong' }, args, '/safe/state'), false);
  const other = { ...state, worker: '/another-installation/lib/worker.mjs' };
  assert.equal(identityMatches(other, `node ${other.worker} --state-dir /safe/state --instance ${instance}`, '/safe/state'), false);
});
test('state is private and refuses symlink files and public directories', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cma-common-'));
  try {
    privateDir(dir); writeJson(dir, 'state.json', { x: 1 });
    assert.deepEqual(readJson(dir, 'state.json'), { x: 1 });
    assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o777, 0o600);
    fs.symlinkSync(path.join(dir, 'state.json'), path.join(dir, 'link.json'));
    assert.throws(() => readJson(dir, 'link.json'));
    fs.chmodSync(dir, 0o755); assert.throws(() => privateDir(dir)); fs.chmodSync(dir, 0o700);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('Dock routing changes only its own GUI setting and can be undone after logout or daemon shutdown', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cma-dock-'));
  const env = new Map();
  const key = 'CODEX_APP_SERVER_WS_URL';
  const url = 'ws+unix://localhost/disposable.sock:/rpc';
  const gui = (command, name, value) => {
    switch (command) {
      case 'managername': return 'Aqua';
      case 'getenv': return env.get(name) ?? '';
      case 'setenv': env.set(name, value); return '';
      case 'unsetenv': env.delete(name); return '';
      default: throw new Error('Unexpected launchctl command');
    }
  };
  const enable = () => updateDockRoute(dir, dir, url, gui);
  const disable = () => updateDockRoute(dir, dir, null, gui);
  try {
    assert.throws(() => updateDockRoute(dir, dir, url, () => 'Background'), /graphical login/);
    env.set('CODEX_APP_SERVER_FORCE_CLI', '1');
    assert.throws(enable, /forces CLI/);
    env.delete('CODEX_APP_SERVER_FORCE_CLI');
    env.set(key, 'different');
    assert.throws(enable, /different Desktop route/);
    env.set(key, url);
    assert.equal(enable().managedByThisSetup, false);
    assert.equal(disable().changed, false);
    assert.equal(env.get(key), url);
    env.clear();
    assert.equal(enable().changed, true);
    assert.equal(env.get(key), url);
    assert.equal(enable().changed, false);
    assert.throws(() => updateDockRoute(dir, dir + '-other', null, gui), /state directory/);
    env.set(key, 'different');
    assert.throws(disable, /preserved/);
    assert.equal(env.get(key), 'different');
    env.clear(); // macOS logout
    assert.equal(disable().changed, false);
    assert.equal(readJson(dir, 'dock-route.json'), null);
    enable();
    assert.equal(disable().changed, true);
    assert.equal(env.has(key), false);
    assert.equal(disable().changed, false);
  } finally { fs.rmSync(dir, { recursive: true }); }
});
