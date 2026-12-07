# Disposable-thread verification

Prerequisites: intended macOS host; authenticated first-party clients; canonical
daemon reachable directly or through a healthy adapter; Desktop opened on the configured route;
normal Remote pairing complete. Do not change approvals for the test.

For a direct Desktop connection, add `--direct` to `plan` and `observe`.

1. Have the user create/open a disposable thread in Desktop. Obtain its exact ID
   from the user or a first-party thread link, not an unrelated transcript search.
2. Run `attach-command --thread ID`; attach a native CLI to this same thread.
   tmux is optional test infrastructure, not a runtime dependency.
3. Run `plan --thread ID` to generate a unique marker prefix and phase markers.
   `plan` reads metadata and writes local test metadata only; it sends no AI turn.
4. Run `observe --thread ID --marker PREFIX --seconds 120` independently of
   Desktop. Redirect output into a private local evidence file if needed. It
   subscribes to this already-loaded thread, sends no turns or approval decisions,
   redacts message/tool content, and unsubscribes at the end. Subscription affects
   thread retention. A disconnected observer is not a successful observation.
5. Ask the user to keep Desktop and Mobile open on that exact thread for ≥60
   seconds; record the interval and explicit human confirmation. The observer
   alone cannot prove Mobile remained connected.
6. Send the CLI marker from the native CLI: `Reply exactly MARKER. Do not use
   tools.` Ask whether Desktop AND Mobile show the new message and response without
   reopening/refreshing. Capture the CLI and matching live event IDs/timestamps.
7. Ask the user to send the Desktop marker and confirm Mobile receives it live;
   inspect the continuously attached CLI for the same new turn.
8. Ask the user to send the Mobile marker and confirm Desktop receives it live;
   inspect the continuously attached CLI again.
9. Active-turn test: provide the exact Mobile QUEUE prompt FIRST and have the user
   prepare it as a draft. Wait for Ready. Start one harmless 90-second timing
   command from the CLI, with no file/network operations. The user submits the
   draft while active, lets both apps finish, then returns to report whether it was
   queued or steered and whether both show matching completed results. Do not
   introduce a new question during the timing window. A new turn after completion
   plus confirmed submission while active proves queue behavior, not steering.
10. Reconnection: close only the designated test CLI. Have Mobile send the
    RECONNECT marker and confirm Desktop receipt. Once complete, reattach the CLI
    to the same daemon and UUID. Check for one matching turn, no observed fork or
    duplicate lifecycle event. This is history catch-up, not a live test.

Record client versions, daemon/helper identities, socket/process checks, thread
and turn IDs, timestamps, retries/errors, and clearly labeled human observations.
`doctor` does NOT prove Desktop owns a TCP connection or that any UI subscribed;
use scoped read-only process/socket diagnostics and the live UI checkpoints.

Report PASS only when every required observation is backed by evidence. Otherwise
report PARTIAL/BLOCKED with the precise missing evidence or enforced boundary.
Conclude with a keep-running versus rollback choice. Do not treat a user's missed
timing window as an application failure. Do not collect account tokens or unrelated
threads. The observer output must never be used as an automated UI screenshot claim.
