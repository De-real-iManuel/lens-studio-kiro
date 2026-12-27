# Outreach and announcement drafts (NOT SENT)

Nothing in this file has been posted. Send in this order: (1) heads-up to the Specs team, (2) wait for a reply or a reasonable time, (3) community post. Update the post with anything the Specs team says. Only claim what `docs/compatibility.md` and `docs/live-verification.md` support.

## Where to reach the Specs / Lens Studio team

Checked on 2026-12-26 from public pages. Which of these the CLAD maintainers actually read is not known.

| Channel | Why | Notes |
|---|---|---|
| GitHub issue on [`lens-studio-devs/ls-extensions`](https://github.com/lens-studio-devs/ls-extensions/issues) | Best first step. It is the CLAD repository, issues are enabled (0 open when checked), and its committers will see it. (Who exactly maintains it is not stated in the repository.) A public, specific, polite issue is easy to answer. | The repo has no CONTRIBUTING file or issue template, so keep it short and concrete. Draft below. |
| Snap AR Discord / official Lens Studio Discord | [Snap's developer support page](https://developers.snap.com/snap-kit/support) names the Snap AR Discord as the first stop for Lens Studio help. A public server with a large Lens Studio community. | Find the Spectacles / Lens Studio tools channel, read the rules on posting tools, and ask a moderator if unsure. Invite links change, so use the one on Snap's support page. |
| Spectacles community on Reddit | Snap's Spectacles showcase page points developers to its Reddit community. | Same rules check. |
| Lens Studio feedback portal (UserVoice, "Specs" forum) | For a feature request such as "ship a Kiro-compatible plugin manifest". | Slower and less direct than an issue. |
| Lens Studio support emails (for example `lensstudio-support@snapchat.com`) | Product support addresses. | Not the right place for an integration heads-up. Do not use unless the other channels fail. |

Do not send direct messages to individual Snap employees you have not spoken to.

## 1. Draft: GitHub issue on `lens-studio-devs/ls-extensions`

Title: **Kiro IDE support for ls-clad: community adapter, a request, and a licensing question**

> Hi, I maintain an independent community project, [lens-studio-kiro](https://github.com/De-real-iManuel/lens-studio-kiro), that connects the Kiro IDE (AWS) to Lens Studio's MCP server and installs ls-clad skills for Kiro users. It is not an official product and does not redistribute CLAD: `npx lens-studio-kiro setup` downloads ls-clad at a pinned commit directly from this repository, verifies the Apache-2.0 licence, plugin name/version and skill count, and generates Kiro agents and a local Power (an Agent Plugins package) around byte-identical copies.
>
> Three things I would value your view on:
>
> 1. **Kiro needs a root `plugin.json`.** Kiro installs plugins in the [Agent Plugins](https://agent-plugins.org) format, which requires `plugin.json` at the plugin root. `plugins/ls-clad` only has `.claude-plugin`, `.codex-plugin` and `.cursor-plugin` manifests, so my tool builds a local copy with a manifest added. If you were willing to add a root `plugin.json` (and, optionally, `mcp.json`), Kiro users could install ls-clad directly and my adapter could shrink to the MCP connection and setup. I am happy to send a PR if that is welcome.
> 2. **Two `.lspkg` files without stated provenance.** `skills/mesh-builder-scripting/resources/SimpleVertexBaseColor.lspkg` and `skills/specs-ndk/resources/LensStudio/FlippedImage.lspkg`. Could you confirm who made them and that they are covered by the repository's Apache-2.0 licence? Until I know, my package ships neither, and I advise against redistributing the generated Power.
> 3. **Hooks and agent names.** Your Claude Code hooks (MCP liveness check, origin tagging) cannot run in Kiro. I do not copy or emulate the origin tag. If there is a supported way for non-Claude clients to identify themselves to the Lens Studio MCP server, I would follow it.
>
> What works today and what does not is documented at https://github.com/De-real-iManuel/lens-studio-kiro/blob/main/docs/compatibility.md. It is Windows-tested only so far. Thank you for CLAD.

Attach nothing else. Do not paste tokens, `.mcp.json` or local paths.

## 2. Draft: community post (after the heads-up)

**Lens Studio for Kiro: community project, early release (0.1.x)**

> If you build Lenses or SPECS experiences and use Kiro IDE, this connects Kiro to Lens Studio's built-in MCP server and to the ls-clad skills from `lens-studio-devs/ls-extensions`.
>
> ```
> cd my-lens-project
> npx lens-studio-kiro setup
> ```
>
> It finds the endpoint Lens Studio generated for your project, writes Kiro's MCP config (the token stays in an environment variable, never in a file), downloads CLAD at a pinned commit, and registers five Kiro agents. `npx lens-studio-kiro doctor` checks the whole chain; it sends Lens Studio one MCP handshake and reads no scene data (`--offline` skips it).
>
> What it is not: an official Snap, Lens Studio or Kiro product, a new MCP server, or a fork of CLAD.
>
> State of things: setup and `doctor` are verified against a live Lens Studio 5.26 on Windows. Not yet verified: skill discovery and a full build session inside Kiro (being tested), macOS and Linux by hand (**macOS testers wanted**), CLAD's Claude Code hooks (they do not run in Kiro). `docs/compatibility.md` lists exactly what works.
>
> Repo: https://github.com/De-real-iManuel/lens-studio-kiro
> npm: https://www.npmjs.com/package/lens-studio-kiro
>
> Bug reports and macOS results very welcome.

Add the demo video or GIF to the post only after it exists (see [demo-script.md](demo-script.md)). Before posting, confirm the channel allows tool announcements and update the "State of things" paragraph to match the current verification log.
