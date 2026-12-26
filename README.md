<div align="center">

# orca-plugins

**Orca desktop plugins for supervising coding agents — live activity tracing and a cross-project session inbox.**

[English](README.md) · [简体中文](README.zh-CN.md)

<br>

![Orca](https://img.shields.io/badge/Orca-%3E%3D1.4.259-6E56CF)
![License](https://img.shields.io/badge/license-MIT-green)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8.3-3178C6?logo=typescript&logoColor=white)
![Runtime deps](https://img.shields.io/badge/npm%20runtime%20deps-none-brightgreen)

</div>

---

## Table of Contents

- [Plugins](#plugins)
- [Getting Started](#getting-started)
- [Using Both Together](#using-both-together)
- [Development](#development)
- [Permissions & Privacy](#permissions--privacy)
- [License](#license)

## Plugins

| Plugin | Version | Min Orca | One-liner |
| --- | --- | --- | --- |
| [<img src="assets/activity.svg" width="18" alt=""> Vivid Activity Trace](orca-activity-trace/) | 1.0.0 | 1.4.259 | Live agent activity per workspace — folded steps, change summaries, approval & wait indicators |
| [<img src="assets/layers.svg" width="18" alt=""> Fleet Console](orca-fleet-console/) | 0.1.0 | 1.4.291 | Cross-project session inbox — needs attention, finished-unread, running, recently read |

Orca loads the TypeScript sources directly: no build step, no npm runtime dependencies, no network or external resources.

### Vivid Activity Trace

Watch what an agent is doing right now, in the right sidebar.

- **Live steps** for the focused (or all) workspaces: commands, paths, diffs, thinking snippets, results and errors, with automatic folding of earlier steps.
- **Change summaries** per step — only confirmed line changes are counted; partial patches and oversized diffs are marked as uncounted.
- **Approval & wait indicators** — `blocked` and `waiting` mean a human is needed; they never imply approval.
- **Local transcript completion** for Antigravity, Claude Code, Codex and Pi sessions on this machine (toggle with `transcripts`; no remote log access).
- `Mod+Alt+V` toggles the right sidebar. `activity-trace.demo` shows synthetic data, `activity-trace.scope` switches workspace scope, `activity-trace.reset` clears history.

→ Full guide: [orca-activity-trace/README.md](orca-activity-trace/README.md)

### Fleet Console

One inbox for every agent session across all projects.

- **Priority inbox**: needs attention → finished-unread → running → recently read; the longest-waiting request is listed first, failures before stale successes.
- **Fast triage**: click top-bar counters to quick-filter, type to search workspace, project, agent, title or branch.
- **Jump, don't hunt**: `Mod+Alt+N` jumps to the next item needing attention, `Mod+Alt+Shift+N` to the next unread result; clicking a session locates its terminal or opens the workspace.
- **Read tracking** with ✓ per row, bulk mark-all-read (60 s undo), optional auto-read on focus for confirmed single-agent sessions.
- Never reads transcripts, terminal output or tool calls, and never starts or resumes an agent.

→ Full guide: [orca-fleet-console/README.md](orca-fleet-console/README.md) · Design & acceptance rules: [SPEC.md](orca-fleet-console/SPEC.md)

## Getting Started

Run inside the plugin directory:

```sh
orca plugin install . --json
```

On the first `approval_required` prompt, review the source, files and requested capabilities, then approve once with the `--approve <fingerprint>` command the CLI prints. Open the right sidebar and select the plugin's tab (Activity Trace has `Mod+Alt+V`, Fleet Console `Mod+Alt+U`).

## Using Both Together

They are independent and can be installed side by side. When both are installed, it is recommended to turn off Activity Trace's status bar badge: **Fleet Console finds the session, Activity Trace shows what happened inside it.** Neither plugin needs to authorize the other.

## Development

Orca loads TypeScript directly — no bundling, no runtime npm dependencies. In the plugin directory:

```sh
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
npm exec --offline --package=typescript@5.8.3 -- tsc -p . --noEmit
```

The last command needs TypeScript 5.8.3 in the npm cache. `plugin check` does not mount the HTML panel — verify in the desktop app with `orca plugin dev load . --json` (or `orca plugin dev watch .`) before shipping UI changes.

## Permissions & Privacy

Both plugins run as `trusted-worker` and request only `agent:read`, `workspace:read/write`, `storage:own` and `settings:own`. Activity Trace can optionally read local transcripts (disable with `transcripts`); Fleet Console reads no transcripts, terminal output or tool calls at all. Workspace write is used solely for jump-to-terminal / open-workspace. Details in each plugin's README.

## License

MIT — see [LICENSE](LICENSE). Third-party sources and attributions (Vivid Activity, Pitwall, paseo-chat-polish, Lucide): [NOTICE](orca-activity-trace/NOTICE).
