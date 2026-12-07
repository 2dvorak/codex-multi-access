import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = '0.5.1';
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export const quote = s => "'" + String(s).replaceAll("'", "'\"'\"'") + "'";
export function statePath(value) {
  const dir = path.resolve(value || path.join(os.homedir(), 'Library/Application Support/CodexMultiAccess'));
  if ([path.parse(dir).root, os.homedir(), os.tmpdir(), ROOT].includes(dir) || dir.startsWith(ROOT + path.sep)) {
    throw new Error('Choose a dedicated state directory outside the plugin package');
  }
  return dir;
}
export function privateDir(dir, create = false) {
  if (!fs.existsSync(dir)) {
    if (!create) return false;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error('State directory must be a private, user-owned directory (mode 700), not a symlink');
  }
  return true;
}
export function readJson(dir, name) {
  if (!privateDir(dir)) return null;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  const s = fs.lstatSync(file);
  if (!s.isFile() || s.isSymbolicLink() || s.uid !== process.getuid() || (s.mode & 0o077)) throw new Error(`Unsafe state file: ${name}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export function readConfig(dir, { required = true } = {}) {
  const config = readJson(dir, 'config.json');
  if (config === null && !required && !fs.existsSync(path.join(dir, 'config.json'))) return null;
  if (config?.schema !== 1) throw new Error('No v1 configuration. Run configure/start first');
  if (typeof config.cli !== 'string' || !path.isAbsolute(config.cli) ||
      typeof config.socket !== 'string' || !path.isAbsolute(config.socket)) throw new Error('Invalid configured CLI or socket path');
  validatePort(config.port);
  return config;
}
export function writeJson(dir, name, value) {
  privateDir(dir, true);
  const file = path.join(dir, name);
  if (fs.existsSync(file)) readJson(dir, name);
  const temp = path.join(dir, '.' + name + '-' + randomUUID());
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  fs.renameSync(temp, file);
}
export function run(bin, args) {
  try { return execFileSync(bin, args, { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch (error) { throw new Error(`${path.basename(bin)} command failed (${error.code ?? error.status}); no command output logged`); }
}
export function alive(pid) {
  if (!Number.isInteger(pid) || pid < 2) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { if (e.code === 'ESRCH') return false; throw e; }
}
export function identityMatches(state, args, dir) {
  return state?.product === 'codex-multi-access' && Number.isInteger(state.pid) && state.pid > 1 &&
    state.worker === path.join(ROOT, 'lib/worker.mjs') &&
    typeof state.instance === 'string' && /^[a-f0-9-]{36}$/.test(state.instance) && state.stateDir === dir &&
    args.includes(state.worker) && args.includes(dir) && args.includes('--instance ' + state.instance);
}
export function ownedWorker(state, dir) {
  if (!state || !alive(state.pid)) return false;
  return identityMatches(state, run('/bin/ps', ['-p', String(state.pid), '-o', 'args=']), dir);
}
export function validateSocket(socket) {
  if (typeof socket !== 'string' || !path.isAbsolute(socket)) throw new Error('Only absolute local Unix socket paths are supported');
  const s = fs.statSync(socket);
  if (!s.isSocket() || s.uid !== process.getuid()) throw new Error('Daemon socket is not a user-owned Unix socket');
  return socket;
}
export function validatePort(port) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid local adapter port');
  return port;
}
export function validateEndpoint(endpoint) {
  const m = /^ws:\/\/127\.0\.0\.1:([0-9]+)\/rpc$/.exec(endpoint || '');
  if (!m || !validatePort(Number(m[1]))) throw new Error('Only nonzero loopback ws endpoints are supported');
  return endpoint;
}
export function codexPath(value) {
  const bin = value || run('/usr/bin/which', ['codex']);
  if (!path.isAbsolute(bin) || !fs.statSync(bin).isFile()) throw new Error('Expected an absolute Codex executable path');
  return bin;
}
export function daemonInfo(cli) {
  const d = JSON.parse(run(cli, ['app-server', 'daemon', 'version']));
  return { status: d.status, version: d.appServerVersion ?? null, cliVersion: d.cliVersion ?? null, socket: d.socketPath ?? null };
}
export function desktopInfo(value) {
  const candidates = value ? [path.resolve(value)] : ['/Applications/ChatGPT.app', path.join(os.homedir(), 'Applications/ChatGPT.app')];
  const app = candidates.find(p => fs.existsSync(path.join(p, 'Contents/Info.plist')));
  if (!app) return { installed: false };
  const plist = path.join(app, 'Contents/Info.plist');
  const version = run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', plist]);
  const build = run('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleVersion', plist]);
  const bundled = ['codex-cli/CodexCLI.app/Contents/MacOS/codex', 'codex-cli/bin/codex', 'codex']
    .map(p => path.join(app, 'Contents/Resources', p)).find(p => fs.existsSync(p));
  const dockTested = version === '26.1201.41126' && build === '33981';
  return { installed: true, app, version, build, bundledVersion: bundled ? run(bundled, ['--version']) : null,
    dockTested, directSocketTested: dockTested || (version === '26.1123.101703' && build === '33106'),
    tested: version === '26.924.22138' && build === '11645' };
}
export function desktopSocketUrl(socket) {
  validateSocket(socket);
  // Desktop uses the hostname to select a proxy, even for ws+unix.
  const direct = new URL('ws+unix://localhost' + socket + ':/rpc');
  if (socket.includes(':') || direct.pathname !== socket + ':/rpc' || direct.search || direct.hash) {
    throw new Error('This socket path cannot be represented in a Desktop WebSocket URL. Use the loopback adapter');
  }
  return direct.href;
}
export function launchCommand(app, endpoint) {
  const clear = '/usr/bin/env -u CODEX_APP_SERVER_FORCE_CLI -u CODEX_APP_SERVER_WS_URL -u CODEX_APP_SERVER_USE_LOCAL_DAEMON';
  if (!endpoint) return clear + ' /usr/bin/open -a ' + quote(app);
  const url = path.isAbsolute(endpoint) ? desktopSocketUrl(endpoint) : validateEndpoint(endpoint);
  return clear + ' /usr/bin/open --env CODEX_APP_SERVER_FORCE_CLI=0 --env ' + quote('CODEX_APP_SERVER_WS_URL=' + url) + ' -a ' + quote(app);
}
