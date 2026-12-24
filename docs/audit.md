# Audit: prototype, upstream and licences

Date: 2026-12-23. Scope: the prototype built inside the private Kiosk Vision workspace, the upstream CLAD repository at the pinned commit, and what this repository changes.

Legend: **Verified** = observed on a real machine in this audit. **Unverified** = documented or inferred, not tested here. **Proposed** = designed, not yet proven.

## 1. The prototype (inspected on disk)

| Item | Found | Notes |
|---|---|---|
| `.kiro/settings/mcp.json` | yes | One `lens-studio` server, `url` plus `Authorization: Bearer ${LENS_STUDIO_MCP_TOKEN}`. Token not in the file. Port was hard-coded to the developer's current Lens Studio port. |
| `.kiro/agents/clad.md`, `clad-specs-builder.md` | yes (workspace root and project folder copies) | Hand-written. Paths to the CLAD clone were workspace-relative (`tools/...`, later `../tools/...`). |
| `tools/kiro-clad-adapter/setup.ps1` | yes | Windows-only, hard-coded default project name, wrote the token into the Windows user environment using .NET `SetEnvironmentVariable`. |
| `tools/kiro-clad-adapter/UPSTREAM_PIN` | yes | Commit `9bb47986dca4a48e541104ba58ab79f13447ffb6`. Carried over as `upstream.json`. |
| `tools/kiro-clad-adapter/templates/` | yes | `plugin.json`, `INSTRUCTIONS.md`, `NOTICE.md`, `mcp.json.example`. Carried over, rewritten. |
| `tools/kiro-clad-adapter/build/ls-clad-kiro/` | yes | Generated, not migrated. Reproduced by `setup`. |
| `tools/ls-extensions/` | yes | Upstream clone, clean working tree, same commit as the pin. Not migrated. |
| `docs/kiro-clad-integration.md` | yes | Superseded by `docs/`. |

Everything was found. Nothing was missing.

## 2. Prototype behaviour that relied on undocumented or unconfirmed behaviour

| Behaviour | Status | Evidence / action |
|---|---|---|
| Kiro accepts the upstream skills as a Power when given a root `plugin.json` | **Verified** | A plugin named `ls-clad-kiro` with the same 77 skills (matching the prototype manifest text) was present in a later Kiro session's resource catalogue, and loading `specs-plan-experience` returned the upstream skill text. |
| Upstream skill frontmatter fields not in Kiro's docs (`user-invocable`, `argument-hint`, `paths`, `arguments`, `context`) are tolerated | **Verified** (for the Power path) | Same observation: all 77 skills loaded. |
| Workspace agents in `.kiro/agents/*.md` are discovered | **Verified** | `clad` and `clad-specs-builder` appeared in the session's agent list with the descriptions from the files. |
| `skill://../tools/...` (path leaving the workspace) in agent `resources` | **Unverified** | Documented as supporting relative paths and `~`; leaving the workspace not confirmed. Replaced by `skill://~/.lens-studio-kiro/...`, also **unverified** on a clean machine. The Power path is the verified route to CLAD skills. |
| Remote HTTP MCP with `headers` and `${VAR}` expansion | **Verified** | Kiro connected to Lens Studio with `Authorization: Bearer ${LENS_STUDIO_MCP_TOKEN}`; a read-only `scene-graphql` query returned the scene (119 objects, roots ThemeManager, Camera Object, Lighting, InteractionKit). |
| Environment variable is read only at Kiro start | **Verified** by observed need to restart | Documented in the installer output. |

## 3. Upstream (CLAD) facts, read from the repository at the pin

- Layout: one plugin, `plugins/ls-clad`, version 1.2.1. 77 skills, 31 agent files, hooks, references. Manifests exist only for Claude Code, Codex and Cursor. There is no `plugin.json` at the plugin root, so Kiro cannot import it directly (**Verified** by reading the tree, **Unverified** by attempting the import).
- 473 files in the repository, 434 text/script files scanned. 356 carry `SPDX-License-Identifier: Apache-2.0`. Files without a header include the hook scripts and parts of `lens-evaluation`; they fall under the root licence, which states "Except as otherwise noted" and notes no exception.
- Binary-like content: two Lens Studio package files, `skills/mesh-builder-scripting/resources/SimpleVertexBaseColor.lspkg` (about 4 KB) and `skills/specs-ndk/resources/LensStudio/FlippedImage.lspkg` (about 208 KB). Their provenance is not stated in the repository.
- No `NOTICE` file and no third-party licence files in the repository.

