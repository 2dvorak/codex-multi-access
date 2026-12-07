// launchd runs a private copy of this module, common.mjs and dock.mjs from Application Support.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT, alive, daemonInfo, desktopSocketUrl, privateDir, readJson, run, validateSocket, writeJson } from './common.mjs';
import { updateDockRoute, guiLaunchctl } from './dock.mjs';

const label = 'local.codex-multi-access.dock-route';
const settingsFile = 'dock-service.json';
const target = 'gui/' + process.getuid();
const job = target + '/' + label;
const interval = 30;

function locations(dir) {
  const runtime = path.join(dir, 'dock-service');
  const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', label + '.plist');
  return { runtime, script: path.join(runtime, 'dock-service.mjs'), plist };
}

function atomicWrite(file, data) {
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function xml(s) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function checkPlist(plist, script) {
  const st = fs.lstatSync(plist, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o022)) throw new Error('Unexpected Dock LaunchAgent file');
  const value = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '--', plist]));
  if (value.Label !== label || value.ProgramArguments?.[1] !== script) throw new Error('Dock LaunchAgent path already in use');
  return fs.readFileSync(plist, 'utf8');
}

function loaded(plist) {
  const r = spawnSync('/bin/launchctl', ['print', job], { encoding: 'utf8', timeout: 5000 });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    if (/could not find service|no such process/i.test(r.stderr)) return false;
    throw new Error('Cannot inspect the Dock LaunchAgent in the graphical login');
  }
  if (!r.stdout.split('\n').some(line => line.trim() === 'path = ' + plist)) throw new Error('Another service has the Dock LaunchAgent label');
  return true;
}

