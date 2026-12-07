#!/usr/bin/env node
import { VERSION } from '../lib/common.mjs';
import { parseLaunchArgs, preflight, runNative } from '../lib/launcher.mjs';

const help = `Shared-session launcher ${VERSION} — native Codex CLI, macOS
Usage: node scripts/shared-session.mjs [launcher options] -- [TUI flags]
  --check                 Read-only preflight; do not open or load a session
  --resume UUID           Resume that exact saved/shared session, not a fork
  --prompt TEXT           Optional initial prompt (omit to open an empty composer)
  --codex /PATH/codex     Override the native CLI executable
  --state-dir PATH        Use the socket and CLI saved by configure in this directory
  --start-daemon          Explicitly start the daemon if absent; never restart it
  --allow-remote-off      Explicit local-only use when Mobile Remote is unavailable
  --help                  Show this help
Supported TUI flags after --:
  -m/--model, -C/--cd, -s/--sandbox, -a/--ask-for-approval, -c/--config,
  -p/--profile, -i/--image, --local-provider, --enable, --disable, --add-dir,
  --oss, --search, --no-alt-screen, --worktree, --strict-config, --approve-for-me
This launcher uses the configured socket, or discovers the default daemon before first setup.
It refuses private routing, management subcommands, and silent fallback.
It does not pair devices, restart Desktop, start the adapter, migrate live writers,
change shell defaults, or install login services. Close an old standalone session
normally before resuming it here. Mobile/Desktop must use this same daemon.`;

try {
  const options = parseLaunchArgs(process.argv.slice(2));
  if (options.help) console.log(help);
  else {
    if (process.platform !== 'darwin') throw new Error('This launcher currently supports macOS hosts only');
    if (!options.check && (!process.stdin.isTTY || !process.stdout.isTTY)) {
      throw new Error('An interactive terminal is required. Use --check for read-only diagnosis');
    }
    const ready = await preflight(options);
    if (options.check) console.log(JSON.stringify(ready.report, null, 2));
    else {
      console.error(`Shared runtime: ${ready.report.endpoint} (Remote: ${ready.report.remote})`);
      for (const warning of ready.report.warnings) console.error(warning);
      process.exitCode = await runNative(ready.cli, ready.args);
    }
  }
} catch (error) { console.error(`Shared launcher: ${error.message}`); process.exitCode = 1; }
