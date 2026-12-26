# Licensing

This is an engineering summary, not legal advice. Read the licence files themselves.

## This project

Apache License 2.0 ([LICENSE](../LICENSE)). The text is the standard Apache 2.0 text. [NOTICE](../NOTICE) states independence from Snap, Specs Inc. and AWS. No third-party source code is included in this repository.

Development dependencies (not shipped in the npm package): `typescript` (Apache-2.0), `@types/node` (MIT). The package has no runtime dependencies.

## CLAD (`lens-studio-devs/ls-extensions`)

- Holder and licence: Copyright 2026 Specs Inc. The root `LICENSE` says that, except as otherwise noted, the software, documentation and other materials are licensed under Apache 2.0, and that use of Lens Studio, its APIs and other Snap products remains subject to Snap's own terms, which do not modify the Apache licence.
- Per-file headers: 356 of the 434 scanned text and script files carry `SPDX-License-Identifier: Apache-2.0`. The rest (for example hook scripts) are covered by the root licence. No file or directory declares a different licence.
- No `NOTICE` file exists upstream, so Apache section 4(d) imposes no NOTICE text to carry. Section 4(a) and 4(b) (give recipients the licence, mark modified files) are what matter.

### How this project handles redistribution

1. **The npm package and this repository contain no CLAD files.** CLAD is downloaded by the user's machine directly from GitHub at install time. This project does not redistribute it.
2. **Copies made on the user's machine.** The generated Power (`~/.lens-studio-kiro/power/lens-studio-clad`) holds byte-identical copies of `skills/`, `references/` and `agents/`, the upstream `LICENSE`, and a `NOTICE` naming the source repository and commit and stating the files are unmodified. This follows 4(a). Nothing is modified, so 4(b) does not apply. Copies are local; if a user redistributes the Power they must keep those files.
3. **Hooks are not copied.** The upstream hook scripts are not part of the generated Power.
4. **Our files are separate.** Agents, manifest, instructions and the troubleshooting skill are original to this project and Apache-2.0.

### Things to be aware of

- **Unresolved: provenance of two `.lspkg` binary packages.** Upstream ships `skills/mesh-builder-scripting/resources/SimpleVertexBaseColor.lspkg` (about 4 KB) and `skills/specs-ndk/resources/LensStudio/FlippedImage.lspkg` (about 208 KB). The repository does not say who made them or under what terms beyond the repository-wide Apache-2.0 statement. This project has not established their origin and does not claim to have. Status:
  - The npm package and this repository contain neither file. A packaging check (`scripts/check-pack.mjs`, run in CI) fails if any `.lspkg` or upstream skill content enters the package.
  - Users' machines receive them only when `setup` downloads upstream directly from GitHub, and in the locally generated Power, which is byte-identical to upstream.
  - They appear to be resources that the `mesh-builder-scripting` and `specs-ndk` skills use, so the generated Power keeps them. Removing them would change upstream content and may break those skills.
  - **Recommendation:** do not redistribute the generated Power (or the upstream cache) to others until the owners confirm provenance, or exclude those two files if you do. Ask Specs Inc. to confirm origin and licence, and re-evaluate whether to exclude them from the generated Power by default if they cannot.- `skills/build-music/tools/pattern.js` mentions GPL/AGPL projects as inspiration. The same skill forbids porting copyleft code, and the file states the implementation is original. Not independently reviewed.
- Fonts and icons that CLAD helps import (Google Fonts, Material Icons) have their own licences. They enter a user's Lens project, not this tool.
- Snap terms govern use of Lens Studio and its MCP server, regardless of the Apache licence on CLAD.
- "Lens Studio", "Snapchat", "Spectacles" and "SPECS" are not ours. They are used to describe what the tool works with, with a disclaimer in the README and NOTICE.

## Open questions to resolve with the upstream owners (optional but recommended before wide announcement)

- Whether Specs Inc. is comfortable with a community tool that fetches CLAD at install time and places it in Kiro's Power format.
- Provenance of the two `.lspkg` files.
