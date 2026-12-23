# Lens Studio for Kiro

Connect [Kiro](https://kiro.dev) to Lens Studio's built-in MCP server and the [CLAD](https://github.com/lens-studio-devs/ls-extensions) skills and agents, with one command.

> **Independent community project.** Not an official Snap, Lens Studio, Spectacles or Kiro product, and not endorsed by Snap Inc., Specs Inc. or AWS. Names such as Lens Studio, Spectacles and SPECS belong to their owners. This project is status **0.1.0, pre-release**: see [Known limitations](#known-limitations).

## What it does

Lens Studio already ships an MCP server. CLAD already ships Lens Studio skills and agents. Kiro already supports MCP servers, custom agents and Powers. This project is the glue between them. It does not contain an MCP server and does not replace or fork CLAD.

`npx lens-studio-kiro setup` run in your Lens Studio project folder:

1. Finds the project and the MCP endpoint (port and token) Lens Studio generated for it.
2. Writes `.kiro/settings/mcp.json` with a `lens-studio` server. The token is referenced as `${LENS_STUDIO_MCP_TOKEN}`; the real value goes into your user environment, never into a project file.
3. Downloads the CLAD plugin at an exact, pinned upstream commit into a per-user cache and verifies it.
4. Generates five Kiro agents in `.kiro/agents/` that load the CLAD skills from that cache.
5. Builds a Kiro Power (skills plus workflow guidance) you can import in Kiro's Powers panel.
6. Adds a managed block to the project's `.gitignore` so machine-specific files are not committed.

Nothing in your Lens Studio scene or assets is touched. Existing files are backed up (`*.bak-<timestamp>`) before they change, and `--dry-run` shows the plan first.

## Requirements

- Node.js 18.17 or later
- git (to download CLAD)
- Kiro IDE
- Lens Studio 5.25 or later (Windows or macOS; Lens Studio has no Linux build) with your project open and its MCP server started

## Install and use

```bash
cd path/to/your/lens-studio-project
npx lens-studio-kiro setup
```

Then restart Kiro, open that project folder as the workspace, check that `lens-studio` shows as connected in Kiro's MCP server view, select the `clad` agent, and ask it to inspect your scene.

| Command | What it does |
|---|---|
| `setup` | Install or repair the integration. Idempotent. Re-run it after Lens Studio restarts on a new port or token. |
| `doctor` | Check the installation and the live connection. `--json` for scripts. Exit code 1 on any failure. |
| `update` | Re-apply the installation for the CLAD version this release pins. `update --check` compares versions with upstream without changing anything. |
| `uninstall` | Remove exactly what `setup` recorded. `--force` also removes files you edited, `--purge` also removes the token, shared cache and Power. |

Useful options: `--project <dir>`, `--url <endpoint>` (manual endpoint), `--token-stdin` (never pass tokens as arguments), `--dry-run`, `--yes`, `--with-hook`, `--no-power`, `--no-token`, `--upstream-dir <dir>` (offline). Run `npx lens-studio-kiro --help`.

Details: [docs/installation.md](docs/installation.md), [docs/troubleshooting.md](docs/troubleshooting.md).

## How CLAD fits in

CLAD is published by Specs Inc. under Apache-2.0 at `lens-studio-devs/ls-extensions`. This package contains none of its files. `setup` fetches the commit named in [`upstream.json`](upstream.json) straight from GitHub, checks the licence, plugin name and version and skill count, and never modifies the checkout. Updates are deliberate: a new release of this project re-pins CLAD after a compatibility review ([docs/maintenance.md](docs/maintenance.md)).

CLAD was written for Claude Code, Cursor and Codex. What works in Kiro, what needed adapting, and what is unsupported (upstream hooks, most subagents) is in [docs/compatibility.md](docs/compatibility.md).

## Security

The bearer token grants control of your open Lens Studio project. It is stored only in a user-level environment variable (Windows) or a `0600` file plus launchd/`environment.d` (macOS/Linux), is sent only in the `Authorization` header of the MCP connection, and is never printed or logged. See [SECURITY.md](SECURITY.md).

## Known limitations

- Verified on Windows with Kiro IDE and Lens Studio 5.26. macOS and Linux code paths are covered by unit tests with mocked system calls only.
- Setting the token as a persistent environment variable differs per OS and Kiro must be restarted to see it. On macOS the launchd value does not survive a reboot.
- Importing the generated Power is a manual step in Kiro's Powers panel. The CLI cannot do it.
- Agents reference CLAD skills through `skill://~/.lens-studio-kiro/...` resource paths. Skill discovery through this path form has not yet been confirmed on a clean machine (see [docs/compatibility.md](docs/compatibility.md)).
- The optional liveness hook is experimental.
- Upstream Claude Code hooks do not run in Kiro.

## Development

```bash
npm install
npm test          # builds and runs the unit and integration tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). CLAD content fetched at install time remains under its own Apache-2.0 licence, see [docs/licensing.md](docs/licensing.md).
