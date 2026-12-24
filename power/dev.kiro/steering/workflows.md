# Lens Studio workflows in Kiro

Which Lens Studio MCP tool and which CLAD skill to use for each kind of task.

## What the status words mean

- **Listed**: the tool name appeared in the tool list that the `lens-studio` server returned to a connected Kiro session (Lens Studio 5.26, 2026-12-23). The server decides which tools exist. If one is missing in your Kiro, trust what Kiro lists and tell the maintainers.
- **Called**: the tool was actually executed in a real session. Only `scene-graphql` (read-only query) has been called. Every other tool is listed but has not been exercised by this project.
- Every tool needs Lens Studio running with the project open and its MCP server started. Nothing here works offline.
- The skill names were checked to exist in the pinned CLAD checkout. Which tools a skill really uses is defined by that skill; the table follows the skill text.

## Workflows

| Workflow | MCP tools (all Listed; `scene-graphql` also Called) | CLAD skills |
|---|---|---|
| Plan a Lens (no scene changes) | none | `specs-plan-experience`, `lens-studio-router` |
| Understand the scene | `scene-graphql`, `asset-graphql`, `QueryRuntimeSceneTool`, `GetBoundingBox` | `scene-construction`, `preview-inspection` |
| Create or change scene objects and assets | `VirtualScene`, `scene-graphql`, `asset-graphql`, `ExecuteEditorCode`, `SetLensStudioSelection` | `scene-construction`, `editor-api`, `materials`, `camera-and-rendering` |
| Write or change scripts, compile TypeScript | `RecompileTypeScriptTool` | `lens-api`, `specs-author-scripts` |
| Run Preview and read logs | `RunAndCollectLogsTool`, `PreviewPanelTool` | `lens-log-analysis`, `verify-preview` |
| Capture the runtime view | `CaptureRuntimeViewTool`, `CapturePanelScreenshotTool`, `QueryRuntimeSceneTool`, `MovePreviewCamera` | `verify-preview`, `preview-inspection` |
| Build a Specs experience | `VirtualScene`, `IconSelector`, `GenerateFast3DAssets`, `SubmitSpecsAssetJobs`, `AwaitSpecsAssetJobsBarrier` | `specs-build-experience`, `specs-project-init`, `specs-bootstrap-scene`, `build-mesh`, `icon-selector` |
| Interaction Kit and UI Kit | `ListInstalledPackagesTool`, `InstallLensStudioPackage`, `SearchLensStudioAssetLibrary` | `specs-interaction-recipes`, `specs-build-ui`, `ensure-package-installed` |
| Drive Preview with hand input | `PreviewInteractTool`, `InjectPreviewGesture` | `specs-preview-interaction`, `verify-preview` |
| LEAF tests | `leaf_status`, `list_leaf_scenarios`, `run_leaf_scenario`, `open_leaf_panel`, `set_leaf_execution_target`, `push_leaf_lens` | `specs-leaf-install-packages`, `specs-leaf-write-scenarios`, `specs-leaf-run-in-preview` |
| Validate in Preview | `RunAndCollectLogsTool`, `CaptureRuntimeViewTool`, `QueryRuntimeSceneTool` | `verify-preview` |
| Push to a Specs device (the skill drives the Editor API) | `ExecuteEditorCode` | `specs-push-to-device` |

## Experimental

- The optional liveness hook (`setup --with-hook`) is experimental. Its matcher (`lens-studio`) has not been confirmed against how Kiro names MCP tools in `PreToolUse` events, so it may never fire. `npx lens-studio-kiro doctor` is the reliable check.
- Skill discovery through `skill://~/.lens-studio-kiro/...` agent resources is documented by Kiro but has not been tested in a real Kiro session. The imported Power is the other route.

## Not supported in Kiro

- Claude Code hooks from CLAD (MCP liveness gate that can relaunch Lens Studio, origin tagging of tool calls). Kiro IDE does not run them.
- Claude-only tools that skills mention (`ToolSearch`, `AskUserQuestion`, `TaskCreate`). The generated agents map them to plain behavior.
- `$ARGUMENTS` substitution inside skills (Kiro IDE: CLI only).

## Rules

- Use MCP tools for Lens Studio. Never call the Lens Studio endpoint with `curl` or raw HTTP.
- Read before write. Start with a read-only `scene-graphql` query.
- If the connection fails, run `npx lens-studio-kiro doctor` and follow its output.
