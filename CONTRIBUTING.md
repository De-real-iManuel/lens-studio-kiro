# Contributing

Thanks for helping. This is a small tool with a narrow job: connect Kiro to Lens Studio's MCP server and CLAD. It is not an MCP server and not a fork of CLAD.

## Setup

```bash
git clone https://github.com/De-real-iManuel/lens-studio-kiro.git
cd lens-studio-kiro
npm install
npm test
```

Requires Node.js 18.17+ and git. The test suite runs without Lens Studio or Kiro: it uses temporary folders, mocked system calls and a local fake MCP server.

## Ground rules

- No runtime dependencies without a strong reason. Prefer Node built-ins.
- TypeScript strict mode. No `any` without a comment explaining why.
- Never print, log or persist the bearer token outside the mechanisms in `src/config/tokenStore.ts`. Add a test when you touch token flow.
- Never modify the upstream checkout. Anything derived from CLAD is generated at install time, not committed.
- Do not add files from `ls-extensions` to this repository. If a change needs upstream text, reference it by path at runtime.
- Only report success from something that was checked. `setup` and `doctor` print results of actual checks.
- Windows, macOS and Linux all matter. Use `node:path`, never hard-code separators or machine paths.
- Write tests for new behaviour. Mark anything unverified on a real machine as such in the docs.

## Moving the CLAD pin

Follow [docs/maintenance.md](docs/maintenance.md).

## Pull requests

Keep them focused, explain the user-visible change, and update the docs ([docs/compatibility.md](docs/compatibility.md) if you change what is verified). Commit messages: short imperative summary line, then details.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
