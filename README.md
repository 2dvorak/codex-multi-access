# Codex Multi Access 0.5.1

A macOS Codex plugin containing the `multi-access` skill and a deterministic local
helper. Connect first-party CLI, ChatGPT Desktop, and ChatGPT Mobile Remote to one
canonical Codex daemon. No replacement mobile client, binary patch, credential
interception, ownership spoofing, or public network listener.

Experimental: Desktop's existing launch override is undocumented and may change.
The original architecture passed a human-assisted three-client test; the packaged
helper must still be verified on each newly installed host. This is not affiliated
with or endorsed by OpenAI.

## Install and load

Install Node.js 22 or later, the first-party Codex CLI, and ChatGPT Desktop on
your Mac. Sign in, then extract the source archive into a permanent directory.
From the extracted `codex-multi-access` directory, run:

```sh
npm ci --ignore-scripts --no-audit --no-fund
codex plugin marketplace add .
codex plugin add codex-multi-access@codex-multi-access-local
```

Keep that directory in place as the marketplace source. Codex copies the plugin
and its installed dependency into its own cache. Open a new Codex chat for setup.
The plugin is distributed under the [MIT License](LICENSE).

## Set up Desktop and CLI sharing

Once the plugin is installed, ask Codex:

> Use multi-access to set up sharing on this Mac.

Or run the same setup from the plugin directory:

```sh
node scripts/multi-access.mjs configure --start-daemon
```

On Desktop 26.1201.41126 (33981), setup connects the original ChatGPT app to the local Codex daemon and installs a per-user macOS LaunchAgent. If ChatGPT is already open, save your work, quit with **⌘Q**, and reopen it. Open ChatGPT from the Dock, Spotlight, or Applications and type `codex` in your project terminal. To verify live sharing, send a message in the same chat with both clients open. Dock and Spotlight launches both passed the live chat test with plain CLI 0.174.0.

The login job restores the GUI socket setting at sign-in and checks it every 30 seconds while you are signed in and the Mac is awake. It can start the first-party daemon when using its configured default socket. Other newly opened GUI apps can inherit `CODEX_APP_SERVER_WS_URL`. An existing app keeps its launch environment. If macOS restores ChatGPT before the login job is ready, quit and reopen the app once.

Run `status` to inspect the job. To turn off sharing, run `node scripts/multi-access.mjs dock-disable` and reopen ChatGPT. This removes the login job and the GUI setting it owns. A separately configured URL takes precedence. After a Desktop build change, review compatibility and rerun setup for the new build.

## Chrome computer use

With this route alone, the official Chrome tool does not work in ChatGPT Desktop or the CLI. Desktop gives the browser only to sessions that run under the Desktop app, and here every session runs on the Codex daemon.

