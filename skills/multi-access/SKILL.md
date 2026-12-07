---
name: multi-access
description: "Set up, launch, diagnose, verify, or stop shared Codex sessions between first-party CLI, ChatGPT Desktop, and ChatGPT Mobile Remote on a macOS host. Also use for shared-session launcher checks and helper-start requests from a connected Mobile Remote session. Not for bootstrapping offline hosts, merging private runtimes, or bypassing ownership controls."
---

# Codex Multi Access

Use one canonical first-party App Server with multiple clients. This plugin adds
only a local transport helper and guided setup; it does not replace any client.

## Locate and inspect

Resolve the plugin root as two directories above this SKILL.md's directory. Run
the bundled CLI using an absolute package-relative path:

`node <plugin-root>/scripts/multi-access.mjs doctor`

Do not assume the working directory is the plugin root or that shell execution is
on the user's Mac. A Mobile Remote project can execute on an SSH environment.
Confirm this is the intended macOS host. If Node 22+ or the pinned dependency is
missing, explain the prerequisite and obtain approval for installation; run
`npm ci --ignore-scripts --no-audit --no-fund` in the plugin root, never a random
workspace. Do not claim a plugin install automatically installs dependencies.

The helper defaults to private per-user state outside the plugin cache. Keep the
same `--state-dir` across commands if overriding it. Never use the old experiment's
state, adopt its PIDs, or overwrite another installation's live state.

## Start on request

For an explicit request to start the helper, run `start` through normal execution
approval. It reuses a running helper, preserves its allocated port, and connects
only to a local user-owned Unix daemon socket. Do not infer permission to stop
unrelated work or restart Desktop. A missing canonical daemon is reported; explain
the effect before using the separate `--start-daemon` option to create/start it.

`status` and `doctor` are read-only. `verify --thread ID` reads only the explicitly
selected thread's metadata and does not subscribe. A healthy adapter is not proof
of Desktop/Mobile UI visibility or current-thread ownership.

For a shared Desktop setup request, run `configure --start-daemon` once on the Mac.
On Desktop 26.1201.41126 (33981), configure sets the local socket in the graphical
login and registers a per-user LaunchAgent to restore the route at sign-in and
check it every 30 seconds. Other newly launched GUI apps can inherit the setting.
Report `automaticDockSharing` from configure and `dockService.loaded` from status.
If Desktop is already open, have the user save work, quit with ⌘Q and reopen the
original app from the Dock, Spotlight or Applications. With CLI 0.174.0 on the
local background server, use plain `codex` in the project. Verify live delivery
in the same chat. Mobile Remote is independent of local Desktop and CLI sharing.
Use `dock-disable` on a rollback request. It removes the login job and owned setting.

For a single launch on builds 33106 and 33981, run `configure` against the running daemon if needed,
then `desktop-command --direct`. This connects Desktop to the CLI daemon through the
user-owned Unix socket. Keep the explicit localhost hostname in the generated URL.
Use `--direct` with `verify`, `plan`, or `observe` on this route. To test mobile, keep
Desktop and CLI attached and ask the user to send a message from their paired phone.

For the loopback adapter route, run `desktop-command` after the helper is healthy. It prints
a launch command. Ask the user to save other Desktop work, quit Desktop, execute
that command themselves, and report back. Do not execute it via another tool or
otherwise bypass an application's Computer Use exclusion. Unknown Desktop builds
require explicit compatibility review before `--accept-untested`; never add that
flag just to make a check pass. The source app remains unmodified.

Have the user complete first-party Remote pairing normally if required. Preserve
account/workspace authentication, approvals and policy. Use `attach-command
--thread ID` to print a native CLI attachment command for that same daemon/thread.
Do not attach a second runtime to an important active private session; a shared
daemon cannot merge independent in-memory sessions.

Before first startup, disclose that the loopback adapter adds no authentication
and is reachable by local applications/users. Use only on a trusted personal Mac;
do not deploy on a shared or untrusted host or treat loopback as user isolation.

## Launch native shared sessions

Use `node <plugin-root>/scripts/shared-session.mjs --check` for a read-only
preflight. Add `--resume UUID` to inspect one selected saved thread's loaded state;
this does not resume or subscribe to it. A `notLoaded` result alone does not prove
another process owns the thread. Never clear writer locks to make it load.

For interactive use, give the user the same command without `--check` to run in
their terminal. The launcher uses the saved configuration when present. Pass the same `--state-dir PATH` when setup used a custom state directory. Before first setup it discovers the default daemon. It probes the selected socket and invokes the
native CLI with its explicit Unix endpoint. It rejects private routing and stops
on failure, without retrying against another runtime. Native TUI options follow
`--`; an initial prompt requires the explicit `--prompt TEXT` launcher option.
It does not launch OpenCoda or change how plain `codex` or third-party clients start.

The default requires host Remote status `connected`, which is not proof of Mobile
UI visibility. Do not add `--allow-remote-off` unless the user chooses local-only
sharing. A missing daemon needs explicit `--start-daemon`; it never restarts or
enables Remote. `--check` cannot be combined with `--start-daemon`.

Existing standalone sessions require a one-time orderly exit and resume on the
shared daemon. Do not stop the active session from inside itself or infer permission
to interrupt unrelated work. New sessions opened through this launcher need no
per-thread enable prompt, provided Desktop/Remote already use the same daemon.
Keep the manual Desktop checkpoint when changing its runtime; no UI exclusion
workaround or shell alias is needed.

## Requests from Mobile

An already connected Mobile Remote session can invoke this host-installed skill
and request `doctor`, `start`, or `status`, subject to the host's normal permissions.
If a previously configured helper is stopped but the host session is still
reachable, start it on the saved port and verify connectivity. Do not promise that
Remote will remain available after the helper/desktop transport fails.

If the Mac is asleep/offline, Desktop is closed, Remote is disabled, or no usable
host execution channel exists, this plugin cannot reach the host to start itself.
Explain the prerequisite; do not invent a cloud wake endpoint, collect credentials,
install an alternate remote backdoor, or restart Desktop through a side channel.
For a reachable host launched in ordinary Desktop mode, starting the helper alone
does not switch that Desktop process; the manual relaunch checkpoint still applies.

The Desktop login job maintains the local socket route. Mobile pairing and the
loopback adapter have independent lifecycles.

## Verify or diagnose

For full verification read [acceptance.md](references/acceptance.md). Use a
disposable thread first. It covers live markers, timed concurrency, queued input,
reconnection, and separate protocol versus human UI evidence. Never count history
after reload as live propagation. Provide all timed-test instructions before the
user switches apps; wait for readiness before starting a harmless timing turn.

For failures or upgrades read [compatibility.md](references/compatibility.md).
Do not patch installed apps, inspect credentials, spoof client ownership, expose
the adapter beyond loopback, or weaken security to achieve a PASS.

## Stop or roll back

Only on an explicit stop/rollback request: warn that stopping the adapter can
disconnect Desktop and Remote, including the channel carrying this request.
For full rollback, run `dock-disable`, print `restore-command` and use the manual Desktop checkpoint
before `stop`. `stop` targets only this helper's verified process and never stops
the first-party daemon or deletes thread history. Do not silently disable Remote
or revoke paired devices. Preserve unrelated work and report what remains running.
