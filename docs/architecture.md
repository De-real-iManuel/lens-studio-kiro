# Architecture

## Principles

- Bridge existing pieces; do not rebuild them. Lens Studio provides the MCP server. CLAD provides skills and agents. Kiro provides MCP client, agents and Powers.
- No CLAD content in this repository or npm package. Fetch the exact pinned commit at install time.
- No secrets in files. The token lives in the user environment and is referenced as `${LENS_STUDIO_MCP_TOKEN}`.
- Every change is recorded in a manifest, backed up before overwrite, and reversible.
- Report only what was checked.

## Components

```text
npx lens-studio-kiro setup
        |
        v
  detection/            find Kiro, Lens Studio, project (.esproj), endpoint + token (.mcp.json), probe MCP
  upstream.ts           fetch pinned CLAD commit with git into ~/.lens-studio-kiro/upstream/<commit>, verify
  config/               mcp.json planning/merge, .gitignore block, token store, install manifest
  installer/            agents (generated), Power builder, install/uninstall
  diagnostics/          doctor checks
  cli/                  argument parsing, prompts, output
```

### A. Lens Studio MCP connection

Lens Studio writes `<project>/.mcp.json` with the endpoint (dynamic port) and bearer token for the window that has the project open. That file is the discovery mechanism, so there is no port scanning. `--url` overrides it when it is missing. Setup performs an MCP `initialize` handshake (negotiating `2025-06-18`, `2025-03-26`, `2024-11-05`) that reads nothing from the scene. The result is shown as passed only when the server really answered.

Token handling: read from `.mcp.json` or stdin, stored with an OS-specific mechanism (Windows user environment through PowerShell stdin; macOS launchd plus `0600` file; Linux `environment.d` plus `0600` file), referenced by name in Kiro's config, compared by hash in `doctor`, never printed.

The Kiro config is written to the project's `.kiro/settings/mcp.json` (workspace scope) because the port and token belong to one Lens Studio window. Existing servers and unknown keys are preserved.

### B. Kiro Power

`power/` holds the files owned by this project: `plugin.json` (Agent Plugins 1.0 manifest), `dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/workflows.md` (workflow to MCP tool to skill table), and a troubleshooting skill. `setup` assembles them with byte-identical copies of the upstream `skills/`, `references/` and `agents/` into `~/.lens-studio-kiro/power/lens-studio-clad`. The copy is unavoidable: the Agent Plugins specification requires package files to resolve inside the plugin root, so the cached checkout cannot be referenced in place. The Power contains no MCP server definition on purpose; the endpoint is per project and per session.

Kiro's Power import is a GUI action, so it is a documented manual step. The automated path does not depend on it.

### C. Agents without the Power

Five agents are generated into the project's `.kiro/agents/`. Each lists `resources: skill://~/.lens-studio-kiro/upstream/<commit>/plugins/ls-clad/skills/*/SKILL.md` so skills load without any copy. Files carry no machine-specific paths and no credentials, so they can be committed. Four agents defer to the upstream agent procedure file at run time instead of restating it, and share one runtime-mapping text (`templates/runtime-mapping.md`) that translates Claude-specific mechanisms.

### D. CLAD upstream integration

`upstream.json` pins repository, commit, plugin version, licence and skill count. `verifyUpstream` checks the Apache licence text, plugin name and version, one `SKILL.md` per skill folder with matching `name`, the expected count, the commit and a clean working tree. Update procedure: [maintenance.md](maintenance.md).

### E. CLI

Zero runtime dependencies (`node:util.parseArgs`, `fetch`, `node:readline`). Commands: `setup`, `doctor`, `update`, `uninstall`. Exit codes: 0 success, 1 failure, 2 usage error or confirmation required. Without a terminal, changing commands refuse to apply unless `--yes` is passed.

## Install manifest

`.kiro/lens-studio-kiro.json` records the tool version, upstream commit, MCP URL, whether the MCP file was created by setup, and a SHA-256 for each generated file. `uninstall` removes only unchanged recorded files (edited ones stay unless `--force`); `doctor` warns about edits.

## Failure model

- Upstream or environment check fails: nothing is written.
- MCP server not answering: configuration is still written (it may be started later), and the summary says the live connection is unverified.
- A written file does not read back identical: setup exits 1 and points to the backups.

## Deliberately not built

An MCP server or proxy, a fork of CLAD, port scanning, automatic Power import, a background daemon, telemetry.