[codex-cli-computer-use](https://github.com/2dvorak/codex-cli-computer-use) can be installed alongside. While it is on, Desktop ignores the GUI socket setting above and connects through that project instead. In its persist mode, Desktop and the CLI keep sharing the daemon's sessions and the Chrome tool works in both. Mobile Remote has not been tested with it.

## Shared-session launcher

For explicit CLI routing and a Mobile Remote readiness check, use the launcher:

```sh
node scripts/shared-session.mjs --check
node scripts/shared-session.mjs
node scripts/shared-session.mjs --resume SESSION_UUID
node scripts/shared-session.mjs -- --model YOUR_MODEL -C /path/to/project
```

No per-thread enable prompt is needed for sessions opened this way. The launcher
reads the socket and CLI saved by `configure`. If you configured an alternate
state directory, pass the same `--state-dir PATH` to the launcher. Before the first
setup it discovers the default daemon. It checks the selected socket and Remote
status, then opens the first-party CLI with an explicit `--remote` endpoint.
For a custom daemon, use this launcher or the printed `attach-command`. Plain
`codex` follows the first-party CLI's own default daemon selection.
There is no silent private fallback. A failed child launch returns its exit code.
It preserves the caller's directory, environment, sandbox/profile flags and TTY.
Run `--help` for the supported TUI flags; this is not a general wrapper for Codex
management/exec subcommands. Prompts use `--prompt 'your text'` before the `--`
separator so prompt text cannot become a subcommand or routing flag.

`--check` is read-only, works without a TTY, and does not load or subscribe to
threads. With `--resume UUID`, it reports whether that thread is already loaded;
`notLoaded` is not proof that another process owns it. Never clear writer locks.
For an existing standalone session, first exit its old CLI normally, then resume
the same UUID here. This is a handoff of saved history, not live-state migration.

Use `--start-daemon` to start the default daemon. A configured custom socket must already be listening. The
launcher does not restart/update a running daemon, enable Remote, pair a phone,
start the loopback adapter, or relaunch Desktop. If Remote is not connected it
stops, unless you explicitly choose `--allow-remote-off` for local-only sharing.
The Remote check does not prove a phone's UI works or Desktop uses this daemon;
keep the normal three-client acceptance check.

This launcher needs no plugin registration. It does not change plain `codex`,
OpenCoda/`ct`, shell aliases, login services, or existing running sessions. Use a
stable path or create your own shortcut if you want it to be your usual entrypoint.

## Connect Desktop directly to the CLI daemon

For a single launch with the private Unix socket, use this on tested builds 33106 and 33981:

```sh
node scripts/multi-access.mjs configure
node scripts/multi-access.mjs desktop-command --direct
```

Save Desktop work, quit the app, then run the printed command in a terminal. Keep the CLI open and send a message from Desktop in the same chat. For Mobile, enable Remote in Desktop and open that Mac and chat from the paired phone. Use `verify --direct --thread ID` to inspect the thread through the daemon. Each client needs a live message check.

## Manual setup with the loopback adapter

Run from this package directory (else use the script's absolute path):

```sh
node scripts/multi-access.mjs doctor
node scripts/multi-access.mjs start
node scripts/multi-access.mjs desktop-command
```

If no daemon is running, `start` stops with an explanation. After deciding to
start the first-party daemon, use `start --start-daemon`. The helper never stops
that daemon. Use `--codex /absolute/path/to/codex` when discovery needs an override.

Save unrelated Desktop work, quit Desktop yourself, and run the printed command
in your terminal. The helper does not operate Desktop. Complete any first-party
Remote setup/pairing in the normal UI. All existing permissions still apply.

```sh
node scripts/multi-access.mjs status
node scripts/multi-access.mjs attach-command --thread THREAD_ID
node scripts/multi-access.mjs verify --thread THREAD_ID
```

`attach-command` prints a native CLI command; run it yourself. Omit `--thread` to
print a command opening the native remote CLI without selecting a stored thread.
Do not start a competing runtime for an important already-running private thread.

Default state: `~/Library/Application Support/CodexMultiAccess` (private mode 700).
Use the same dedicated absolute `--state-dir` when configuring and launching a separate setup.
Paths, daemon socket and PIDs are discovered per host; no test-run state is shipped.
The first free loopback port is saved and reused on restart. Port conflicts fail
without taking another process's port or silently changing the endpoint.

`configure --socket /absolute/path.sock --desktop-app /path/ChatGPT.app --port 0`
supports deliberate setup overrides while this helper is stopped. Only user-owned
Unix sockets are accepted. Never expose the adapter on LAN or the public internet.
It adds no authentication: loopback is not an access-control boundary between
local users or applications. Use only on a trusted personal Mac, not a shared or
untrusted host. The first-party daemon's own permissions and approvals still apply.

## Can I start it from my phone?

Yes, conditionally: after the plugin is installed on the Mac, open an already
working first-party Mobile Remote session on that Mac and request:

> Use multi-access to check this host and start its local sharing helper.

The skill checks the host and invokes `start` under normal approvals. A stopped,
previously configured helper restarts on its saved port. Check actual client
reconnection afterwards; we do not guarantee Remote survives every helper failure.

If the Mac is offline/asleep, Desktop is closed, or Remote is unavailable, the
phone cannot reach this plugin to start it. If Desktop was launched in ordinary
mode, starting the helper does not change that running Desktop process; the
manual relaunch checkpoint remains necessary. Plugin startup cannot bootstrap its
own missing remote control channel or bypass an excluded application's UI.

The per-user login job maintains direct Desktop routing. The loopback adapter starts on request.

## Validate

```sh
npm test
node scripts/multi-access.mjs plan --thread DISPOSABLE_THREAD_ID
node scripts/multi-access.mjs observe --thread DISPOSABLE_THREAD_ID --marker GENERATED_PREFIX --seconds 120
```

Python 3 is required only for the synthetic-terminal launcher tests. The automated
tests use a temporary fake CLI and local daemon, not your account or real
conversations. Full three-client verification follows
`skills/multi-access/references/acceptance.md` and requires human UI observations.
Neither `plan` nor `observe` sends AI turns. The observer only subscribes to the
selected already-loaded thread; message/tool contents are discarded. Output has
IDs, timestamps, statuses and test-marker presence. Do not distribute private
state, raw CLI captures, account data, or machine-specific evidence with a release.

Known original test matrix: Desktop 26.924.22138 (11645), bundled CLI
0.158.0-alpha.2.1, daemon/CLI 0.157.1; Android ChatGPT 1.2026.258 on Android 13.
Desktop launch-command generation rejects unknown builds unless the operator
explicitly accepts an untested version after review. Details and recovery cases
are in `skills/multi-access/references/compatibility.md`.

## Build a source release

Run `npm test`, then `npm run package`. The archive and SHA-256 checksum appear in
`dist/`. The packager includes only an explicit list of source files: no runtime
state, conversation evidence, node_modules, accounts, machine paths, or binaries.
Extract into a new directory and run `npm ci --ignore-scripts --no-audit --no-fund`
and `npm test` to check a clean copy. The dependency lock reproduces dependency
versions. Archive entries omit local account names and use numeric owner and group zero. Source timestamps may affect archive bytes. A new installation must
still complete the human-assisted three-client acceptance test.

Do not move or upgrade the installed package while its helper is running. Stop
it from the original installation first. Another installation cannot adopt or
stop its live worker; use a separate `--state-dir` for a parallel installation.

## Stop and rollback

For the default Desktop setup, run `node scripts/multi-access.mjs dock-disable`, then quit and reopen ChatGPT. A registered installation also cleans up its login job and owned setting when its next check confirms plugin removal or disablement.

Stopping the loopback helper disconnects its transport clients and may sever Mobile
Remote, including the session requesting the stop. First save work and run:

```sh
node scripts/multi-access.mjs restore-command
```

Manually quit Desktop and run the printed ordinary-launch command. Then:

```sh
node scripts/multi-access.mjs stop
```

Only this helper's verified process is stopped. No first-party daemon, other CLI,
account settings, history or paired devices are stopped/deleted. Retain state for
restarting on the same port. Disable newly enabled Remote only if you choose to,
through normal settings; preserve unrelated pairings. Remove/disable the plugin
separately using the first-party plugin UI. It has no uninstall hook.

References: [Plugin packaging](https://developers.openai.com/plugins/build/plugins),
[Remote](https://learn.chatgpt.com/docs/remote-connections),
[App Server](https://learn.chatgpt.com/docs/app-server).
