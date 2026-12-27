# Live verification log

Real runs against a real Lens Studio, with what was and was not checked. Newest first. Nothing here is a mocked test; mocked and CI results are in [compatibility.md](compatibility.md).

## 2026-12-26: `doctor` against a live Lens Studio (Windows)

Setup: published package `lens-studio-kiro@0.1.2` run with `npx`, Windows 11, Node 25.6, Lens Studio 5.26.0 with a SPECS Base Template project open and its MCP server started. The integration had been installed earlier with 0.1.0. Command: `npx lens-studio-kiro@0.1.2 doctor`.

Output (check marks shown as `[ok]`, user paths shortened to `~`):

```text
Lens Studio for Kiro 0.1.2: doctor

This check contacts the Lens Studio MCP endpoint with one initialize handshake (no scene data is read or changed). Use --offline to skip it.

[ok] Node.js >= 18.17 (v25.6.1)
[ok] git available (needed to download CLAD)
[ok] Kiro detected (`kiro` command on PATH)
[ok] Lens Studio project found
[ok] Lens Studio detected (version 5.26.0.26121504)
[ok] Lens Studio has generated an MCP endpoint for this project (http://localhost:50040/mcp)
[ok] Integration installed (lens-studio-kiro 0.1.0, CLAD 1.2.1 (9bb47986dc))
[ok] Kiro MCP config has a lens-studio server (http://localhost:50040/mcp)
[ok] No token stored in the MCP config
[ok] Kiro config points at the endpoint Lens Studio currently uses
[ok] Stored token matches the one Lens Studio currently issues
[ok] Lens Studio MCP server answers an initialize handshake (Lens Studio MCP Server 1.0.0)
[ok] CLAD upstream cached, pinned and complete (77 skills, plugin 1.2.1)
[ok] Agents and hooks present (5 files)
[ok] Kiro Power built (optional) (~/.lens-studio-kiro/power/lens-studio-clad)

No failures.
```

What this shows:
- The handshake (one `initialize`, then `notifications/initialized`) works against the real Lens Studio MCP server, which identified itself as "Lens Studio MCP Server 1.0.0". This is the first live confirmation of the rewritten probe; it had only been tested against mock servers before.
- The stored token and the port match what Lens Studio currently issues. Lens Studio had been closed and reopened since the earlier setup, and the endpoint and token were unchanged for that project, so **the restart-changes-the-port-and-token case has not been observed live**. The mismatch checks are unit-tested only.
- No scene data was read by `doctor`.

Not covered by this run: a Kiro session using the `clad` agent, skill discovery through `skill://~/.lens-studio-kiro/...`, importing the Power, any build or Preview workflow, and macOS or Linux.

## 2026-12-26: first run of the published package, Lens Studio closed (Windows)

`setup --dry-run`, `setup --yes` and `doctor --offline` from `lens-studio-kiro@0.1.0` in a real project. With Lens Studio closed, setup reported "MCP server did not answer (ECONNREFUSED)" as a warning and finished with "the live connection is not verified yet". CLAD 1.2.1 was downloaded at the pinned commit and verified, five agents were written (two hand-written agents with the same names were backed up first), no token appeared in any project file, and `doctor --offline` reported no failures.

One bug was found in this run: the dry-run text "store the bearer token" printed as "store the bearer [REDACTED]". Fixed in 0.1.1 (never published) and released in 0.1.2.

## 2026-12-24: read-only scene query through Kiro (earlier session)

A `scene-graphql` query (`sceneObjectCount`, first root objects) was called through Kiro's MCP connection and returned 119 objects with roots ThemeManager, Camera Object, Lighting and InteractionKit. It was made with the prototype configuration, before this project existed as a package.
