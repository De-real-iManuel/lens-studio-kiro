# Maintenance: moving the CLAD pin

The pin in `upstream.json` is changed only by a reviewed commit, never automatically.

1. `npx lens-studio-kiro update --check` shows upstream HEAD against the pin.
2. Clone upstream and diff the pinned commit against the candidate: `git diff <pin> <candidate> --stat`. Read the changes to `plugins/ls-clad/skills/lens-studio-router`, `lens-studio-field-notes`, `specs-build-experience`, the agent files the Kiro agents read (`specs-experience-builder`, `live-lens-tester`, `editor-api-specialist`, `specs-project-migrator`), `hooks/`, and the root `LICENSE`.
3. Re-read the licence ([licensing.md](licensing.md)). Stop if the licence changed or new third-party material appeared.
4. Update `upstream.json`: `commit`, `pluginVersion` (from `.claude-plugin/plugin.json`), `expectedSkillCount`, `pinnedOn`.
5. Run `npm test`, then run `setup --dry-run` and `setup --yes` against a throwaway project to confirm verification passes.
6. Compare the Lens Studio MCP tool names in [`power/dev.kiro/steering/workflows.md`](../power/dev.kiro/steering/workflows.md) with what a current Lens Studio lists, and fix the table.
7. Update [compatibility.md](compatibility.md) (what is verified, hooks, agent table) and bump the package version.
8. Release notes mention the new CLAD version and any behaviour change.

Users get the new pin with `npx lens-studio-kiro@latest update`.

Compatibility checks that run automatically on every `setup`, `update` and `doctor`: Apache licence text present, plugin name and version equal to the pin, one `SKILL.md` per skill folder with a matching `name`, the expected skill count, checkout at the pinned commit, clean working tree.
