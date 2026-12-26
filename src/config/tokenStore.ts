import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { TOKEN_ENV, platformName, stateDir, type PlatformName } from '../platform.js';
import { ensureDir, fileSha256, readJsonIfExists, removeIfExists, sha256, writeFileAtomic } from '../util/fs.js';
import { run, type Runner } from '../util/proc.js';
import { markStateDir } from '../state.js';
import { encodeEnvironmentD, redactSecrets, shQuote, tokenFingerprint, validateToken } from './token.js';

export interface PersistOptions {
  /** macOS only: also run `launchctl setenv`. The token is then briefly visible in the process list. */
  launchd?: boolean;
}

export interface PersistResult {
  /** True when the token is stored in at least the primary location for this platform. */
  ok: boolean;
  /** Human-readable description of where the token now lives. Never contains the token. */
  where: string;
  /** Extra manual step the user must take, if any. Never contains the token. */
  note?: string;
}

export interface RemoveResult {
  removed: string[];
  /** Things that were left alone because this tool did not create them, or they changed since. */
  kept: string[];
}

export interface TokenStore {
  persist(token: string, opts?: PersistOptions): PersistResult;
  /** Returns the stored token for comparison only. Callers must never print it. */
  read(): string | undefined;
  /** Removes only credentials this tool recorded and that are still unchanged. */
  remove(): RemoveResult;
  describe(opts?: PersistOptions): string;
}

export interface TokenStoreOptions {
  platform?: PlatformName;
  runner?: Runner;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Name of the environment variable. Tests use a unique name; production uses LENS_STUDIO_MCP_TOKEN. */
  varName?: string;
}

/** What a persist call wrote, so uninstall can remove exactly that. Contains hashes only, never the token. */
interface CredentialRecord {
  version: 1;
  entries: Array<{ kind: 'windows-env' | 'launchd' | 'file'; path?: string; sha256: string }>;
}

export const LAUNCHD_EXPOSURE =
  'launchctl has no way to read the value from standard input, so the token is passed as an argument and is visible in the process list for a moment.';

const VAR_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
const PS = ['-NoProfile', '-NonInteractive', '-Command'];

export function credentialsRecordPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'credentials.json');
}

function readRecord(path: string): CredentialRecord | undefined {
  try {
    const data = readJsonIfExists(path) as CredentialRecord | undefined;
    return data?.version === 1 && Array.isArray(data.entries) ? data : undefined;
  } catch {
    return undefined;
  }
}

function writeRecord(path: string, rec: CredentialRecord): void {
  writeFileAtomic(path, JSON.stringify(rec, null, 2) + '\n', 0o600);
}

function describeError(e: unknown, secret?: string): string {
  return redactSecrets(e instanceof Error ? e.message : String(e), [secret]);
}

/** Directory that systemd reads user environment.d files from. An absolute $XDG_CONFIG_HOME takes precedence. */
export function environmentDDir(env: NodeJS.ProcessEnv, home: string): string {
  const xdg = env['XDG_CONFIG_HOME'];
  return join(xdg && isAbsolute(xdg) ? xdg : join(home, '.config'), 'environment.d');
}

const MANAGED_HEADER = '# Managed by lens-studio-kiro. Removed by `lens-studio-kiro uninstall --purge`.';

/** Shell snippet that loads the token from the token file. It never contains the token itself. */
export function renderShellSnippet(tokenFile: string, varName: string): string {
  return [
    MANAGED_HEADER,
    `${varName}="$(cat ${shQuote(tokenFile)})" && export ${varName}`,
    '',
  ].join('\n');
}

export function renderEnvironmentD(token: string, varName: string): string {
  return [MANAGED_HEADER, `${varName}=${encodeEnvironmentD(token)}`, ''].join('\n');
}

/**
 * Persist the bearer token for Kiro, which expands `${LENS_STUDIO_MCP_TOKEN}` in its MCP configuration.
 *
 * Windows: user environment variable, set through PowerShell. The token travels on standard input and is not part
 *   of the PowerShell source or its arguments.
 * Linux: a 0600 token file plus a systemd `environment.d` entry, encoded per environment.d(5), plus a shell snippet
 *   that loads the file. No shell is invoked with the token.
 * macOS: the 0600 token file and shell snippet. `launchctl setenv` is opt-in because it needs the token as an argument.
 */
