import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { TOKEN_ENV, platformName, stateDir, type PlatformName } from '../platform.js';
import { removeIfExists, writeFileAtomic } from '../util/fs.js';
import { run, type Runner } from '../util/proc.js';

export interface PersistResult {
  ok: boolean;
  /** Human-readable description of where the token now lives. Never contains the token. */
  where: string;
  /** Extra manual step the user must take, if any. */
  note?: string;
}

export interface TokenStore {
  persist(token: string): PersistResult;
  /** Returns the stored token for comparison only. Callers must never print it. */
  read(): string | undefined;
  remove(): void;
  describe(): string;
}

const PS = ['-NoProfile', '-NonInteractive', '-Command'];

function validateToken(token: string): void {
  if (!/^[\x21-\x7e]+$/.test(token)) throw new Error('The token contains characters that are not allowed in an environment variable.');
}

/**
 * Persist the bearer token as a user-level environment variable so Kiro can expand `${LENS_STUDIO_MCP_TOKEN}`
 * in its MCP configuration. The token is passed through stdin or a 0600 file, never written into project files.
 */
export function createTokenStore(
  platform: PlatformName = platformName(),
  runner: Runner = run,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): TokenStore {
  if (platform === 'win32') {
    return {
      describe: () => `Windows user environment variable ${TOKEN_ENV}`,
      persist(token) {
        validateToken(token);
        const r = runner('powershell', [...PS, `[Environment]::SetEnvironmentVariable('${TOKEN_ENV}', [Console]::In.ReadToEnd().Trim(), 'User')`], { input: token });
        if (r.code !== 0) return { ok: false, where: 'not stored', note: `Could not set the user environment variable: ${(r.stderr || r.error || '').trim().split('\n')[0]}` };
        return { ok: true, where: `Windows user environment variable ${TOKEN_ENV}`, note: 'Restart Kiro so it picks up the new variable.' };
      },
      read() {
        const r = runner('powershell', [...PS, `[Environment]::GetEnvironmentVariable('${TOKEN_ENV}', 'User')`]);
        const v = r.code === 0 ? r.stdout.trim() : '';
        return v || env[TOKEN_ENV] || undefined;
      },
      remove() {
        runner('powershell', [...PS, `[Environment]::SetEnvironmentVariable('${TOKEN_ENV}', $null, 'User')`]);
      },
    };
  }

  const tokenFile = join(stateDir(env), 'token.env');
  const envdFile = join(home, '.config', 'environment.d', 'lens-studio-kiro.conf');
  return {
    describe: () => (platform === 'darwin' ? `launchd environment and ${tokenFile}` : `${envdFile} and ${tokenFile}`),
    persist(token) {
      validateToken(token);
      writeFileAtomic(tokenFile, `export ${TOKEN_ENV}='${token}'\n`, 0o600);
      try {
        chmodSync(tokenFile, 0o600);
      } catch {
        /* best effort */
      }
      if (platform === 'darwin') {
        const r = runner('launchctl', ['setenv', TOKEN_ENV, token]);
        if (r.code !== 0) return { ok: false, where: tokenFile, note: `launchctl failed. Add \`source ${tokenFile}\` to your shell profile and start Kiro from that shell.` };
        return { ok: true, where: `launchd environment and ${tokenFile}`, note: 'launchd forgets the value on reboot. After a reboot, re-run `lens-studio-kiro setup`. Restart Kiro now.' };
      }
      writeFileAtomic(envdFile, `${TOKEN_ENV}=${token}\n`, 0o600);
      try {
        chmodSync(envdFile, 0o600);
      } catch {
        /* best effort */
      }
      return { ok: true, where: `${envdFile} and ${tokenFile}`, note: 'Log out and back in (or start Kiro from a shell that ran `source ' + tokenFile + '`).' };
    },
    read() {
      if (env[TOKEN_ENV]) return env[TOKEN_ENV];
      if (existsSync(tokenFile)) {
        const m = /^export\s+[A-Z_]+='(.*)'\s*$/m.exec(readFileSync(tokenFile, 'utf8'));
        if (m?.[1]) return m[1];
      }
      return undefined;
    },
    remove() {
      removeIfExists(tokenFile);
      removeIfExists(envdFile);
      if (platform === 'darwin') runner('launchctl', ['unsetenv', TOKEN_ENV]);
    },
  };
}
