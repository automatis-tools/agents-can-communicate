// Independent literals transcribed from each adapter's real-client
// COMPATIBILITY.md and fixtures/README.md observations as they existed before
// Task 6. This module deliberately imports neither manifests nor provenance.
const row = (capability, fixture, event, tool, outcome, idleBehavior, busyBehavior,
  authorityLevel, limitations) => ({ capability, fixture, event, tool, outcome,
  idleBehavior, busyBehavior, authorityLevel, limitations });

const nextTurn = (fixture, event, limitation) => row("delivery.nextTurn", fixture,
  event, null, "model-context-observed", "offers complete peer messages at the next prompt",
  "does not interrupt an in-progress turn", "context", [limitation]);

const withFacts = (client, version, entries, observedAt = "2026-08-16") => entries
  .map(entry => ({ client, version, platform: "darwin-arm64", observedAt, ...entry }));

// A native delivery capture has no hook event or tool: it proves an ordinary
// launch, a protocol contract, and the five delivery branches instead.
const nativeDelivery = (client, version, observedAt, fixture, protocolContract, idle, busy,
  limitations, capabilities = ["delivery.livePush", "delivery.replyRoute"]) => capabilities
  .map(capability => ({
  client, version, platform: "darwin-arm64", observedAt, capability, fixture, event: null,
  tool: null, protocolContract, outcome: "native-delivery-observed", idleBehavior: idle,
  busyBehavior: busy, authorityLevel: "experimental", limitations }));

const antigravityDesktopLimitations = Object.freeze([
  "captured on the desktop app 2.19.1 (Antigravity.app) on darwin-arm64 with ACC 0.8.5's installed"
    + " hooks, in one conversation of a probe project opened in the app",
  "the hooks ran as direct children of the app's language server; no agy process took part",
]);
const antigravityDesktopLiveLimitations = Object.freeze([
  "Observed on darwin-arm64 with Antigravity 2.19.1, the desktop app (Antigravity.app), model Gemini 3.8 Flash, in one conversation of a probe project opened in the app, through a private candidate built from this branch and installed into an isolated ACC data home that the app was launched with.",
  "No relay and no command for the agent to run: ACC found the app's language server as the hook's parent, read its endpoint from the server's command line at each bind and offer, and pushed through the server's own agentapi; the endpoint record carries the server's pid, start time and port, never the token.",
  "An idle conversation woke with no user input. A message accepted while the model streamed a long answer was presented after that answer completed, uninterrupted. The desktop UI shows each push as a collapsed ACC peer message entry.",
  "The agent's acc commands fail inside the app's sandbox and run once the model retries outside it; with the wrapper's grant already in ~/.gemini/config/config.json, that retry ran without an approval prompt.",
  "With the app quit, a message stayed queued as recipient_offline. After the app restarted - a new language server, token and port - the conversation's first user turn bound it again, and the next push woke it.",
  "The app runs no SessionStart for a conversation it reopens, so after a restart live delivery returns at the conversation's next turn, not before.",
]);
const antigravityRelayLimitations = Object.freeze([
  "Observed on darwin-arm64 with Antigravity CLI 1.2.7 in the TUI, model Gemini 3.8 Flash, through a private candidate built from this branch and installed into an isolated ACC data home; print mode ends with its turn and runs no relay.",
  "The agent started the relay once for the conversation through run_command, after ACC's one-time context line named the command; the operator approved that command and each acc reply once at the client's permission prompt. ACC writes no permission rule.",
  "The relay holds the session's language-server address and CSRF token in memory only; ACC's registration carries a nonce and a socket path, never the endpoint. ANTIGRAVITY_AGENTAPI_EXE named the same agy the relay runs.",
  "An idle session woke with no user input. A message accepted while the model was streaming a long text answer was presented only after that answer completed. A message accepted while a turn waited on a tool permission was presented at that turn's next model invocation, after the tool returned, rather than after the turn.",
  "The busy branch took three sends: the first landed at a tool boundary as above, the second arrived after the answer had already finished and so showed an idle wake; the third, timed against the running stream, is the one recorded.",
  "The model receives each push as a SYSTEM_MESSAGE; the send-message title is not shown to it.",
  "The observed reply loop uses the installed acc reply CLI; native delivery.replyRoute remains false. The router reports a relay push as transport live-adapter.",
  "A repeated logical message kept its message id, took the durable path on the second send, and was pushed and answered once.",
  "Antigravity runs no SessionEnd: the relay retired itself about five seconds after its agy exited, and a later message stayed queued in the durable inbox.",
  "The first TUI session in a folder trusted at that launch hands every hook an empty workspacePaths even with --add-dir, so that session gets no ACC context and no relay prompt; the next launch in the now-trusted folder does.",
]);

