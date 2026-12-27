# 60-second demo: script and rehearsal checklist

Goal: show a Lens or Specs developer, in one minute, that one command connects Kiro to their open Lens Studio project and that the agent can then work in it. For the top of the README and the Discord post.

**Do not record or publish this until every item in "Rehearse first" has passed on your machine.** The setup half is proven. The "Kiro builds something" half has not been run yet, so its prompt is a placeholder until it has.

## Rehearse first (not recorded)

Use a throwaway copy of a SPECS Base Template project so nothing real is touched. Check each box and write down what actually happened.

1. [ ] Lens Studio is open on the project and its MCP server is started.
2. [ ] `npx lens-studio-kiro doctor` shows no failures (live handshake passes).
3. [ ] Restart Kiro, open the project folder, and the MCP view shows `lens-studio` connected.
4. [ ] Select the `clad` agent. Prompt: *"List the root objects of the scene. Read only, change nothing."* The answer matches the Scene panel.
5. [ ] Prompt: *"Activate the specs-plan-experience skill and plan a small interaction: a button that changes the color of a cube."* The skill loads. This is the check that the `skill://~/.lens-studio-kiro/...` path works. If it does not, import the Power from `~/.lens-studio-kiro/power/lens-studio-clad` and retry, and note which route worked in `docs/compatibility.md`.
6. [ ] Prompt for the build (replace with the exact wording that worked): *"Build that plan in the open project."* Preview shows a cube and a button, and pressing the button in Preview changes the color. Record how long it really took; a full CLAD build can take many minutes, so the video must be cut or sped up and say so.
7. [ ] Time the shortest version that works end to end. Anything that needs retries stays out of the video.

If step 6 is too slow or unreliable for a clean take, the honest fallback is a smaller build: "add one cube and one label". Do not stage or fake a result.

## Setup before recording

- Terminal: Windows Terminal (clean check marks), dark theme, font size large enough to read at 1080p.
- A project folder with Lens Studio already open on the left half of the screen and the terminal/Kiro on the right.
- Close other windows, notifications off, no bearer token or personal paths on screen. Run `doctor` once before so nothing surprising appears.
- Start from a state where the integration is **not** installed (`npx lens-studio-kiro uninstall --yes`) so setup has something to do.

## Script (about 60 seconds)

| Time | Screen | Say (short, plain) |
|---|---|---|
| 0:00 to 0:05 | Title card: "Lens Studio for Kiro, independent community project" | "If you build for Spectacles and use Kiro, this connects the two." |
| 0:05 to 0:10 | Lens Studio open on a SPECS project | "Here is a SPECS project open in Lens Studio with its MCP server running." |
| 0:10 to 0:25 | Terminal: `npx lens-studio-kiro setup`, then `y` | "One command. It finds the endpoint Lens Studio created, shows exactly what it will change, and asks first. The token goes in an environment variable, never in a file." |
| 0:25 to 0:30 | Setup output ends with "Installation complete" | "It also downloads the CLAD skills at a pinned version." |
| 0:30 to 0:35 | Restart Kiro, MCP view shows `lens-studio` connected | "Restart Kiro and the Lens Studio server is connected." |
| 0:35 to 0:55 | Kiro, `clad` agent: the build prompt from rehearsal step 6; cut to Lens Studio Preview as the cube and button appear | "Now the agent works in the open project. I ask for a button that changes a cube's color, and it builds it. This part is sped up." |
| 0:55 to 1:00 | Preview: click the button, color changes; end card with repo and npm name | "It's open source and early. Windows tested, macOS testers welcome." |

On-screen text at the end: `npx lens-studio-kiro setup` and `github.com/De-real-iManuel/lens-studio-kiro`.

## Honesty rules for the video and caption

- Say "independent community project", not "official".
- If any part is sped up or cut, label it ("sped up").
- Do not claim macOS or Linux support. The caption should say Windows tested.
- Only show prompts that were rehearsed and worked.
- Do not show the token, `.mcp.json`, or your user folder path.

## After recording

Add the video or a GIF to the top of `README.md`, add the exact prompts that worked to a "Try this" section, and record the date and versions used in `docs/live-verification.md`.
