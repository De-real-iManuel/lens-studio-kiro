# Troubleshooting

Start with `npx lens-studio-kiro doctor` in the project folder. It names the failing check and the fix. It never prints the token.

| Symptom | Cause | Fix |
|---|---|---|
| `No Lens Studio project (.esproj) found` | Wrong folder | Run from the project folder or pass `--project <folder>`. |
| `Lens Studio MCP endpoint not found` | The MCP server has not been started, so there is no `.mcp.json` | Start it in Lens Studio, or pass `--url` and `--token-stdin`. |
| Doctor: "Nothing answered at ..." | Lens Studio closed, project closed, MCP server stopped, or different port | Open the project, start the MCP server, re-run `setup`. |
| Doctor: "credentials rejected (HTTP 401/403)" | Stale token | Re-run `setup`, restart Kiro. |
| Doctor: "Stored token matches ..." fails | Lens Studio issued a new token since setup | Re-run `setup`, restart Kiro. |
| Doctor: "Kiro config points at the endpoint Lens Studio currently uses" fails | Lens Studio restarted on another port | Re-run `setup`. |
| Kiro shows `lens-studio` as failed with 401 right after setup | Kiro started before the variable existed | Fully quit and restart Kiro (all windows). |
| `lens-studio` missing in Kiro | Kiro opened a different folder | Open the folder that contains `.kiro/settings/mcp.json`. |
| CLAD skills not found by the `clad` agent | The `skill://~` path was not expanded, or the cache is missing | Run `doctor`; import the Power as a fallback; report which route worked. |
| `git is required` / download fails | No git or no network | Install git, or use `--upstream-dir <checkout of the pinned commit>`. |
| `CLAD upstream failed verification` | Cache tampered with or incomplete | Delete `~/.lens-studio-kiro/upstream` and run `setup` again. |
| Setup exits with code 2 without changes | No terminal to confirm in | Add `--yes`. |
| Garbled check marks in the console | Legacy Windows console code page | Plain `[ok]`/`[x]` markers are used outside Windows Terminal and VS Code terminals. Use one of those, or set `LSK_UNICODE=1` to force check marks. |
| macOS or Linux: 401, or Kiro cannot see the token | The variable is not in the environment Kiro was started from | Start Kiro from a terminal after `. ~/.lens-studio-kiro/token.env` (`kiro .`). Linux: log out and in once for `environment.d`. macOS GUI launch: `setup --launchd` (clears on reboot). |
| `doctor` reports `timeout` | Lens Studio busy, a dialog is open, or the endpoint is not Lens Studio | Check the Lens Studio window; try again. No request is retried automatically. |
| `doctor` says it contacted Lens Studio and you did not want that | By design: one initialize handshake | Use `doctor --offline`. |

Never paste the token into an issue. Redact it from logs and screenshots.

## Reporting a problem

Include: output of `doctor --json` (safe to share), `npx lens-studio-kiro --version`, OS, Kiro version, Lens Studio version, and what you expected. Do not include `.mcp.json`.
