# Compatibility: what works in Kiro

Pinned CLAD: `ls-clad` 1.2.1, commit `9bb47986dc`. Lens Studio observed: 5.26. Kiro surface: IDE (CLI not tested).

Status words: **Verified** (observed on a real machine on 2026-12-23), **Unverified** (expected from documentation, not observed), **Unsupported**, **Adapted** (works through a Kiro-specific substitute).

## Core connection

| Capability | Status | Detail |
|---|---|---|
| Kiro connects to Lens Studio's MCP server (HTTP, bearer header from `${ENV}`) | Verified | Windows. Read-only `scene-graphql` query returned 119 objects. |`n| `lens-studio-kiro doctor` handshake against a live Lens Studio | Verified (2026-12-26) | Published 0.1.2, Lens Studio 5.26, Windows. One `initialize` plus `notifications/initialized`; the server answered as "Lens Studio MCP Server 1.0.0". Details in [live-verification.md](live-verification.md). |
| Lens Studio tools visible and callable in Kiro | Verified | About 40 tools listed, including `scene-graphql`, `asset-graphql`, `VirtualScene`, `ExecuteEditorCode`, `RecompileTypeScriptTool`, `RunAndCollectLogsTool`, `CaptureRuntimeViewTool`, `QueryRuntimeSceneTool`, `PreviewPanelTool`, and the `leaf_*` tools. The server decides the list; this project does not add tools. |
| Dynamic port handling | Verified (config rewrite), Unverified (live restart cycle) | `setup` re-reads `.mcp.json`; `doctor` reports a port mismatch. In the 2026-12-26 live run Lens Studio reopened on the same port and token, so a changed port or token has not been seen live. |
| macOS and Linux token storage | Partly verified | See the matrix below. Real systemd loading of `environment.d` and real GUI-launch behavior on macOS have not been tested. Lens Studio has no Linux build. |
| Kiro CLI | Unverified | Same MCP and agent files are expected to work; not tested. |

## Token persistence verification matrix

| Check | Windows | Linux | macOS |
|---|---|---|---|
| Command construction, stdin transfer, error handling, redaction (mocked system calls) | Automated, CI | Automated, CI | Automated, CI |
| Real PowerShell round trip with quotes, `$`, backticks, `%` (throwaway variable name) | Automated on the Windows runner; also run on the maintainer's machine | n/a | n/a |
| Real `sh` sources the snippet and gets the exact token for 28 hostile tokens | Run with Git's sh on the maintainer's machine; not on the Windows runner | Automated on the Linux runner | Automated on the macOS runner |
| Real file modes 0600 and 0700 | n/a (Windows ignores modes) | Automated on the Linux runner | Automated on the macOS runner |
| `environment.d` encoding | n/a | Checked against an independent decoder written from environment.d(5); **not** loaded by a real systemd | n/a |
| Real `launchctl setenv`, read back, unset | n/a | n/a | Automated on the macOS runner only if that job runs (`LSK_REAL_PLATFORM_TESTS=1`) |
| Reboot persistence | Windows env persists | not tested | launchd does **not** persist across reboot (documented) |

**macOS status: community verification wanted.** The maintainers have no Mac. GitHub-hosted macOS jobs often waited for a runner until GitHub cancelled them, so macOS is not part of the automatic CI. Evidence so far: in one run (51638584401, 2026-12-24) the macOS jobs for Node 18 and 22 ran to completion with 169 of 169 tests passing, including the real `launchctl` test, real `sh` and real file-mode checks, on a GitHub-hosted runner. No one has used the tool by hand on a Mac, and Kiro GUI-launch behavior is untested. To help: run `LSK_REAL_PLATFORM_TESTS=1 npm test` on a Mac, or start the "macOS (manual)" workflow from the Actions tab, then try `npx lens-studio-kiro setup --dry-run` and `doctor --offline` on a real project and open an issue with the result. After a contributor confirms, add `macos-latest` back to the matrix in `.github/workflows/ci.yml`.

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
