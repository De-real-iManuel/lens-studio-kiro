Kiro runtime mapping (the ls-clad skills and agents were written for Claude Code, Cursor and Codex, so apply them by intent):
- `<ls-clad>` is the plugin root `{{CLAD_ROOT}}`. Expand a leading `~` to the user's home directory. Read `<ls-clad>/references/*` and `<ls-clad>/agents/*` there with the read tool. The upstream checkout is read-only; never edit it.
- Lens Studio MCP tools come from the `lens-studio` server. Call them by bare name (`ExecuteEditorCode`, `scene-graphql`, `VirtualScene`). There is no `ToolSearch` step.
- "Invoke a skill" means activate that skill through Kiro's skill loading.
- "Spawn a subagent" means start the matching Kiro agent from `.kiro/agents/` when one exists (`clad-specs-builder`, `clad-live-tester`, `clad-editor-api`, `clad-migrator`). Otherwise read the upstream procedure from `<ls-clad>/agents/<name>.md` and run it inline in this session.
- "Ask the user" means ask in chat and wait for the answer. `TaskCreate`, `TaskUpdate` and `TaskList` mean keep a plain checklist in your replies.
- Upstream Claude Code hooks (MCP liveness check, origin tagging) do not run in Kiro. If a Lens Studio tool call fails to connect, stop and tell the user to run `npx lens-studio-kiro doctor`.
- Never call Lens Studio with `curl`, `fetch` or raw HTTP. If an MCP tool is missing or fails, stop and report the error.
- Do not modify the Lens Studio scene or project files unless the user asked for a change.
