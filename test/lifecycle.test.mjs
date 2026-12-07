import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import WebSocket, { WebSocketServer } from 'ws';
import { once } from 'node:events';
import { ROOT, readJson, writeJson } from '../lib/common.mjs';
import { probe } from '../lib/rpc.mjs';
const exec = promisify(execFile);
const threadId = '11111111-2222-3333-4444-555555555555';

test('isolated local lifecycle, stable port, redaction and daemon preservation', { skip: process.platform !== 'darwin', timeout: 60000 }, async () => {
  // Short socket path for the macOS Unix-domain path limit; no real accounts/daemon used.
  const dir = fs.mkdtempSync('/private/tmp/cma-lifecycle-');
  const socket = path.join(dir, 'daemon.sock');
  const data = path.join(dir, 'state');
  const server = http.createServer();
  const ws = new WebSocketServer({ server });
  const requests = [];
  ws.on('connection', client => client.on('message', raw => {
    const msg = JSON.parse(raw); if (!msg.id) return;
    if (msg.params === undefined) {
      client.send(JSON.stringify({ id: msg.id, error: { code: -32600, message: 'Request params are required' } }));
      return;
    }
    requests.push(msg.method);
    const results = {
      initialize: { userAgent: 'isolated-test-fixture/1' },
      'remoteControl/status/read': { status: 'disabled' },
      'thread/loaded/list': { data: [threadId] },
      'thread/read': { thread: { id: threadId, status: { type: 'idle' } } },
      'thread/resume': {}, 'thread/unsubscribe': {},
    };
    client.send(JSON.stringify({ id: msg.id, result: results[msg.method] ?? {} }));
    if (msg.method === 'thread/resume') {
      client.send(JSON.stringify({ method: 'item/completed', params: { threadId: 'other', item: { text: 'OTHER_SECRET' } } }));
      client.send(JSON.stringify({ method: 'item/completed', params: { threadId, turnId: 'test-turn', item: { id: 'test-item', type: 'agentMessage', text: 'MA_abcdef123456_MY_SECRET' }, error: { code: 999, message: 'PRIVATE_ERROR' } } }));
    }
  }));
  await new Promise(resolve => server.listen(socket, resolve));
  writeJson(data, 'config.json', { schema: 1, cli: process.execPath, socket, port: 0, desktopApp: null });
  const call = async (cmd, ...args) => exec(process.execPath, [path.join(ROOT, 'scripts/multi-access.mjs'), cmd, '--state-dir', data, ...args], { timeout: 18000 });
  let blocker;
  try {
    const app = path.join(dir, 'Fixture.app');
    fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(app, 'Contents/Info.plist'), `<plist version="1.0"><dict>
      <key>CFBundleShortVersionString</key><string>26.1123.101703</string>
      <key>CFBundleVersion</key><string>33106</string></dict></plist>`);
    const direct = JSON.parse((await call('desktop-command', '--direct', '--desktop-app', app)).stdout);
    const expected = 'ws+unix://localhost' + socket + ':/rpc';
    assert.ok(direct.command.includes("'CODEX_APP_SERVER_WS_URL=" + expected + "'"));
    assert.ok(direct.command.includes('--env CODEX_APP_SERVER_FORCE_CLI=0'));
    const client = new WebSocket(expected, { handshakeTimeout: 1500 });
    try { await once(client, 'open'); } finally { client.terminate(); }
    assert.equal(JSON.parse((await call('verify', '--direct', '--thread', threadId)).stdout).thread.id, threadId);
    assert.equal(readJson(data, 'worker.json'), null);
    const first = JSON.parse((await call('start')).stdout);
    assert.equal(first.helper.running, true); assert.equal(first.health.connected, true);
    const endpoint = first.helper.endpoint;
    const repeated = await Promise.all([call('start'), call('start')]);
    for (const r of repeated) assert.equal(JSON.parse(r.stdout).helper.pid, first.helper.pid);
    const verified = JSON.parse((await call('verify', '--thread', threadId)).stdout);
    assert.equal(verified.thread.id, threadId);
    const observed = (await call('observe', '--thread', threadId, '--marker', 'MA_abcdef123456', '--seconds', '1')).stdout;
    assert.ok(observed.includes('"markerPresent": true'));
    for (const secret of ['OTHER_SECRET', 'MY_SECRET', 'PRIVATE_ERROR']) assert.ok(!observed.includes(secret));
    assert.ok(!requests.some(x => /turn\/(start|steer|interrupt)|approval/.test(x)));
    await call('stop'); await call('stop');
    assert.equal((await probe(socket)).connected, true);
    const restarted = JSON.parse((await call('start')).stdout);
    assert.equal(restarted.helper.endpoint, endpoint); assert.notEqual(restarted.helper.pid, first.helper.pid);
    await call('stop');
    const port = readJson(data, 'config.json').port;
    blocker = net.createServer(); await new Promise(resolve => blocker.listen(port, '127.0.0.1', resolve));
    await assert.rejects(call('start'), /Adapter failed to start|Adapter did not become ready/);
    assert.equal(readJson(data, 'config.json').port, port);
    await new Promise(resolve => blocker.close(resolve)); blocker = null;
    const old = readJson(data, 'worker.json');
    writeJson(data, 'worker.json', { ...old, pid: process.pid });
    await assert.rejects(call('stop'), /unverified process/);
    await assert.rejects(call('start'), /unverified live process/);
    const before = readJson(data, 'config.json');
    await assert.rejects(call('configure'), /unverified live process/);
    assert.deepEqual(readJson(data, 'config.json'), before);
    writeJson(data, 'worker.json', old);
    writeJson(data, 'config.json', { ...before, schema: 99 });
    await assert.rejects(call('start'), /No v1 configuration/);
    writeJson(data, 'config.json', before);
    const empty = path.join(dir, 'unconfigured');
    await exec(process.execPath, [path.join(ROOT, 'scripts/multi-access.mjs'), 'status', '--state-dir', empty]);
    assert.equal(fs.existsSync(empty), false);
  } finally {
    if (blocker) await new Promise(resolve => blocker.close(resolve));
    await call('stop').catch(() => {});
    for (const client of ws.clients) client.terminate();
    await new Promise(resolve => ws.close(resolve));
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true });
  }
});
