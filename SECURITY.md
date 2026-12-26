# Security policy

## What is sensitive

Lens Studio's MCP bearer token controls the open Lens Studio project (it can run Editor API code). Treat it like a password.

## How this tool handles the token

| Where | Behavior |
|---|---|
| Input | Read from the project's `.mcp.json` (written by Lens Studio, git-ignored by Lens Studio) or standard input (`--token-stdin`). Never accepted as a command-line argument. |
| Validation | Printable ASCII only, no whitespace, at most 4096 characters. Errors name the position of a bad character, never the character or the token. |
| Kiro config | Contains only `${LENS_STUDIO_MCP_TOKEN}`. Never the value. |
| Output | Every line the CLI prints passes through redaction (known token and anything shaped like `Bearer <credential>`). `doctor --json` contains no secrets. URLs are shown without credentials, query or fragment. |
| Network | Sent only in the `Authorization` header to the endpoint in your config. |

### Storage by platform

| Platform | Storage | Exposure |
|---|---|---|
| Windows | User-level environment variable, set by PowerShell reading the value from **standard input**. The PowerShell source is constant and contains no token. | The registry value is readable by your user account and processes running as you. |
| Linux | `~/.lens-studio-kiro/token` (mode 0600, directory 0700), `~/.config/environment.d/60-lens-studio-kiro.conf` (0600, value encoded per environment.d(5)), and a shell snippet that reads the token file. | Readable by your user account and root. |
| macOS | `~/.lens-studio-kiro/token` (0600) and a shell snippet by default. With the explicit `--launchd` option the token is also set with `launchctl setenv`. | `launchctl` offers no way to pass the value other than as an argument, so with `--launchd` the token is **visible in the process list to other processes of the same user for a moment**. launchd also forgets it on reboot. This is why it is opt-in. |

Uninstall removes only what the tool recorded (by hash) and only while it is unchanged. A value or file you changed or created yourself is left alone and reported.

### Not verified
Real systemd loading of the `environment.d` file, and real `launchctl` behavior outside CI, have not been tested by the maintainers. The `environment.d` encoding is checked against an independent decoder written from the man page.

## The `doctor` and `setup` handshake

`setup` and `doctor` contact the Lens Studio MCP endpoint with one `initialize` request, a `notifications/initialized` notification and, if the server opened a session, a session-ending `DELETE`. They read no scene data and change nothing in your project. `--offline` skips this. On an explicit "unsupported protocol version" error, one sequential second `initialize` may follow. Network errors, timeouts and HTTP errors are never retried.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting for `De-real-iManuel/lens-studio-kiro` (Security tab, "Report a vulnerability"). Include what you found, how to reproduce it, and the affected version. Expect an acknowledgement within a few days. There is no bug bounty.

## Scope

In scope: token handling, file writes outside the intended locations, command injection through project paths, URLs or tokens, unsafe handling of the upstream download, unsafe deletion in `uninstall --purge`.
Out of scope: vulnerabilities in Lens Studio, CLAD, or Kiro themselves. Report those to their owners.

## Supply chain

The package has no runtime dependencies. CLAD is downloaded by exact commit hash from GitHub with `git`, then verified for licence, plugin name, version and skill count before use. Moving the pin is a reviewed change ([docs/maintenance.md](docs/maintenance.md)).
