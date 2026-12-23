---
name: lens-studio-kiro-troubleshooting
description: Diagnose why Kiro cannot reach Lens Studio's MCP server or CLAD skills. Use when lens-studio tools are missing, a Lens Studio tool call fails to connect, the token seems rejected, or CLAD skills do not appear in Kiro.
license: Apache-2.0
---

# Lens Studio for Kiro: troubleshooting

Run `npx lens-studio-kiro doctor` in the Lens Studio project folder first and read its output. It never prints the token.

| Symptom | Likely cause | Fix |
|---|---|---|
| `lens-studio` server missing in Kiro's MCP view | No `.kiro/settings/mcp.json` in the workspace, or Kiro opened a different folder | Run `npx lens-studio-kiro setup` in the project folder and open that folder in Kiro |
| Server listed but failed or disconnected | Lens Studio is not running, the project is closed, or the MCP server is not started | Open the project in Lens Studio, start its MCP server, reconnect in Kiro's MCP view |
| Connection refused after restarting Lens Studio | Lens Studio chose a new port | Re-run `npx lens-studio-kiro setup`, then reconnect |
| HTTP 401 or 403 | Token changed or Kiro cannot see `LENS_STUDIO_MCP_TOKEN` | Re-run setup, then fully restart Kiro so it reads the environment variable |
| Tools appear but calls hang | Lens Studio is busy or blocked by a dialog | Check the Lens Studio window |
| CLAD skills missing | Upstream cache absent, or agent not selected | Run `npx lens-studio-kiro doctor`; select the `clad` agent; re-run setup |

Never paste the bearer token into chat, files or logs. If you must show configuration, show `${LENS_STUDIO_MCP_TOKEN}` only.
