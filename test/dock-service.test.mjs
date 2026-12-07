import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { desktopSocketUrl, readJson } from '../lib/common.mjs';
import { dockSettings, maintainDock } from '../lib/dock-service.mjs';

test('login and periodic Dock repair, explicit socket, changed build, conflicts and uninstall', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cma-login-'));
  // Darwin has a short Unix socket pathname limit.
  const socketDir = fs.mkdtempSync('/tmp/cma-sock-');
  const socket = path.join(socketDir, 'rpc');
  const server = net.createServer(client => client.end());
  try {
    server.listen(socket); await once(server, 'listening');
    const desktop = { app: '/fixture', build: '33981', version: '26.1201.41126' };
    const config = { socket, cli: '/fixture/codex' };
    const settings = dockSettings(config, dir, desktop, true, '/example/plugins/cache/test-market/codex-multi-access/0.5.0');
    assert.equal(settings.marketplace, 'test-market');
    assert.equal(dockSettings(config, dir, desktop, false, '/checkout/codex-multi-access').marketplace, null);
    const env = new Map();
    const key = 'CODEX_APP_SERVER_WS_URL';
    const url = desktopSocketUrl(socket);
    let sets = 0, starts = 0, online = true, present = true, removed = false, build = desktop.build;
    const ops = {
      gui(command, name, value) {
        if (command === 'managername') return 'Aqua';
        if (command === 'getenv') return env.get(name) ?? '';
        if (command === 'unsetenv') return env.delete(name);
        assert.equal(command, 'setenv'); sets++; env.set(name, value);
      },
      present: () => present, build: () => build, listening: () => online,
      info: () => ({ status: online ? 'running' : 'stopped' }),
      start: () => { starts++; online = true; },
      remove: () => { removed = true; }
    };
    const check = () => maintainDock(dir, settings, ops);
    assert.equal(await check(), 'ready'); assert.equal(env.get(key), url);
    assert.equal(await check(), 'ready'); assert.equal(sets, 1);
    env.clear(); online = false;
    assert.equal(await check(), 'ready'); assert.equal(starts, 1); assert.equal(env.get(key), url);
    env.set(key, 'external');
    assert.equal(await check(), 'external'); assert.equal(env.get(key), 'external');
    env.clear(); online = false;
    assert.equal(await maintainDock(dir, { ...settings, canonical: false }, ops), 'waiting-for-socket');
    assert.equal(starts, 1);
    online = true;
    await check();
    build = 'new-build';
    assert.equal(await check(), 'build-changed'); assert.equal(env.has(key), false);
    build = desktop.build;
    await check();
    present = false;
    assert.equal(await check(), 'removed');
    assert.equal(removed, true); assert.equal(env.has(key), false);
    assert.equal(readJson(dir, 'dock-route.json'), null);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true }); fs.rmSync(socketDir, { recursive: true });
  }
});
