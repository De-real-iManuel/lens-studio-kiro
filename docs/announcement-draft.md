# Draft community announcement (NOT SENT)

Status: draft for the maintainer's approval. Do not post until the npm package is published, the link below is real, and the clean-machine test in docs/installation.md has been run and recorded. Do not claim anything marked unverified in docs/compatibility.md.

---

**Lens Studio for Kiro (community project, pre-release)**

If you use Kiro IDE and build Lenses or SPECS experiences, this connects Kiro to Lens Studio's built-in MCP server and to the CLAD skills and agents from Specs Inc.'s `ls-extensions` repo.

```
cd my-lens-project
npx lens-studio-kiro setup
```

It finds the MCP endpoint Lens Studio generated for your project, writes Kiro's MCP config (the token stays in an environment variable, never in a file), downloads CLAD at a pinned commit, and registers a few Kiro agents. `npx lens-studio-kiro doctor` checks the whole chain; it sends Lens Studio one MCP handshake (`--offline` skips it).

What it is not: not an official Snap, Lens Studio or Kiro product, not a new MCP server, not a fork of CLAD.

Current state: tested on Windows with Kiro IDE and Lens Studio 5.26. macOS and Linux paths are unit-tested but not yet run on real machines. CLAD's Claude Code hooks do not run in Kiro; the README lists exactly what works and what does not.

Repo: https://github.com/De-real-iManuel/lens-studio-kiro
npm: <link after publishing>

Feedback, bug reports and macOS testers very welcome.

---

Suggested places (confirm each community's rules on tool announcements first): Lens Studio / Spectacles developer community channels, any Kiro community channel.