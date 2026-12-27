# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/), and the project uses [Semantic Versioning](https://semver.org/). Versions below 1.0 may change behavior between minor releases.

## [0.1.2] - 2026-12-26

Published to npm. 0.1.1 was tagged but never published, so 0.1.2 is the first release with the fix below.

### Fixed
- Ordinary text such as "store the bearer token for Kiro" was printed as "store the bearer [REDACTED] for Kiro". The shape-based redaction fallback now only matches `Bearer` followed by a credential-looking value. Known secrets are still always redacted.

### Verified
- `doctor` against a live Lens Studio 5.26 on Windows: the MCP handshake succeeds and every check passes (see docs/live-verification.md).

## [0.1.0] - 2026-12-26

First release.

### Added
- `setup`, `doctor`, `update` (with `--check`) and `uninstall` (with `--force` and `--purge`) commands.
- Discovery of the Lens Studio MCP endpoint and token from the project's `.mcp.json`; manual `--url` and `--token-stdin`.
- Kiro workspace MCP configuration that references the token as `${LENS_STUDIO_MCP_TOKEN}`, preserving other servers and your own settings on the `lens-studio` entry.
- CLAD (`ls-clad` 1.2.1, commit `9bb47986dc`) fetched at an exact pinned commit and verified (licence, plugin name and version, skill count, clean tree).
- Five Kiro agents: `clad`, `clad-specs-builder`, `clad-live-tester`, `clad-editor-api`, `clad-migrator`.
- Generated Kiro Power (Agent Plugins format) with byte-identical upstream skills, references and agent procedures, plus workflow guidance and a troubleshooting skill.
- Optional experimental liveness hook (`--with-hook`).
- Install manifest, backups before overwrite, atomic file writes, an `installing` state that `doctor` and a re-run recognise after an interrupted setup.
- `--offline` for `setup` and `doctor`; `--dry-run` and `--yes`.

### Security
- Token validation shared by every platform; tokens are never interpolated into shell, PowerShell or systemd source, never passed as command-line arguments (except the opt-in macOS `--launchd`, see below), and never printed. All CLI output passes through redaction.
- Windows: the token reaches PowerShell on standard input; PowerShell source is constant.
- Linux: `environment.d` value encoding follows environment.d(5) (not shell quoting); a `0600` token file and shell snippet that reads the file.
- macOS: `launchctl setenv` takes the value as an argument and is therefore opt-in (`--launchd`); the default is the `0600` file and snippet.
- Only credentials that this tool recorded, and that are unchanged, are removed on uninstall. `--purge` deletes inside the state directory only if this tool created it.
- MCP handshake follows the lifecycle: one `initialize`, then `notifications/initialized`, session termination if a session was opened; at most one sequential retry and only after an explicit unsupported-version error; bounded time and size.

### Known limitations
- Verified by hand on Windows only (see docs/live-verification.md). macOS and Linux token storage is covered by mocked tests plus real `sh`, file-permission and `launchctl` tests on GitHub-hosted runners (all Linux jobs passed, and macOS Node 18 and 22 passed once; macOS is excluded from automatic CI because GitHub's macOS runners were often unavailable, and needs a contributor with a Mac). Real `environment.d` loading by systemd has not been tested.
- The generated Power and the `skill://~/...` agent resources have not been imported or loaded in a real Kiro session by this project.
- Upstream Claude Code hooks do not run in Kiro; the optional hook is experimental and its matcher is unconfirmed.
- Two `.lspkg` files in upstream CLAD have unknown provenance. See `docs/licensing.md`.
- Only `scene-graphql` has been called against a real Lens Studio; other tools are listed but unexercised.
- No clean-machine test has been run.
