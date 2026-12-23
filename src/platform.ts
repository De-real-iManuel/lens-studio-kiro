import { homedir } from 'node:os';
import { join } from 'node:path';

export type PlatformName = 'win32' | 'darwin' | 'linux';

export function platformName(p: string = process.platform): PlatformName {
  if (p === 'win32' || p === 'darwin') return p;
  return 'linux';
}

/** Name of the environment variable that carries the Lens Studio MCP bearer token. */
export const TOKEN_ENV = 'LENS_STUDIO_MCP_TOKEN';

/** Server name used in Kiro's MCP configuration. */
export const MCP_SERVER_NAME = 'lens-studio';

/** Per-user state directory (upstream cache, generated Power, token file on macOS/Linux). */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['LENS_STUDIO_KIRO_HOME'] ?? join(homedir(), '.lens-studio-kiro');
}

/**
 * Same location as stateDir(), written with a leading `~` so generated files stay portable
 * between machines (Kiro expands `~` in skill:// resource paths).
 */
export function portableStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['LENS_STUDIO_KIRO_HOME'] ? env['LENS_STUDIO_KIRO_HOME'].replace(/\\/g, '/') : '~/.lens-studio-kiro';
}
