import net from 'node:net';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { validateEndpoint, validateSocket, VERSION } from './common.mjs';

export class Rpc extends EventEmitter {
  constructor(target, name = 'codex_multi_access_check') {
    super();
    this.pending = new Map(); this.nextId = 1;
    this.name = name;
    const unix = target.startsWith('/');
    if (unix) validateSocket(target); else validateEndpoint(target);
    this.ws = new WebSocket(unix ? 'ws://localhost/rpc' : target, {
      ...(unix ? { createConnection: () => net.createConnection(target) } : {}),
      perMessageDeflate: false, handshakeTimeout: 5000, maxPayload: 16 * 1024 * 1024,
    });
    this.opened = new Promise((resolve, reject) => { this.ws.once('open', resolve); this.ws.once('error', reject); });
    this.ws.on('error', () => this.fail(new Error('Local App Server transport error')));
    this.ws.on('close', code => { this.fail(new Error(`Local App Server closed (${code})`)); this.emit('disconnected', code); });
    this.ws.on('message', raw => {
      let msg; try { msg = JSON.parse(raw); } catch { return; }
      const p = this.pending.get(msg.id);
      if (!msg.method && p) {
        clearTimeout(p.timer); this.pending.delete(msg.id);
        if (msg.error) { const e = new Error(`App Server error ${msg.error.code}`); e.code = msg.error.code; p.reject(e); }
        else p.resolve(msg.result);
      } else this.emit('event', msg);
    });
  }
  fail(error) { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); } this.pending.clear(); }
  call(method, params = {}) {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Not connected'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Timed out: ${method}`)); }, 5000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) }));
    });
  }
  async initialize() {
    await this.opened;
    const value = await this.call('initialize', { clientInfo: { name: this.name, version: VERSION }, capabilities: { experimentalApi: true } });
    this.ws.send(JSON.stringify({ method: 'initialized' }));
    return value;
  }
  close() { this.ws.terminate(); }
}
export async function probe(target, threadId) {
  const rpc = new Rpc(target);
  try {
    const init = await rpc.initialize();
    const result = { connected: true, server: init.userAgent ?? null };
    try { const remote = await rpc.call('remoteControl/status/read'); result.remote = remote.status; }
    catch (e) { result.remote = 'unknown'; result.remoteError = e.code ?? null; }
    if (threadId) {
      const loaded = await rpc.call('thread/loaded/list');
      const read = await rpc.call('thread/read', { threadId, includeTurns: false });
      result.thread = { id: read.thread.id, status: read.thread.status, loaded: loaded.data.includes(threadId) };
    }
    return result;
  } finally { rpc.close(); }
}