export function installDockService(dir, settings) {
  const previous = readJson(dir, settingsFile);
  if (previous && previous.stateDir !== settings.stateDir) throw new Error('Disable the existing Dock setup from its state directory first');
  const { runtime, script, plist } = locations(dir);
  const oldPlist = checkPlist(plist, script);
  const wasLoaded = loaded(plist);
  // A CLI installed by npm may use /usr/bin/env node under the minimal launchd PATH.
  const jobPath = [path.dirname(process.execPath), path.dirname(settings.cli), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
  const codexHome = process.env.CODEX_HOME ? '<key>CODEX_HOME</key><string>' + xml(path.resolve(process.env.CODEX_HOME)) + '</string>' : '';
  const body = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n' +
    '<key>Label</key><string>' + label + '</string>\n' +
    '<key>ProgramArguments</key><array><string>' + xml(process.execPath) + '</string><string>' + xml(script) + '</string></array>\n' +
    '<key>EnvironmentVariables</key><dict><key>PATH</key><string>' + xml(jobPath) + '</string>' + codexHome + '</dict>\n' +
    '<key>LimitLoadToSessionType</key><string>Aqua</string><key>RunAtLoad</key><true/>\n' +
    '<key>StartInterval</key><integer>' + interval + '</integer><key>ProcessType</key><string>Background</string>\n</dict></plist>\n';
  const reload = oldPlist !== body;
  privateDir(runtime, true);
  for (const name of ['common.mjs', 'dock.mjs', 'dock-service.mjs']) {
    atomicWrite(path.join(runtime, name), fs.readFileSync(path.join(ROOT, 'lib', name)));
  }
  writeJson(dir, settingsFile, settings);
  if (wasLoaded && reload) run('/bin/launchctl', ['bootout', '--wait', job]);
  if (oldPlist !== body) {
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    atomicWrite(plist, body);
  }
  if (!wasLoaded || reload) run('/bin/launchctl', ['bootstrap', target, plist]);
  if (!loaded(plist)) throw new Error('Dock LaunchAgent was not loaded; retry configure');
}

export function removeDockService(dir, stateDir, self = false) {
  const settings = readJson(dir, settingsFile);
  if (!settings) return;
  if (settings.stateDir !== stateDir) throw new Error('Use the state directory that configured automatic Dock sharing');
  const { runtime, script, plist } = locations(dir);
  checkPlist(plist, script);
  const isLoaded = loaded(plist);
  if (isLoaded && !self) run('/bin/launchctl', ['bootout', '--wait', job]);
  // Foreground removal waits for the worker to exit before clearing its files.
  fs.rmSync(plist, { force: true });
  for (const name of ['common.mjs', 'dock.mjs', 'dock-service.mjs']) fs.rmSync(path.join(runtime, name), { force: true });
  fs.rmSync(path.join(dir, settingsFile), { force: true });
  if (self && isLoaded) run('/bin/launchctl', ['bootout', job]);
}

export function dockStatus(dir) {
  if (!readJson(dir, settingsFile)) return { configured: false, loaded: false };
  return { configured: true, loaded: loaded(locations(dir).plist), repairIntervalSeconds: interval };
}

export function installationPresent(settings) {
  if (!settings.marketplace) {
    return Boolean(fs.statSync(path.join(settings.source, '.codex-plugin', 'plugin.json'), { throwIfNoEntry: false })?.isFile());
  }
  const inventory = JSON.parse(run(settings.cli, ['plugin', 'list', '-m', settings.marketplace, '--json']));
  if (!Array.isArray(inventory.installed) || inventory.errors?.length) throw new Error('Cannot verify Codex plugin inventory');
  return inventory.installed.some(p => p.pluginId === 'codex-multi-access@' + settings.marketplace && p.installed && p.enabled);
}

export function dockSettings(config, stateDir, app, canonical, source = ROOT) {
  // Native installs live in plugins/cache/MARKETPLACE/PLUGIN/VERSION.
  const market = path.dirname(path.dirname(source));
  const cached = path.basename(path.dirname(market)) === 'cache' && path.basename(path.dirname(source)) === 'codex-multi-access';
  return { stateDir, cli: config.cli, socket: config.socket, url: desktopSocketUrl(config.socket),
    app: app.app, version: app.version, build: app.build, canonical, source, marketplace: cached ? path.basename(market) : null };
}

function listening(socket) {
  return new Promise(resolve => {
    const client = net.createConnection(socket);
    function finish(ok) { client.destroy(); resolve(ok); }
    client.once('connect', () => finish(true));
    client.once('error', () => finish(false));
    client.setTimeout(2000, () => finish(false));
  });
}

export async function maintainDock(dir, settings, ops = {}) {
  const gui = ops.gui ?? guiLaunchctl;
  const apply = url => updateDockRoute(dir, settings.stateDir, url, gui);
  if (!(ops.present ?? installationPresent)(settings)) {
    // A changed external route belongs to its new owner.
    const saved = readJson(dir, 'dock-route.json');
    const current = gui('getenv', 'CODEX_APP_SERVER_WS_URL');
    if (saved?.stateDir === settings.stateDir) {
      if (!current || current === saved.url) apply(null);
      else fs.unlinkSync(path.join(dir, 'dock-route.json'));
    }
    (ops.remove ?? removeDockService)(dir, settings.stateDir, true);
    return 'removed';
  }
  const current = gui('getenv', 'CODEX_APP_SERVER_WS_URL');
  if ((current && current !== settings.url) || gui('getenv', 'CODEX_APP_SERVER_FORCE_CLI') === '1') return 'external';
  const appPlist = path.join(settings.app, 'Contents/Info.plist');
  const build = (ops.build ?? (p => run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleVersion', p])))(appPlist);
  if (build !== settings.build) {
    const saved = readJson(dir, 'dock-route.json');
    if (saved?.stateDir === settings.stateDir && current === settings.url) apply(null);
    return 'build-changed';
  }
  const isListening = ops.listening ?? listening;
  if (fs.existsSync(settings.socket)) validateSocket(settings.socket);
  if (!await isListening(settings.socket)) {
    if (!settings.canonical) return 'waiting-for-socket';
    const info = (ops.info ?? daemonInfo)(settings.cli);
    if (info.status === 'running') return 'waiting-for-socket';
    (ops.start ?? (cli => run(cli, ['app-server', 'daemon', 'start'])))(settings.cli);
    if (!await isListening(settings.socket)) return 'waiting-for-socket';
  }
  const url = desktopSocketUrl(settings.socket);
  if (url !== settings.url) throw new Error('Configured socket URL changed; run configure');
  if (current !== url) apply(url);
  return 'ready';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  try {
    // The foreground setup serializes mutations; a skipped tick is retried by launchd.
    if (!alive(readJson(dir, 'operation-lock.json')?.pid)) {
      const settings = readJson(dir, settingsFile);
      if (settings) await maintainDock(dir, settings);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
