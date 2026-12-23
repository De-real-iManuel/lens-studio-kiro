# Security policy

## What is sensitive

Lens Studio's MCP bearer token controls the open Lens Studio project (it can run Editor API code). Treat it like a password.

How this tool handles it:
- Read from the project's `.mcp.json` (written by Lens Studio, git-ignored by Lens Studio) or standard input. Never accepted as a command-line argument.
- Stored in a user-level environment variable (Windows: current user scope; macOS: launchd plus a `0600` file; Linux: `~/.config/environment.d/` and a `0600` file). Kiro's MCP config only contains `${LENS_STUDIO_MCP_TOKEN}`.
- Sent only as an `Authorization` header to the endpoint in your config. Not printed, logged, written to project files, or included in `doctor --json` output.
- Windows: passed to PowerShell through standard input. macOS: `launchctl setenv` receives it as an argument, so it is visible in the process list for a moment to other processes of the same user.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting for `De-real-iManuel/lens-studio-kiro` (Security tab, "Report a vulnerability"). Include what you found, how to reproduce it, and the affected version. Expect an acknowledgement within a few days. There is no bug bounty.

## Scope

In scope: token handling, file writes outside the intended locations, command injection through project paths or URLs, unsafe handling of the upstream download.
Out of scope: vulnerabilities in Lens Studio, CLAD, or Kiro themselves. Report those to their owners.

## Supply chain

The package has no runtime dependencies. CLAD is downloaded by exact commit hash from GitHub with `git`, then verified for licence, plugin name, version and skill count before use. Moving the pin is a reviewed change ([docs/maintenance.md](docs/maintenance.md)).