const codexLocalDaemonLimitations = Object.freeze([
  "Observed on darwin-arm64 with an already-running LocalDaemon and ordinary commands; ACC adds no launch arguments and owns no vendor daemon lifecycle.",
  "Recorded recipient opt-in and exact current thread, canonical cwd, live process, stable version and protocol checks are required for every session.",
  "A 120-second delivery lease can refresh on demand for the same non-retired endpoint; this does not renew the 24-hour presence expiry.",
  "Unsupported or Embedded sessions and unreachable or rejected endpoints retain durable inbox delivery; accepted vendor queue entries cannot be withdrawn by policy off or uninstall.",
  "A loaded daemon thread may execute opted-in messages after its TUI exits. TUI detachment is not SessionEnd; explicit thread archive or actual server teardown retires it.",
  "Transport deduplication covers a pending queue entry only. Execution can repeat after queue consumption and acknowledgement loss.",
  "The observed reply loop uses the installed acc reply CLI; native delivery.replyRoute remains false. No new lifecycle, guard or next-turn certification follows.",
  "P16 is controlled endpoint fault injection. P18 uses an actual legacy npm artifact; its unrelated Claude shell artifact is not a real Claude capability capture.",
]);

const codexNativeDelivery = (version, observedAt, fixture) => nativeDelivery("codex-cli", version,
  observedAt, fixture,
  "codex-app-server-thread-queue-v1", "offered", "queued_after_turn",
  codexLocalDaemonLimitations, ["delivery.livePush"])
  .map(entry => ({ ...entry, launchMode: "ordinary-command-with-installed-hooks" }));

// A payload with no event name in it. Antigravity CLI sends no
// `hook_event_name`, and two of its four events carry byte-identical envelopes,
// so the fixture cannot name its own event and the provenance record is what
// says which hook ran. `eventInPayload: false` makes the conformance check
// assert the absence rather than skip the field.
const noEventField = entries => entries.map(entry => ({ ...entry, eventInPayload: false }));

