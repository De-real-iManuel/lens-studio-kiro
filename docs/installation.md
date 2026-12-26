# Installation

## Prerequisites

- Node.js 18.17+, git, Kiro IDE.
- Lens Studio 5.25+ with your project open and its MCP server started. Lens Studio then writes `.mcp.json` into the project folder.

## Install

```bash
cd path/to/your/lens-studio-project     # the folder with the .esproj file
npx lens-studio-kiro setup
```

The command shows what it will change and asks first. Use `--dry-run` to preview, `--yes` to skip the question (required when there is no terminal).

After it finishes:
1. Restart Kiro. The token environment variable is read at startup. On Linux, log out and back in, or start Kiro from a terminal that ran `. ~/.lens-studio-kiro/token.env`. On macOS, start Kiro from a terminal that ran that line (`kiro .`), or re-run setup with `--launchd` (token briefly visible in the process list; lost on reboot).
2. Open the project folder as the Kiro workspace.
3. In the MCP server view, confirm `lens-studio` is connected (reconnect if not).
4. Select the `clad` agent and ask it to list the root objects of the scene.
5. Optional: Powers panel, Add Custom Power, Import power from a folder, choose the path `setup` printed (`~/.lens-studio-kiro/power/lens-studio-clad`). If you imported an earlier prototype Power, remove it first to avoid duplicates.

Run `npx lens-studio-kiro doctor` at any time. It sends one MCP handshake to Lens Studio (no scene data); add `--offline` to avoid that. After restarting Lens Studio, re-run `setup` (port and token can change), then restart Kiro.

## Manual configuration (when detection fails)

```bash
npx lens-studio-kiro setup --url http://localhost:<port>/mcp --token-stdin
```

Paste the token when it reads standard input (or pipe it from a file). Copy the port and token from Lens Studio's "Copy MCP Config". Do not put the token on the command line or in files.

## Update and uninstall

```bash
npx lens-studio-kiro@latest update      # moves to the CLAD commit pinned by the newest release
npx lens-studio-kiro update --check     # compares pin and upstream, changes nothing
npx lens-studio-kiro uninstall          # removes what setup recorded
npx lens-studio-kiro uninstall --purge  # also token, shared CLAD cache, generated Power
```

Backups of every changed file are kept next to it as `*.bak-<timestamp>`. To undo a setup by hand, copy the backup over the file.

## What gets written

In the project: `.kiro/settings/mcp.json`, `.kiro/agents/clad*.md` (five files), `.kiro/lens-studio-kiro.json`, a managed block in `.gitignore`, and optionally `.kiro/hooks/lens-studio-liveness.*`. Per user: `~/.lens-studio-kiro/` (CLAD cache, generated Power, token file on macOS/Linux) and the token environment variable. Commit `.kiro/agents/`; the MCP config, backups and manifest are git-ignored.

## Clean-machine test procedure

Not yet performed. To reproduce it on a machine that has never seen this project:

1. Install Node.js LTS, git, Kiro, Lens Studio 5.25+. Sign in to Lens Studio.
2. Create a SPECS project from the Base Template and save it. Open it and start the MCP server.
3. In the project folder, run `npx lens-studio-kiro doctor` and confirm it reports "Integration installed" as failed and everything else sensibly.
4. Run `npx lens-studio-kiro setup --yes`. Expect all environment lines to pass.
5. Restart Kiro, open the project folder, check the MCP view shows `lens-studio` connected.
6. Select `clad`. Ask: "List the root objects of the scene, read-only." Expect the template's roots (for example ThemeManager, Camera Object, Lighting, InteractionKit).
7. Ask it to activate `specs-plan-experience` (confirms skill discovery through the `skill://~/...` path). If it cannot find the skill, import the Power and retry; report which route worked.
8. Ask for a trivial change (for example rename a scene object, then rename it back), then ask it to run Preview and read the logs.
9. Run `npx lens-studio-kiro setup --yes` again. Expect "keep (already correct)" lines and no changes.
10. Run `doctor` and confirm it matches what Kiro shows. Break something on purpose (stop Lens Studio) and confirm `doctor` reports it.
11. `uninstall --yes`; confirm the project no longer references the integration.

Record results in an issue using the template in [troubleshooting.md](troubleshooting.md#reporting-a-problem).
