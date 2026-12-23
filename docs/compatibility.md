# Compatibility: what works in Kiro

Pinned CLAD: `ls-clad` 1.2.1, commit `9bb47986dc`. Lens Studio observed: 5.26. Kiro surface: IDE (CLI not tested).

Status words: **Verified** (observed on a real machine on 2026-12-23), **Unverified** (expected from documentation, not observed), **Unsupported**, **Adapted** (works through a Kiro-specific substitute).

## Core connection

| Capability | Status | Detail |
|---|---|---|
| Kiro connects to Lens Studio's MCP server (HTTP, bearer header from `${ENV}`) | Verified | Windows. Read-only `scene-graphql` query returned 119 objects. |
| Lens Studio tools visible and callable in Kiro | Verified | About 40 tools listed, including `scene-graphql`, `asset-graphql`, `VirtualScene`, `ExecuteEditorCode`, `RecompileTypeScriptTool`, `RunAndCollectLogsTool`, `CaptureRuntimeViewTool`, `QueryRuntimeSceneTool`, `PreviewPanelTool`, and the `leaf_*` tools. The server decides the list; this project does not add tools. |
| Dynamic port handling | Verified (config rewrite), Unverified (live restart cycle) | `setup` re-reads `.mcp.json`; `doctor` reports a port mismatch. |
| macOS and Linux | Unverified | Token storage and detection paths are unit-tested with mocked system calls. Lens Studio has no Linux build. |
| Kiro CLI | Unverified | Same MCP and agent files are expected to work; not tested. |

## CLAD skills (77)

| Route | Status |
|---|---|
| Kiro Power (Agent Plugins format, root `plugin.json`, imported through the Powers panel) | Verified for the prototype Power: all 77 skills loaded, and upstream skill text was returned when loading `specs-plan-experience`. The Power built by this project uses the same structure but has not itself been re-imported yet. |
| Agent `resources: skill://~/.lens-studio-kiro/upstream/<commit>/plugins/ls-clad/skills/*/SKILL.md` | Unverified |
| Upstream-only frontmatter fields (`user-invocable`, `argument-hint`, `paths`, `arguments`, `context`) | Tolerated (Power route) |
| `$ARGUMENTS` substitution in skills | Unsupported in the IDE per Kiro docs (CLI-only) |
| Skills that call Claude-only tools (`ToolSearch`, `AskUserQuestion`, `TaskCreate`) | Adapted: the agent prompts map them to plain behaviour (ask in chat, keep a checklist). |

## CLAD agents (31 upstream files)

Skills spawn agents by name (`ls-clad:<name>`). Kiro has custom agents and a `subagent` tool, but the registered set is deliberately small.

| Upstream agent | Treatment |
|---|---|
| `specs-experience-builder` | Registered as `clad-specs-builder`. Reads the upstream procedure at run time. |
| `live-lens-tester` | Registered as `clad-live-tester`. |
| `editor-api-specialist` | Registered as `clad-editor-api` (context shield for multi-step Editor API work). |
| `specs-project-migrator` | Registered as `clad-migrator` (Spectacles 2024 to SPECS 27). |
| (none) | `clad` is a Kiro-specific front agent that starts from the `lens-studio-router` skill. |
| 19 `step-*` agents | Not registered. They are internal stages of the `specs-build-experience` pipeline. Upstream instructs runtimes without subagents to run the procedure inline, and the Kiro agents say so. |
| `inner-lens-evaluator`, `inner-evaluation-judge` | Not registered. Internal to the `lens-evaluation` skill. |
| `perf-attribution-runner`, `perf-fix-applicator` | Not registered. Internal to the performance skills. |
| `script-author`, `specs-prototype-promoter`, `specs-sync-kit-validator` | Not registered. Available by reading the upstream file. Candidates to register if users ask. |
| `snapchat-experience-builder` | Not registered. Targets mobile Snapchat Lenses rather than SPECS. |

Status of spawning one Kiro agent from another through `subagent`: Unverified. When it does not work, the agents fall back to running the procedure inline.

## Hooks

| Upstream hook | Kiro IDE | Substitute |
|---|---|---|
| MCP liveness gate (`PreToolUse`, blocks Lens Studio calls when the server is down, can trigger relaunch via `ls-studio-recover`) | Not run. The upstream hooks are Claude Code format. | Optional `--with-hook` installs a Kiro `PreToolUse` hook that does a TCP check and blocks with a clear message (exit 2). It does not relaunch Lens Studio. **Experimental:** the tool-name matcher (`lens-studio`) has not been confirmed against how Kiro names MCP tools. `doctor` is the dependable alternative. |
| Origin tagging (adds `__lensStudioCladOrigin` to tool input) | Unsupported. Kiro hooks cannot rewrite tool input, and impersonating CLAD's origin tag would be inappropriate. | None. Effect on Lens Studio, if any, is unknown. |
| Package `hooks.json` (Agent Plugins 1.1) | Kiro CLI 3.9+ only, not the IDE. | Not used. |

## Kiro features used

| Feature | Use |
|---|---|
| Workspace MCP config `.kiro/settings/mcp.json` | `lens-studio` server (Verified). |
| Custom agents `.kiro/agents/*.md` | Five agents (discovery Verified for the prototype). |
| Power / Agent Plugins | Generated per user from this package's `power/` files plus the upstream skills. Import is manual. |
| Hooks `.kiro/hooks/*.json` | Optional liveness hook (Experimental). |
| Steering | Not used. Workflow guidance ships inside the Power as `dev.kiro/steering/workflows.md`. |

## Clean-machine test status

Not performed. Everything above marked Verified was observed on the development machine that also built the prototype. The reproducible procedure for a clean-machine test is in [installation.md](installation.md#clean-machine-test-procedure).
