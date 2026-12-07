# Compatibility and recovery

The package is macOS-only. It requires Node 22+, `npm ci` from the lockfile, an installed
first-party Codex CLI, and ChatGPT Desktop/Mobile with authorized Remote access.
It uses the supported CLI remote transport and an undocumented Desktop launch
override. It is an experimental local helper, not an OpenAI-supported integration.

The original end-to-end proof passed with Desktop 26.924.22138 (11645), bundled
CLI 0.158.0-alpha.2.1, daemon/CLI 0.157.1, and user-reported Android ChatGPT
1.2026.258 on Android 13. That proves the architecture on that configuration, not
all platforms/releases. The packaged helper has independent tests; rerun the full
UI matrix on each newly deployed host or app upgrade.

- On Desktop 26.1201.41126 (33981) and daemon/CLI 0.174.0, the user quit ChatGPT, launched it from the original Dock icon, and saw their Desktop message appear live in the open CLI. The graphical login supplied the local Unix WebSocket URL. Mobile and persistence after login are outside that test.
- Desktop 26.1123.101703 (33106) and daemon 0.174.0 accepted a Desktop message in an active CLI chat with `desktop-command --direct`'s URL format. A hostless Unix URL caused Desktop to select its SOCKS proxy and fail on port 1080. The explicit localhost hostname selects a local connection. Mobile requires a separate live check.
- `CODEX_APP_SERVER_USE_LOCAL_DAEMON=1` was skipped on the tested installation.
  The existing `CODEX_APP_SERVER_WS_URL` launch override worked with the local
  byte-forwarding adapter. Do not patch the installed bundle if either option fails.
- The helper allocates a port once and saves it. On a later collision it fails
  rather than silently moving Desktop to another endpoint. Diagnose the owner;
  never terminate an unknown process to free the port. A deliberate port change
  requires stopping this helper, configuring it, and manually relaunching Desktop.
- `start` does not resume chats, send prompts, enable Remote, pair devices, or
  execute the printed Desktop command. It cannot move an existing private runtime
  into the canonical daemon. Use a fresh disposable thread for initial validation.
- Installed plugins are cached. State/logs live outside that cache; do not put
  LaunchAgents or persistent processes directly on disposable cache paths. The login
  job runs a private copy of its code from Application Support. Run configure after
  a plugin or Node installation changes. Stop the old loopback helper before a
  plugin upgrade; update/restart and verify the preserved endpoint. Do not delete
  old state to force an upgrade while Desktop is connected.
- A stale operation lock fails closed. `doctor` reports its recorded owner. If
  the owner is no longer alive, inspect this one private lock file and use an
  explicit operator-approved repair; never delete broad state directories or a
  live operation's lock. A worker crash after normal startup does not retain the
  short-lived operation lock; `start` can restart it on the same port.
- A PID whose command does not match this installation is not owned by the
  helper. Stop/start refuse to signal or take over such a process.
- Read-only commands can still require ordinary sandbox permission to inspect
  processes or connect to the Unix socket. Request normal approval; don't work
  around a rejection. Never read authentication files.
- A running helper says nothing about a phone's UI. First-party Remote must
  already make the host reachable before a phone can request helper startup.
  Ordinary cloud Chat is not a local shell on the host.

Official references:
[App Server](https://learn.chatgpt.com/docs/app-server),
[Remote connections](https://learn.chatgpt.com/docs/remote-connections), and
[plugin packaging](https://developers.openai.com/plugins/build/plugins).
