import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateDir, readJson, writeJson, validatePort, validateSocket } from './common.mjs';

const [flag, dir, instanceFlag, instance] = process.argv.slice(2);
if (flag !== '--state-dir' || instanceFlag !== '--instance' || !/^[a-f0-9-]{36}$/.test(instance || '')) throw new Error('Invalid worker invocation');
privateDir(dir);
const config = readJson(dir, 'config.json');
validateSocket(config.socket); validatePort(config.port);
const peers = new Set();
const record = { product: 'codex-multi-access', pid: process.pid, instance, stateDir: dir,
  worker: fileURLToPath(import.meta.url), startedAt: new Date().toISOString() };
let closing = false;
const server = net.createServer(down => {
  // Raw transport only: no credential inspection, client impersonation or payload logging.
  const up = net.createConnection(config.socket);
  peers.add(up); peers.add(down);
  up.setTimeout(5000, () => { if (up.connecting) up.destroy(); });
  up.once('connect', () => { up.setTimeout(0); down.pipe(up); up.pipe(down); });
  for (const s of [up, down]) {
    s.on('error', () => { up.destroy(); down.destroy(); });
    s.once('close', () => { peers.delete(s); up.destroy(); down.destroy(); });
  }
});
server.on('error', error => { console.error(JSON.stringify({ event: 'listener-error', code: error.code })); process.exitCode = 1; });
server.listen(config.port, '127.0.0.1', () => {
  const port = server.address().port;
  try {
    // Persist once-allocated port. Later restarts fail on conflict, never switch silently.
    writeJson(dir, 'config.json', { ...config, port });
    writeJson(dir, 'worker.json', { ...record, endpoint: `ws://127.0.0.1:${port}/rpc`, socket: config.socket });
    console.log(JSON.stringify({ event: 'listening', at: new Date().toISOString(), pid: process.pid, port }));
  } catch { process.exitCode = 1; close(); }
});
function close() {
  if (closing) return;
  closing = true;
  for (const peer of peers) peer.destroy();
  server.close(() => {
    try {
      const current = readJson(dir, 'worker.json');
      if (current?.instance === instance) writeJson(dir, 'worker.json', { ...current, stoppedAt: new Date().toISOString() });
    } catch { /* Do not follow modified state on shutdown. */ }
  });
}
process.on('SIGTERM', close); process.on('SIGINT', close);
