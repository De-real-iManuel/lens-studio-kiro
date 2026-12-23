# Lens Studio for Kiro (CLAD)

Independent community integration. Not an official Snap, Lens Studio or Kiro product.

This power packages the CLAD skills from `lens-studio-devs/ls-extensions` (Apache-2.0, unmodified) and adds Kiro-specific guidance. It does not contain an MCP server. Lens Studio provides its own MCP server, and Kiro connects to it through `.kiro/settings/mcp.json`.

## First, check the connection

Run `npx lens-studio-kiro doctor` in the Lens Studio project folder. If the `lens-studio` MCP server is not connected, nothing else in this power will work. The `lens-studio-kiro-troubleshooting` skill explains each failure.

## Where to start

- Any Lens Studio task: skill `lens-studio-router`.
- Plan a Specs experience: skill `specs-plan-experience`.
- Build a Specs experience: skill `specs-build-experience`, or the `clad-specs-builder` agent.
- Inspect the scene or preview: skills `preview-inspection` and `verify-preview`.
- Test with LEAF: skill `specs-leaf-write-scenarios`, or the `clad-live-tester` agent.

Workflow-to-tool mapping is in `dev.kiro/steering/workflows.md`.

## Limits

- Upstream Claude Code hooks do not run in Kiro.
- Upstream agents are registered in Kiro only for the five listed in the project README; the rest are run inline from the upstream procedure files.
- The Power does not store or configure the bearer token. See the project README for token handling.
