import os from 'node:os';
import { spawn } from 'node:child_process';
import { codexPath, daemonInfo, readConfig, run, statePath, validateSocket } from './common.mjs';
import { probe } from './rpc.mjs';

const launchValues = new Set(['codex', 'state-dir', 'resume', 'prompt']);
const launchBooleans = new Set(['help', 'check', 'start-daemon', 'allow-remote-off']);
const tuiValues = new Set(['-m', '--model', '-C', '--cd', '-s', '--sandbox', '-a', '--ask-for-approval',
  '-c', '--config', '-p', '--profile', '-i', '--image', '--local-provider', '--enable', '--disable', '--add-dir']);
const tuiBooleans = new Set(['--oss', '--search', '--no-alt-screen', '--worktree', '--strict-config', '--approve-for-me']);

export function parseLaunchArgs(argv) {
  const options = { tui: [] };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === '--') { options.tui = args; break; }
    const key = arg === '-h' ? 'help' : arg.startsWith('--') ? arg.slice(2) : '';
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate launcher option: ${arg}`);
    if (launchBooleans.has(key)) options[key] = true;
    else if (launchValues.has(key) && args.length && args[0] !== '--') options[key] = args.shift();
    else throw new Error(`Unknown launcher option or missing value: ${arg}. Put supported TUI flags after --`);
  }
  if (Object.hasOwn(options, 'resume') && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(options.resume)) {
    throw new Error('--resume requires an explicit session UUID, not a name or --last');
  }
  if (Object.hasOwn(options, 'codex') && !options.codex) throw new Error('--codex requires a nonempty executable path');
  if (Object.hasOwn(options, 'state-dir') && !options['state-dir']) throw new Error('--state-dir requires a nonempty directory path');
  if (options.check && options['start-daemon']) throw new Error('--check is read-only; it cannot be combined with --start-daemon');
  validateTuiArgs(options.tui);
  return options;
}

export function validateTuiArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const key = eq >= 0 ? arg.slice(0, eq) : arg;
    if (['--remote', '--remote-auth-token-env', '--no-daemon'].includes(key)) {
      throw new Error(`The shared launcher controls routing; ${key} is not allowed`);
    }
    if (tuiBooleans.has(key) && eq < 0) continue;
    if (tuiValues.has(key)) {
      if (eq >= 0 ? arg.slice(eq + 1).length > 0 : i + 1 < args.length && !args[i + 1].startsWith('-')) {
        if (eq < 0) i++;
        continue;
      }
      throw new Error(`Missing value for TUI option: ${key}`);
    }
    throw new Error(`Unsupported TUI argument: ${arg}. Use --resume UUID or --prompt TEXT before --; this launcher is not a general codex wrapper`);
  }
}

export function nativeArgs(options, socket) {
  const args = ['--remote', 'unix://' + socket, ...options.tui];
  if (Object.hasOwn(options, 'resume')) args.push('resume', options.resume);
  // A prompt such as "exec" or "--no-daemon" must remain text, not CLI syntax.
  if (options.prompt !== undefined) args.push('--', options.prompt);
  return args;
}

export async function preflight(options) {
  const config = readConfig(statePath(options['state-dir']), { required: Boolean(options['state-dir']) });
  const cli = codexPath(options.codex ?? config?.cli);
  if (!run(cli, ['--help']).includes('--remote')) throw new Error('This Codex CLI does not advertise --remote; update it separately');
  // A custom endpoint can be healthy even when the CLI's default daemon is offline.
  let daemon = config?.socketSource === 'custom' ? null : daemonInfo(cli);
  const usesDefaultSocket = !config || config.socket === daemon?.socket ||
    (!daemon?.socket && config.socketSource === 'default');
  if (usesDefaultSocket && daemon.status !== 'running') {
    if (!options['start-daemon']) throw new Error('Shared daemon is not running. No private session was started. Use --start-daemon to explicitly start it');
    run(cli, ['app-server', 'daemon', 'start']);
    daemon = daemonInfo(cli);
    if (daemon.status !== 'running') throw new Error('Shared daemon did not start; no private fallback attempted');
  }
  const socket = validateSocket(config?.socket ?? daemon.socket);
  const health = await probe(socket, options.resume);
  if (health.remote !== 'connected' && !options['allow-remote-off']) {
    throw new Error(`Host Remote is ${health.remote ?? 'unknown'}. Restore it through normal first-party setup, or explicitly use --allow-remote-off for local-only sharing. No session was opened`);
  }
  const warnings = [];
  if (health.remote !== 'connected') warnings.push('Local-only override: Mobile access is not ready');
  if (health.thread && !health.thread.loaded) {
    warnings.push('This saved thread is not loaded on the shared daemon. Close any standalone writer before resuming; native ownership checks remain enforced');
  }
  return { cli, args: nativeArgs(options, socket), report: {
    cli, cliVersion: daemon?.cliVersion ?? null, daemonVersion: socket === daemon?.socket ? daemon.version : null,
    endpoint: 'unix://' + socket, remote: health.remote, thread: health.thread ?? null,
    warnings, mobileUiVerified: false, privateFallback: false,
  } };
}

export function runNative(cli, args, { stdio = 'inherit', env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cli, args, { stdio, env, shell: false });
    const handlers = new Map(['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, () => {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    }]));
    for (const [signal, handler] of handlers) process.on(signal, handler);
    function cleanup() { for (const [signal, handler] of handlers) process.off(signal, handler); }
    child.once('error', error => { cleanup(); reject(new Error(`Native CLI could not start (${error.code ?? 'unknown'}); no fallback attempted`)); });
    child.once('exit', (code, signal) => { cleanup(); resolve(code ?? (128 + (os.constants.signals[signal] ?? 1))); });
  });
}