export const PASS_EXPECTATIONS = Object.freeze({
  // Captured on the one version this client has been measured on. Three
  // capabilities, and the list of what is missing is longer than the list of
  // what is here: no tool event loads, so no guard; no SessionEnd, so no
  // lifecycle deregistration. Live push is captured through the relay the agent
  // starts, in the TUI only.
  "adapter-antigravity": [...withFacts("antigravity-cli", "1.2.7", noEventField([
    row("lifecycle.sessionStart", "fixtures/SessionStart-1.2.7.json", "SessionStart", null,
      "event-observed", "fires when a session starts",
      "fires before the first model invocation", "advisory",
      ["captured in print mode only",
        "no hook_event_name field; the event is known only from the command argument",
        "hooks attach only when the Antigravity session has an open workspace; an ordinary"
        + " print-mode turn sends an empty workspacePaths and no session is created. This"
        + " capture used --add-dir"]),
    row("context.beforeTurnInjection", "fixtures/PreInvocation-1.2.7.json", "PreInvocation",
      null, "model-visible", "waits for the next invocation",
      "does not interrupt an in-progress invocation", "context",
      ["requires the injectSteps ephemeralMessage envelope",
        "userMessage and toolCall injection types were not exercised",
        "hooks attach only when the Antigravity session has an open workspace; an ordinary"
        + " print-mode turn sends an empty workspacePaths and no session is created. This"
        + " capture used --add-dir"]),
    row("delivery.nextTurn", "fixtures/PreInvocation-1.2.7.json", "PreInvocation", null,
      "model-visible", "offers complete peer messages at the next invocation",
      "does not interrupt an in-progress invocation", "context", [
        "delivery requires the next invocation; there is no live push and no reply route",
        "the end-of-turn Stop continuation carries its reason to the model and is a bounded"
        + " nudge, not a gate: this adapter continues one turn at most once and the client"
        + " caps consecutive continuations itself (vendor 1.1.9)",
        "the continuation ceiling's own value was not captured, and neither was what the"
        + " model is told when it is reached",
        "captured on darwin-arm64 in print mode only; Linux, Windows and interactive"
        + " sessions were not observed",
        "agy agentapi send-message needs the running session's language-server address and"
        + " CSRF token, and hooks are given neither, so ACC has no live push",
        "reply routing back to ACC was not observed",
        "hooks attach only when the Antigravity session has an open workspace; an ordinary"
        + " print-mode turn sends an empty workspacePaths and no session is created. This"
        + " capture used --add-dir",
      ]),
  ]), "2026-09-20"),
  ...nativeDelivery("antigravity-cli", "1.2.7", "2026-09-21T19:29:23.548Z",
    "fixtures/delivery/antigravity-cli-1.2.7-relay-product.json", "antigravity-agentapi-relay-v1", "offered",
    "queued_after_turn", antigravityRelayLimitations, ["delivery.livePush"])
    .map(entry => ({ ...entry, launchMode: "ordinary-command-with-installed-hooks" })),
  // Antigravity 2.0, the desktop app, on its own version line (2026-10-04).
  ...withFacts("antigravity-desktop", "2.19.1", noEventField([
    row("lifecycle.sessionStart", "fixtures/desktop-2.19.1.json", "SessionStart", null, "event-observed",
      "fires when a conversation starts", "fires before the first model invocation", "advisory",
      antigravityDesktopLimitations),
    row("context.beforeTurnInjection", "fixtures/desktop-2.19.1.json", "PreInvocation", null, "model-visible",
      "waits for the next invocation", "not observed in the desktop app", "context",
      [...antigravityDesktopLimitations, "requires the injectSteps ephemeralMessage envelope, as Antigravity CLI"]),
    row("delivery.nextTurn", "fixtures/desktop-2.19.1.json", "PreInvocation", null, "model-visible",
      "offers complete peer messages at the next invocation", "not observed in the desktop app", "context",
      [...antigravityDesktopLimitations, "the agent's acc reply runs only outside the app's sandbox, which the"
        + " app approves by its grants in ~/.gemini/config/config.json"]),
  ]), "2026-10-04"),
  ...nativeDelivery("antigravity-desktop", "2.19.1", "2026-10-05T04:34:55.036Z",
    "fixtures/delivery/antigravity-desktop-2.19.1-product.json", "antigravity-desktop-agentapi-v1", "offered",
    "queued_after_turn", antigravityDesktopLiveLimitations, ["delivery.livePush"])
    .map(entry => ({ ...entry, launchMode: "ordinary-command-with-installed-hooks" }))],
  "adapter-claude-code": withFacts("claude-code", "2.1.233", [
    row("lifecycle.sessionStart", "fixtures/SessionStart.json", "SessionStart", null,
      "event-observed", "fires when a session starts", "fires before the first model turn",
      "advisory", ["capture used a one-session --plugin-dir"]),
    row("lifecycle.sessionEnd", "fixtures/SessionEnd.json", "SessionEnd", null,
      "event-observed", "fires when a session exits", "does not run until the session exits",
      "advisory", ["cannot write a handoff after the model has stopped"]),
    row("context.beforeTurnInjection", "fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      null, "model-context-observed", "waits for the next user prompt",
      "does not interrupt an in-progress turn", "context",
      ["requires the hookSpecificOutput additionalContext envelope"]),
    row("guards.beforeWrite", "fixtures/PreToolUse-Edit.json", "PreToolUse", "Edit",
      "tool-denied-before-mutation", "no write exists to guard",
      "denies a file edit before disk mutation", "blocking",
      ["runtime writes are outside the hook boundary"]),
    row("guards.beforeShell", "fixtures/PreToolUse.json", "PreToolUse", "Bash",
      "tool-denied-before-execution", "no shell call exists to guard",
      "denies a Bash call before execution", "blocking",
      ["only tool calls reaching PreToolUse are guarded"]),
    nextTurn("fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      "delivery requires the next normal user turn"),
    // The inbox wake's product capture: a private candidate of this branch,
    // real Claude Code 2.1.282 sessions, six cases. The Channel captures it
    // replaced are history now, kept as fixtures beside it.
    ...nativeDelivery("claude-code", "2.1.282", "2026-09-25T21:35:56.792Z",
      "fixtures/delivery/claude-code-2.1.282.json", "claude-code-inbox-socket-v1", "offered",
      "presented_between_tool_calls", [
      "Observed on darwin-arm64 with Claude Code 2.1.282 in the TUI, model Sonnet 5, auto permission mode, through a private candidate built from this branch and installed with an isolated ACC data home; the plugin registration in the real Claude config directory was restored byte for byte afterwards.",
      "Every wake carried ACC wording and the message id only. The body reached the model through the UserPromptSubmit projection that each delivered wake fired, inside the untrusted acc-peer-message block.",
      "An idle session started a turn with no user input. A wake sent while a Bash tool call ran was taken after that call returned and before the next one, and the turn continued.",
      "The observed reply loop uses the installed acc reply CLI; native delivery.replyRoute remains false. The router reports a wake as outcome woken via claude-inbox and leaves the receipt queued until the hook's output carried the body, which records it offered via next-turn.",
      "A repeated logical send kept its message id, took the durable path because the receipt was already acknowledged, and produced exactly one wake.",
      "Two sessions in one workspace each bound their own inbox; a message addressed to one never woke the other.",
      "An exited session left no registry entry; the next message stayed queued as recipient_unavailable.",
      "A receiving session in bypassPermissions mode was not captured; Claude Code documents that such a session holds each wake whose sender does not attest bypass, and ACC never attests a mode.",
      "Linux and native Windows remain uncaptured.",
    ], ["delivery.livePush"])
      .map(entry => ({ ...entry, launchMode: "ordinary-command-with-installed-hooks" })),
  ]),
  "adapter-codex": [
    ...withFacts("codex-cli", "0.147.0", [
    row("lifecycle.sessionStart", "fixtures/SessionStart.json", "SessionStart", null,
      "event-observed", "fires when a client session starts",
      "fires before the first model turn", "advisory",
      ["plugin hooks must be explicitly trusted by the user"]),
    row("lifecycle.sessionEnd", "fixtures/SessionEnd.json", "SessionEnd", null,
      "event-observed", "fires when a client session exits",
      "does not run until the session exits", "advisory",
      ["plugin hooks must be explicitly trusted by the user"]),
    row("context.beforeTurnInjection", "fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      null, "model-context-observed", "waits for the next user prompt",
      "does not interrupt an in-progress turn", "context",
      ["stdout arrives as an unwrapped developer-role message"]),
    row("guards.beforeWrite", "fixtures/PreToolUse.json", "PreToolUse", "apply_patch",
      "tool-denied-before-mutation", "no write exists to guard",
      "blocks an apply_patch call before disk mutation", "blocking",
      ["runtime and unrecognised shell writes can bypass the guard"]),
    nextTurn("fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      "delivery requires the next normal user turn"),
    ]),
    ...codexNativeDelivery("0.152.1", "2026-09-08T10:45:27.843Z",
      "fixtures/delivery/codex-cli-0.152.1-local-daemon-current-binding-product.json"),
    ...codexNativeDelivery("0.153.4", "2026-09-08T10:45:35.663Z",
      "fixtures/delivery/codex-cli-0.153.4-local-daemon-current-binding-product.json"),
    // #132: a busy thread's message joins its running turn through turn/steer.
    ...nativeDelivery("codex-cli", "0.171.0", "2026-11-24T00:18:00.680Z",
      "fixtures/delivery/codex-cli-0.171.0-turn-steer.json", "codex-app-server-thread-queue-v1",
      "offered", "presented_in_running_turn", [
      "Observed on darwin-arm64 with Codex CLI 0.171.0 in the TUI on its app-server daemon, model gpt-6.2-sol at low reasoning effort, through a private candidate built from this branch and installed into an isolated HOME, CODEX_HOME and ACC data home; the hooks were trusted by writing the hashes Codex's hooks/list reported, as /hooks records them.",
      "ACC reads the newest turn with thread/turns/list and its items not loaded, and steers with turn/steer naming that turn. A message sent seven seconds into a running turn joined that turn as user input; the model answered it with acc reply six seconds later, and the turn ran another 56 seconds through three shell commands.",
      "An idle thread started a turn for its message with no user input. A thread with no running turn, a daemon that cannot list turns, and a turn that ends before the steer take the queue, which holds a busy thread's message until its turn ends; the last two are covered by tests, not by this capture.",
      "The observed reply loop uses the installed acc reply CLI; native delivery.replyRoute remains false. The busy prompt asked the model to answer peer questions with acc reply; a model may also leave a steered message for after its current step.",
      "A repeated logical send kept its message id and was not offered again, because its receipt was no longer queued: a steered message is never withdrawn or repeated.",
      "Stopping the daemon closed the session; the next message stayed queued as recipient_offline. Linux and native Windows remain uncaptured for this path.",
    ], ["delivery.livePush"]).map(entry => ({ ...entry, launchMode: "ordinary-command-with-installed-hooks" })),
  ],
  // Re-captured on the version this machine actually runs. 0.57.0 added folder
  // trust, which silently downgrades the approval mode and with it the toolset,
  // so the guard paths are reachable only from an explicitly trusted folder.
  "adapter-gemini-cli": withFacts("gemini-cli", "0.57.0", [
    row("lifecycle.sessionStart", "fixtures/SessionStart-0.57.0.json", "SessionStart", null,
      "event-observed", "fires when a session starts", "fires before the first model turn",
      "advisory", ["capture used an isolated HOME and a locally stubbed model endpoint"]),
    row("lifecycle.sessionEnd", "fixtures/SessionEnd-0.57.0.json", "SessionEnd", null,
      "event-observed", "fires when a session exits", "does not run until the session exits",
      "advisory", ["handoff must be written before session end"]),
    row("context.beforeTurnInjection", "fixtures/BeforeAgent-0.57.0.json", "BeforeAgent", null,
      "model-context-observed", "waits for the next user prompt",
      "does not interrupt an in-progress turn", "context",
      ["requires the hookSpecificOutput additionalContext envelope; the client forwards it"
        + " to the model as a <hook_context> part"]),
    row("guards.beforeWrite", "fixtures/BeforeTool-0.57.0.json", "BeforeTool", "write_file",
      "tool-denied-before-mutation", "no write exists to guard",
      "blocks write_file before mutation", "blocking",
      ["write tools are absent in the default and plan approval modes; the capture used yolo",
        "an untrusted folder silently downgrades the approval mode, so the capture disabled"
        + " security.folderTrust"]),
    row("guards.beforeShell", "fixtures/BeforeTool-shell-0.57.0.json", "BeforeTool",
      "run_shell_command", "tool-denied-before-execution", "no shell call exists to guard",
      "blocks run_shell_command before execution", "blocking",
      ["run_shell_command is absent below the yolo approval mode",
        "a deny must be {\"decision\":\"block\"}; the hookSpecificOutput permissionDecision"
        + " shape still does not deny on this client"]),
    nextTurn("fixtures/BeforeAgent-0.57.0.json", "BeforeAgent",
      "delivery requires the next normal user turn"),
  ], "2026-09-03"),
  "adapter-grok": [],
  "adapter-kimi": [...withFacts("kimi", "0.36.1", [
    row("lifecycle.sessionStart", "fixtures/SessionStart.json", "SessionStart", null,
      "event-observed", "fires when a session starts", "fires before the first model turn",
      "advisory", ["prompt-mode session end is not emitted"]),
    row("lifecycle.heartbeat", "fixtures/SessionHeartbeat.json", "SessionHeartbeat", null,
      "fixed-cadence-observed", "fires every 60 seconds while idle",
      "continues on the same fixed cadence", "advisory",
      ["a process that exits before one minute emits no heartbeat"]),
    row("context.beforeTurnInjection", "fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      null, "model-context-observed", "waits for the next user prompt",
      "does not interrupt an in-progress turn", "context",
      ["the client wraps raw stdout as hook_result"]),
    row("guards.beforeWrite", "fixtures/PreToolUse-Write.json", "PreToolUse", "Write",
      "tool-denied-before-mutation", "no write exists to guard",
      "denies Write before mutation", "blocking",
      ["runtime writes are outside the hook boundary"]),
    row("guards.beforeShell", "fixtures/PreToolUse-Bash.json", "PreToolUse", "Bash",
      "tool-denied-before-execution", "no shell call exists to guard",
      "denies Bash before execution", "blocking",
      ["only tool calls reaching PreToolUse are guarded"]),
    nextTurn("fixtures/UserPromptSubmit.json", "UserPromptSubmit",
      "delivery requires the next normal user turn"),
  ]), ...withFacts("kimi", "2.4.0", [
    row("delivery.nextTurn", "fixtures/Stop-2.4.0.json", "Stop", null, "model-context-observed",
      "ordinary idle TUI remains next-turn only", "one peer body continues the current response as system_trigger",
      "context", ["continuation requires an explicit actionable or all recipient policy",
        "Kimi permits one continuation per turn", "no ordinary idle-TUI wake is claimed"]),
  ], "2026-10-29"),
  ...nativeDelivery("kimi", "2.4.0", "2026-10-31T17:20:24.369Z",
    "fixtures/delivery/kimi-web-2.4.0.json", "kimi-web-prompt-wake-v1", "offered", "queued_after_turn", [
    "captured only with a pre-existing loopback Kimi Web 2.4.0 server on darwin-arm64 and yolo permission mode",
    "the session lock or lease check to prompt submit reaper race remains because the client has no conditional warm-only submit",
    "the observed reply loop uses the installed acc reply CLI; native delivery.replyRoute remains false",
    "server restart or token rotation requires a fresh installed-hook binding before another wake",
  ], ["delivery.livePush"]).map(entry => ({ ...entry,
    launchMode: "ordinary-command-with-installed-hooks" }))],
  "adapter-pi": [...withFacts("pi", "1.8.0", [
    row("lifecycle.sessionStart", "fixtures/session_start.json", "session_start", null,
      "event-observed", "fires when a session starts or replaces another one",
      "fires before the first model turn", "advisory", ["Pi does not wait for ACC's hook"]),
    row("context.beforeTurnInjection", "fixtures/before_agent_start.json", "before_agent_start",
      null, "model-context-observed", "waits for the next run",
      "does not add to a run that has started", "context",
      ["captured in RPC mode with a local model stand-in"]),
    row("delivery.nextTurn", "fixtures/before_agent_start.json", "before_agent_start", null,
      "model-context-observed", "offers complete peer messages at the start of the next run",
      "does not add to a run that has started", "context",
      ["delivery requires a run, which a user prompt or an ACC wake starts"]),
    row("guards.beforeWrite", "fixtures/tool_call-write.json", "tool_call", "write",
      "tool-denied-before-mutation", "no write exists to guard",
      "blocks write and edit before the file changes", "blocking",
      ["covers Pi's own write and edit tools, not a tool that another extension adds"]),
    row("guards.beforeShell", "fixtures/tool_call-bash.json", "tool_call", "bash",
      "tool-denied-before-mutation", "no shell call exists to guard",
      "blocks bash before the command runs", "blocking",
      ["covers writes that the command text shows",
        "the optional Windows powershell tool and the user's own ! commands are outside the guard"]),
    row("lifecycle.sessionEnd", "fixtures/session_shutdown.json", "session_shutdown", null,
      "event-observed", "fires on exit and when another session replaces this one",
      "Pi ends the run first", "advisory", ["a killed Pi process sends no event"]),
  ], "2026-12-16"), ...nativeDelivery("pi", "1.8.0", "2026-12-16T19:36:33.232Z",
    "fixtures/delivery/pi-1.8.0.json", "pi-loopback-wake-v1", "offered", "queued_after_turn", [
      "captured with interactive Pi 1.8.0 sessions on darwin-arm64 and one model, GPT-6.2 Sol through a ChatGPT plan",
      "the wake carries only a message id; a message that arrives during a run waits until that run ends, and the model then reads the body from the ACC inbox",
      "the observed replies use ACC's MCP tools; native delivery.replyRoute remains false",
      "a sender whose sandbox blocks 127.0.0.1, such as a Codex command, needs approved execution to wake Pi",
      "a repeated send with the same key reports a wake again, and Pi shows the message once",
    ], ["delivery.livePush"]).map(entry => ({ ...entry,
    launchMode: "ordinary-command-with-installed-hooks" }))],
});