## 4. How CLAD is used and what upstream changes could break

- Which skills load: all 77 (Power path, **Verified**; agent `skill://` glob path, **Unverified**).
- Agents adapted directly: five (`clad`, `clad-specs-builder`, `clad-live-tester`, `clad-editor-api`, `clad-migrator`). Of these, `clad-specs-builder`, `clad-live-tester`, `clad-editor-api` and `clad-migrator` read the upstream agent procedure at run time instead of copying it. See [compatibility.md](compatibility.md).
- Version pin: `upstream.json` holds repository, exact commit, plugin version, licence and expected skill count. `setup`, `update` and `doctor` verify them.
- Breakage risks if the pin moves: renamed or removed skills (`expectedSkillCount`, skill name checks), changed agent file names (the agents read `agents/<file>.md`), a new licence (checked for the Apache text), tool-name changes in the Lens Studio MCP server (not checked automatically), new Claude-only mechanisms in skills.

## 5. What is not verified in this audit

- Importing the **new** Power produced by this repository (the prototype's Power was verified, not this build).
- `skill://~` expansion; macOS and Linux behaviour; Kiro CLI behaviour; the liveness hook matcher.
- A clean-machine run. See [installation.md](installation.md) for the reproducible procedure.

## 6. Findings fixed while migrating

- The prototype's `.gitignore` rule for the MCP config only matched at the repository root, so a nested workspace would have committed it. The managed `.gitignore` block now ignores the file inside each project.
- The prototype setup was Windows-only and hard-coded. It is now a cross-platform CLI.
- The first MCP probe implementation waited for an event stream to close and timed out against servers that keep it open. Reading now stops at the first complete message (unit-tested against a server that never closes the stream; **not yet confirmed against the live Lens Studio server**).

## 7. Hardening pass (2026-12-23, branch `hardening/security-and-prerelease`)

Findings from the code review that were confirmed and fixed (details in CHANGELOG.md and SECURITY.md):

- **Token written to a shell file with single quotes.** A token containing `'` would have broken out of the quoting. Replaced by a `0600` token file read by a constant snippet, and an `environment.d` encoder that follows environment.d(5). Tested against 28 hostile tokens, including with a real `sh`.
- **Windows token in PowerShell source.** It was already on stdin; the PowerShell source is now provably constant (tested), and the value must read back identically before success is reported.
- **macOS `launchctl setenv`** passes the token as an argument. Now opt-in (`--launchd`) with the exposure documented and shown before applying.
- **MCP probe could send up to three `initialize` requests**, retrying on any error mentioning `version` and after ambiguous failures. Now one request, plus at most one sequential retry after an explicit -32602 unsupported-version error. The `initialized` notification and session end were missing; added.
- **`doctor` presented as local.** It contacts Lens Studio. Help, output and docs now say so; `--offline` added.
- **Merge dropped user settings** on an existing `lens-studio` entry (for example `autoApprove`). Now preserved.
- **Interrupted setup** left no record. The manifest is written first with status `installing`; `doctor` reports it; re-running repairs it.
- **Power rewritten on every run and not atomic.** Now built in a staging directory, swapped in with renames, and skipped when up to date.
- **`uninstall` deleted its manifest even when it kept edited files**, so `--force` could never finish the job. Now it keeps a manifest of the leftovers (found by a new regression test). It also crashed when `.kiro/agents` was a file (found by a new regression test).
- **`--purge` could delete inside any directory named by `LENS_STUDIO_KIRO_HOME`.** It now deletes only inside a state directory this tool marked as its own.
- **`.gitignore` was modified without a backup.** Now backed up when it changes.

Still unverified: Kiro import of the generated Power, `skill://~` expansion, real systemd and macOS GUI behavior, hook matcher, any real Lens Studio call other than the read-only `scene-graphql` query made earlier.