export function createTokenStore(opts: TokenStoreOptions = {}): TokenStore {
  const platform = opts.platform ?? platformName();
  const runner = opts.runner ?? run;
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  const varName = opts.varName ?? TOKEN_ENV;
  if (!VAR_NAME.test(varName)) throw new Error('Invalid environment variable name.');
  const recordPath = credentialsRecordPath(env);

  const dir = stateDir(env);
  const tokenFile = join(dir, 'token');
  const snippetFile = join(dir, 'token.env');
  const envdFile = join(environmentDDir(env, home), '60-lens-studio-kiro.conf');

  if (platform === 'win32') {
    const getCmd = `[Console]::Out.Write([Environment]::GetEnvironmentVariable('${varName}', 'User'))`;
    const setCmd = `[Environment]::SetEnvironmentVariable('${varName}', [Console]::In.ReadToEnd(), 'User')`;
    const unsetCmd = `[Environment]::SetEnvironmentVariable('${varName}', $null, 'User')`;
    const getUser = (): string | undefined => {
      const r = runner('powershell', [...PS, getCmd]);
      return r.code === 0 && r.stdout.length > 0 ? r.stdout : undefined;
    };
    return {
      describe: () => `Windows user environment variable ${varName}`,
      persist(token) {
        validateToken(token);
        markStateDir(env);
        const r = runner('powershell', [...PS, setCmd], { input: token });
        if (r.code !== 0) {
          return { ok: false, where: 'not stored', note: `Could not set the user environment variable: ${describeError(r.stderr || r.error || 'PowerShell failed', token).trim().split('\n')[0]}` };
        }
        const back = getUser();
        if (back === undefined || tokenFingerprint(back) !== tokenFingerprint(token)) {
          return { ok: false, where: 'not stored', note: 'The user environment variable did not read back with the same value. Nothing was recorded as installed.' };
        }
        writeRecord(recordPath, { version: 1, entries: [{ kind: 'windows-env', sha256: tokenFingerprint(token) }] });
        return { ok: true, where: `Windows user environment variable ${varName}`, note: 'Restart Kiro so it picks up the new variable.' };
      },
      read: () => getUser() ?? env[varName] ?? undefined,
      remove() {
        const result: RemoveResult = { removed: [], kept: [] };
        const rec = readRecord(recordPath);
        const entry = rec?.entries.find((e) => e.kind === 'windows-env');
        const current = getUser();
        if (!entry) {
          if (current) result.kept.push(`${varName} (not set by lens-studio-kiro, so it was left alone)`);
          return result;
        }
        if (current !== undefined && tokenFingerprint(current) !== entry.sha256) {
          result.kept.push(`${varName} (changed since setup, so it was left alone)`);
        } else {
          if (current !== undefined) runner('powershell', [...PS, unsetCmd]);
          result.removed.push(`user environment variable ${varName}`);
        }
        removeIfExists(recordPath);
        return result;
      },
    };
  }

  const isMac = platform === 'darwin';
  return {
    describe: (o) =>
      isMac
        ? `${tokenFile}${o?.launchd ? ' and the launchd environment' : ''}`
        : `${tokenFile} and ${envdFile}`,
    persist(token, o = {}) {
      validateToken(token);
      markStateDir(env);
      const entries: CredentialRecord['entries'] = [];
      ensureDir(dir, 0o700);

      writeFileAtomic(tokenFile, token, 0o600);
      entries.push({ kind: 'file', path: tokenFile, sha256: sha256(token) });
      const snippet = renderShellSnippet(tokenFile, varName);
      writeFileAtomic(snippetFile, snippet, 0o600);
      entries.push({ kind: 'file', path: snippetFile, sha256: sha256(snippet) });
      const shellHelp = `In a terminal: \`. ${shQuote(snippetFile)}\` and then start Kiro from that terminal (\`kiro .\`).`;

      if (isMac) {
        let note = `Kiro started from the Dock or Spotlight will not see the token. ${shellHelp} Or re-run setup with --launchd (${LAUNCHD_EXPOSURE} launchd also forgets the value on reboot).`;
        if (o.launchd) {
          const r = runner('launchctl', ['setenv', varName, token]);
          const back = r.code === 0 ? runner('launchctl', ['getenv', varName]) : undefined;
          if (back && back.code === 0 && tokenFingerprint(back.stdout.replace(/\r?\n$/, '')) === tokenFingerprint(token)) {
            entries.push({ kind: 'launchd', sha256: tokenFingerprint(token) });
            note = 'Set in the launchd environment. launchd forgets it on reboot, so re-run setup after rebooting. Restart Kiro now.';
          } else {
            note = `launchctl setenv did not take effect (${describeError(r.stderr || r.error || 'no value read back', token).trim().split('\n')[0]}). ${shellHelp}`;
          }
        }
        writeRecord(recordPath, { version: 1, entries });
        return { ok: true, where: this.describe(o), note };
      }

      // Linux
      try {
        const body = renderEnvironmentD(token, varName);
        writeFileAtomic(envdFile, body, 0o600);
        entries.push({ kind: 'file', path: envdFile, sha256: sha256(body) });
        writeRecord(recordPath, { version: 1, entries });
        return { ok: true, where: this.describe(o), note: `Log out and back in so the systemd user session reads it. Until then: ${shellHelp}` };
      } catch (e) {
        writeRecord(recordPath, { version: 1, entries });
        return { ok: false, where: tokenFile, note: `Could not write ${envdFile} (${describeError(e, token).trim().split('\n')[0]}). The token is stored in ${tokenFile}. ${shellHelp}` };
      }
    },
    read() {
      if (env[varName]) return env[varName];
      if (isMac) {
        const r = runner('launchctl', ['getenv', varName]);
        const v = r.code === 0 ? r.stdout.replace(/\r?\n$/, '') : '';
        if (v) return v;
      }
      try {
        return existsSync(tokenFile) ? validateToken(readFileSync(tokenFile, 'utf8')) : undefined;
      } catch {
        return undefined;
      }
    },
    remove() {
      const result: RemoveResult = { removed: [], kept: [] };
      const rec = readRecord(recordPath);
      if (!rec) {
        if (existsSync(tokenFile)) result.kept.push(`${tokenFile} (not recorded as created by lens-studio-kiro, so it was left alone)`);
        return result;
      }
      for (const e of rec.entries) {
        if (e.kind === 'file' && e.path) {
          const current = fileSha256(e.path);
          if (current === undefined) continue;
          if (current === e.sha256) {
            removeIfExists(e.path);
            result.removed.push(e.path);
          } else {
            result.kept.push(`${e.path} (changed since setup, so it was left alone)`);
          }
        } else if (e.kind === 'launchd') {
          const r = runner('launchctl', ['getenv', varName]);
          const v = r.code === 0 ? r.stdout.replace(/\r?\n$/, '') : '';
          if (v && tokenFingerprint(v) === e.sha256) {
            runner('launchctl', ['unsetenv', varName]);
            result.removed.push(`launchd environment variable ${varName}`);
          } else if (v) {
            result.kept.push(`launchd ${varName} (changed since setup, so it was left alone)`);
          }
        }
      }
      removeIfExists(recordPath);
      return result;
    },
  };
}
