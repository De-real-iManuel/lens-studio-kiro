# Lens Studio workflows in Kiro

Tool names are from the `lens-studio` MCP server as listed by Kiro with Lens Studio 5.26 (checked 2026-12-23). The server controls which tools exist. If a tool below is missing in your Kiro, report what the server actually lists instead of guessing.

| Workflow | MCP tools | CLAD skills |
|---|---|---|
| Plan a Lens (no scene changes) | none | `specs-plan-experience`, `lens-studio-router` |
| Understand the scene | `scene-graphql`, `asset-graphql`, `QueryRuntimeSceneTool`, `GetBoundingBox` | `scene-construction`, `preview-inspection` |
| Create or change scene objects and assets | `VirtualScene`, `scene-graphql`, `asset-graphql`, `ExecuteEditorCode`, `SetLensStudioSelection` | `scene-construction`, `editor-api`, `materials`, `camera-and-rendering` |
| Write or change scripts | `RecompileTypeScriptTool` | `lens-api`, `specs-author-scripts` |
| Compile TypeScript | `RecompileTypeScriptTool` | `lens-api`, `lens-log-analysis` |
| Run Preview and read logs | `RunAndCollectLogsTool`, `PreviewPanelTool` | `lens-log-analysis`, `verify-preview` |
| Capture the runtime view | `CaptureRuntimeViewTool`, `CapturePanelScreenshotTool`, `MovePreviewCamera` | `verify-preview`, `preview-inspection` |
| Build a Specs experience | `VirtualScene`, `IconSelector`, `GenerateFast3DAssets`, `SubmitSpecsAssetJobs`, `AwaitSpecsAssetJobsBarrier` | `specs-build-experience`, `specs-project-init`, `specs-bootstrap-scene`, `build-mesh`, `icon-selector` |
| Interaction Kit and UI Kit | `ListInstalledPackagesTool`, `InstallLensStudioPackage`, `SearchLensStudioAssetLibrary` | `specs-interaction-recipes`, `specs-build-ui`, `ensure-package-installed` |
| Drive Preview with hand input | `PreviewInteractTool`, `InjectPreviewGesture` | `specs-preview-interaction` |
| LEAF tests | `leaf_status`, `list_leaf_scenarios`, `run_leaf_scenario`, `open_leaf_panel`, `set_leaf_execution_target`, `push_leaf_lens` | `specs-leaf-install-packages`, `specs-leaf-write-scenarios`, `specs-leaf-run-in-preview` |
| Validate in Preview | `RunAndCollectLogsTool`, `CaptureRuntimeViewTool`, `QueryRuntimeSceneTool` | `verify-preview` |
| Push to a Specs device | `push_leaf_lens` | `specs-push-to-device` |

Rules:
- Use MCP tools for Lens Studio. Never call the Lens Studio endpoint with `curl` or raw HTTP.
- Read before write. Start with a read-only `scene-graphql` query.
- If the connection fails, run `npx lens-studio-kiro doctor` and follow its output.
