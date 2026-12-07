#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { ROOT, VERSION, statePath, privateDir, readJson, readConfig, writeJson, run, alive, ownedWorker,
  validateSocket, validatePort, codexPath, daemonInfo, desktopInfo, launchCommand, quote, pause } from '../lib/common.mjs';
import { updateDockRoute } from '../lib/dock.mjs';
import { dockSettings, dockStatus, installDockService, removeDockService } from '../lib/dock-service.mjs';
import { Rpc, probe } from '../lib/rpc.mjs';

const help = `Codex Multi Access ${VERSION} — macOS, local shared daemon
Usage: node scripts/multi-access.mjs COMMAND [options]
Native shared-session launcher: node scripts/shared-session.mjs --help
  doctor                  Read-only prerequisite, version and helper report
  configure               Save local configuration and enable automatic Dock sharing on supported Desktop builds
  start                   Start/reuse only this package's loopback adapter
  status                  Read-only adapter/process and daemon health report
  stop                    Stop only this package's verified adapter (disconnects its clients)
  desktop-command         PRINT the manual quit/relaunch command; never operate Desktop
  dock-enable             Restore automatic sharing for original-icon launches
  dock-disable            Remove this setup's login job and Dock routing setting
  restore-command         PRINT the ordinary Desktop relaunch command
  attach-command          PRINT a native CLI command; optional --thread ID
  verify --thread ID      Read target metadata through the adapter, without subscribing
  plan --thread ID        Generate a disposable-thread acceptance plan and marker prefix
  observe --thread ID     Bounded, redacted live observer of an already-loaded thread
Options:
  --direct                Use the configured Unix socket for desktop-command, verify, plan or observe
  --state-dir PATH        Dedicated private runtime directory outside the plugin
  --codex PATH            Absolute CLI path (configure or initial start)
  --desktop-app PATH      App bundle override (configure or doctor)
  --socket PATH           Existing user-owned Unix daemon socket (configure only)
  --port NUMBER           Configure port; zero allocates once, then persists it
  --start-daemon          Explicitly permit the first-party daemon start command
  --accept-untested       Permit a reviewed Desktop build for configure, dock-enable or desktop-command
  --thread ID             Explicit disposable/canonical thread ID
  --marker PREFIX        Observer records presence of this test marker, not content
  --seconds NUMBER       Observer duration, 1–600 (default 120)
Dock setup registers a per-user LaunchAgent. The loopback adapter starts only on request.
Mobile can request start only via an already reachable host session with this plugin.`;
const argv = process.argv.slice(2);
const command = argv.shift() || 'help';
const booleans = new Set(['start-daemon', 'accept-untested', 'direct']);
const values = new Set(['state-dir', 'codex', 'desktop-app', 'socket', 'port', 'thread', 'marker', 'seconds']);
const options = {};
function print(value) { console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2)); }
function parse() {
  while (argv.length) {
    const arg = argv.shift();
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate option: ${arg}`);
    if (booleans.has(key)) options[key] = true;
    else if (values.has(key) && argv.length && !argv[0].startsWith('--')) options[key] = argv.shift();
    else throw new Error(`Unknown option or missing value: ${arg}`);
  }
}
let dir;
function workerRequired() {
  const s = readJson(dir, 'worker.json');
  if (!ownedWorker(s, dir)) throw new Error('No verified helper is running. Run start; do not relaunch Desktop yet');
  return s;
}
function connectionTarget() {
  return options.direct ? validateSocket(readConfig(dir).socket) : workerRequired().endpoint;
}
function threadRequired() {
  const id = options.thread;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id || '')) throw new Error('Supply a valid explicit --thread ID');
  return id;
}
async function lock(action, lockDir = dir) {
  privateDir(lockDir, true);
  const file = path.join(lockDir, 'operation-lock.json');
  const instance = randomUUID();
  let fd;
  for (let i = 0; i < 100; i++) {
    try { fd = fs.openSync(file, 'wx', 0o600); break; }
    catch (e) { if (e.code !== 'EEXIST') throw e; await pause(100); }
  }
  if (fd === undefined) throw new Error('Operation lock remains busy/stale. Run doctor; do not delete a live operation lock');
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, instance, at: new Date().toISOString() }));
  fs.closeSync(fd);
  try { return await action(); }
  finally { if (readJson(lockDir, 'operation-lock.json')?.instance === instance) fs.unlinkSync(file); }
}
async function discoverConfig() {
  const cli = codexPath(options.codex);
  let daemon = daemonInfo(cli);
  if (!options.socket && daemon.status !== 'running') {
    if (!options['start-daemon']) throw new Error('No running canonical daemon. Explicit --start-daemon is required to start one');
    run(cli, ['app-server', 'daemon', 'start']);
    daemon = daemonInfo(cli);
  }
  const socket = validateSocket(options.socket || daemon.socket);
  await probe(socket);
  const desktop = desktopInfo(options['desktop-app']);
  return { schema: 1, cli, socket, port: validatePort(Number(options.port ?? 0)),
    socketSource: !options.socket || socket === daemon.socket ? 'default' : 'custom',
    desktopApp: desktop.app ?? null, discoveredDaemonVersion: daemon.version,
    configuredAt: new Date().toISOString() };
}
function enableDock(config, app) {
  const receiptDir = statePath();
  const previous = readJson(receiptDir, 'dock-service.json');
  if (previous && previous.stateDir !== dir) throw new Error('Disable the Dock setup from its original state directory first');
  const canonical = daemonInfo(config.cli).socket === config.socket;
  const settings = dockSettings(config, dir, app, canonical);
  const result = updateDockRoute(receiptDir, dir, settings.url);
  installDockService(receiptDir, settings);
  return { ...result, automaticStartup: true };
}

async function status() {
  const config = readJson(dir, 'config.json');
  const state = readJson(dir, 'worker.json');
  const result = { version: VERSION, stateDir: dir, configured: Boolean(config), helper: { running: false }, automaticStartup: false };
  const service = readJson(statePath(), 'dock-service.json');
  if (service?.stateDir === dir) {
    result.automaticStartup = true;
    try { result.dockService = dockStatus(statePath()); }
    catch (error) { result.dockService = { configured: true, loaded: null, error: error.message }; }
  }
  if (state) {
    result.helper = { pid: state.pid, running: ownedWorker(state, dir), endpoint: state.endpoint,
      stoppedAt: state.stoppedAt ?? null };
    if (result.helper.running) {
      try { result.health = await probe(state.endpoint); }
      catch (e) { result.health = { connected: false, error: e.message }; }
    }
  }
  return result;
}
async function start() {
  return lock(async () => {
    const previous = readJson(dir, 'worker.json');
    if (ownedWorker(previous, dir)) return { ...await status(), reused: true };
    if (previous && alive(previous.pid)) throw new Error('Recorded PID belongs to an unverified live process; refusing takeover');
    let c = readJson(dir, 'config.json');
    if (!c) { c = await discoverConfig(); writeJson(dir, 'config.json', c); }
    c = readConfig(dir);
    if (options['start-daemon']) {
      const info = daemonInfo(c.cli);
      if (info.status !== 'running') run(c.cli, ['app-server', 'daemon', 'start']);
    }
    validateSocket(c.socket);
    await probe(c.socket);
    const instance = randomUUID();
    const worker = path.join(ROOT, 'lib/worker.mjs');
    const log = path.join(dir, 'service.log');
    if (fs.existsSync(log)) {
      const s = fs.lstatSync(log);
      if (!s.isFile() || s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o077)) throw new Error('Unsafe service log');
    }
    const fd = fs.openSync(log, 'a', 0o600);
    const child = spawn(process.execPath, [worker, '--state-dir', dir, '--instance', instance], { detached: true, cwd: ROOT, stdio: ['ignore', fd, fd] });
    let launchError; child.once('error', e => { launchError = e; });
    child.unref(); fs.closeSync(fd);
    let state;
    for (let i = 0; i < 100; i++) {
      if (launchError || (child.pid && !alive(child.pid))) throw new Error('Adapter failed to start; inspect the private service.log (port conflict will not change the port)');
      state = readJson(dir, 'worker.json');
      if (state?.instance === instance && ownedWorker(state, dir)) {
        try { const ready = await status(); if (!ready.health?.connected) break; return { ...ready, reused: false }; }
        catch { break; }
      }
      await pause(100);
    }
    // This child was created here, but still verify its identity before signaling.
    const own = { product: 'codex-multi-access', pid: child.pid, worker, stateDir: dir, instance };
    if (ownedWorker(own, dir)) process.kill(child.pid, 'SIGTERM');
    throw new Error('Adapter did not become ready; no Desktop launch was attempted');
  });
}
function summaryEvent(message, threadId, marker) {
  const p = message.params || {};
  if ((p.threadId ?? p.thread_id ?? p.thread?.id ?? p.conversationId) !== threadId) return null;
  const status = p.turn?.status ?? p.status?.type;
  return { at: new Date().toISOString(), method: message.method, threadId, turnId: p.turnId ?? p.turn_id ?? p.turn?.id ?? null,
    itemId: p.itemId ?? p.item_id ?? p.item?.id ?? null, itemType: p.item?.type ?? null,
    serverRequest: message.id !== undefined, status: typeof status === 'string' && /^[a-zA-Z]{1,32}$/.test(status) ? status : null,
    markerPresent: Boolean(marker && JSON.stringify(p).includes(marker)), errorCode: Number.isInteger(p.error?.code) ? p.error.code : null,
    errorDigest: p.error ? createHash('sha256').update(JSON.stringify(p.error)).digest('hex') : null };
}
async function observe() {
  const threadId = threadRequired(); const target = connectionTarget();
  const seconds = Number(options.seconds ?? 120);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600) throw new Error('Observer seconds must be 1–600');
  if (options.marker && !/^MA_[a-f0-9]{12}$/.test(options.marker)) throw new Error('Use the generated MA_ marker prefix from plan');
  const rpc = new Rpc(target, 'codex_multi_access_observer');
  let timer, stop, interrupted = false;
  try {
    await rpc.initialize();
    const loaded = await rpc.call('thread/loaded/list');
    if (!loaded.data.includes(threadId)) throw new Error('Observer only joins an already-loaded thread; open it in a first-party client first');
    rpc.on('event', event => { const item = summaryEvent(event, threadId, options.marker); if (item) print(item); });
    const ended = new Promise(resolve => {
      stop = () => resolve('operator');
      rpc.once('disconnected', () => { interrupted = true; resolve('disconnected'); });
      timer = setTimeout(() => resolve('duration'), seconds * 1000);
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
    });
    await rpc.call('thread/resume', { threadId, excludeTurns: true });
    print({ at: new Date().toISOString(), event: 'subscribed', threadId, seconds });
    print({ at: new Date().toISOString(), event: 'observer-ended', reason: await ended });
    if (!interrupted) await rpc.call('thread/unsubscribe', { threadId });
    if (interrupted) process.exitCode = 1;
  } finally { clearTimeout(timer); if (stop) { process.off('SIGINT', stop); process.off('SIGTERM', stop); } rpc.close(); }
}
try {
  parse();
  if (options.direct && !['desktop-command', 'verify', 'plan', 'observe'].includes(command)) throw new Error('--direct is supported by desktop-command, verify, plan and observe');
  if (command === 'help' || command === '--help') print(help);
  else {
    if (process.platform !== 'darwin') throw new Error('This helper supports macOS hosts only');
    dir = statePath(options['state-dir']);
    if (command === 'status') print(await status());
    else if (command === 'doctor') {
      const report = await status();
      const c = readJson(dir, 'config.json');
      try { report.desktop = desktopInfo(options['desktop-app'] || c?.desktopApp); } catch (e) { report.desktop = { error: e.message }; }
      try { report.daemon = daemonInfo(codexPath(options.codex || c?.cli)); } catch (e) { report.daemon = { error: e.message }; }
      const lock = readJson(dir, 'operation-lock.json');
      if (lock) report.operationLock = { pid: lock.pid, ownerAlive: alive(lock.pid) };
      report.mobileStartup = 'Only through an already reachable host; helper startup cannot wake the host or relaunch Desktop';
      print(report);
    } else if (command === 'configure') print(await lock(async () => {
      const state = readJson(dir, 'worker.json');
      if (ownedWorker(state, dir)) throw new Error('Stop this helper before reconfiguring it; existing Desktop clients may disconnect');
      if (state && alive(state.pid)) throw new Error('Recorded PID belongs to an unverified live process; refusing reconfiguration');
      const c = await discoverConfig();
      const old = readJson(dir, 'config.json');
      if (old && !Object.hasOwn(options, 'port')) c.port = old.port;
      const app = c.desktopApp ? desktopInfo(c.desktopApp) : { installed: false };
      const supported = app.installed && (app.dockTested || options['accept-untested']);
      if (supported) {
        const apply = () => enableDock(c, app);
        if (dir === statePath()) await apply(); else await lock(apply, statePath());
      }
      writeJson(dir, 'config.json', c);
      return { ...c, automaticDockSharing: Boolean(supported) };
    }));
    else if (command === 'start') print(await start());
    else if (command === 'stop') print(await lock(async () => {
      const state = readJson(dir, 'worker.json');
      if (!state || !alive(state.pid)) return { stopped: true, alreadyStopped: true, daemonPreserved: true };
      if (!ownedWorker(state, dir)) throw new Error('Refusing to signal an unverified process');
      process.kill(state.pid, 'SIGTERM');
      for (let i = 0; i < 100 && alive(state.pid); i++) await pause(100);
      if (alive(state.pid)) throw new Error('Helper has not exited; no force-kill attempted');
      return { stopped: true, daemonPreserved: true, stateAndHistoryPreserved: true };
    }));
    else if (command === 'desktop-command' || command === 'restore-command') {
      const c = readJson(dir, 'config.json'); const app = desktopInfo(options['desktop-app'] || c?.desktopApp);
      if (!app.installed) throw new Error('Desktop bundle not found; use --desktop-app');
      const tested = options.direct ? app.directSocketTested : app.tested;
      if (command === 'desktop-command' && !tested && !options['accept-untested']) throw new Error('Untested Desktop build. Review compatibility before explicitly using --accept-untested');
      const endpoint = command === 'desktop-command' ? connectionTarget() : null;
      if (endpoint) await probe(endpoint);
      print({ manualCheckpoint: 'Save unrelated work, quit Desktop yourself, then run the printed command. Do not automate around Computer Use restrictions.',
        command: launchCommand(app.app, endpoint), desktop: app });
    } else if (command === 'dock-enable' || command === 'dock-disable') {
      const receiptDir = statePath();
      print(await lock(async () => {
        if (command === 'dock-enable') {
          const config = readConfig(dir);
          const app = desktopInfo(config.desktopApp);
          if (!app.installed) throw new Error('Desktop bundle not found; run configure with --desktop-app');
          if (!app.dockTested && !options['accept-untested']) throw new Error('Untested Dock launch on this Desktop build. Review compatibility before using --accept-untested');
          await probe(config.socket);
          return enableDock(config, app);
        }
        removeDockService(receiptDir, dir);
        return updateDockRoute(receiptDir, dir, null);
      }, receiptDir));
    } else if (command === 'attach-command') {
      const c = readConfig(dir); validateSocket(c.socket);
      print(quote(c.cli) + ' --remote ' + quote('unix://' + c.socket) + (options.thread ? ' resume ' + quote(threadRequired()) : ''));
    } else if (command === 'verify') print(await probe(connectionTarget(), threadRequired()));
    else if (command === 'plan') {
      const threadId = threadRequired(); await probe(connectionTarget(), threadId);
      const prefix = 'MA_' + randomUUID().replaceAll('-', '').slice(0, 12);
      const plan = { version: VERSION, at: new Date().toISOString(), threadId, prefix,
        markers: Object.fromEntries(['CLI', 'DESKTOP', 'MOBILE', 'QUEUE', 'RECONNECT'].map(k => [k, `${prefix}_${k}`])),
        instructions: 'Use a disposable thread. Read skills/multi-access/references/acceptance.md. Human UI observations are required; no AI turn was sent.' };
      writeJson(dir, 'plan-' + prefix + '.json', plan); print(plan);
    } else if (command === 'observe') await observe();
    else throw new Error('Unknown command. Run help');
  }
} catch (error) { console.error(JSON.stringify({ error: error.message })); process.exitCode = 1; }
