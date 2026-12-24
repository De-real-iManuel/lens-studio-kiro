import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './platform.js';
import { ensureDir, writeFileAtomic } from './util/fs.js';

const MARKER = '.lens-studio-kiro-state';

/**
 * Mark the per-user state directory as created by this tool. `uninstall --purge` only deletes inside a marked
 * directory, so pointing LENS_STUDIO_KIRO_HOME at a folder you own cannot lead to unrelated deletions.
 */
export function markStateDir(env: NodeJS.ProcessEnv = process.env): void {
  const dir = stateDir(env);
  ensureDir(dir, 0o700);
  const file = join(dir, MARKER);
  if (!existsSync(file)) writeFileAtomic(file, JSON.stringify({ tool: 'lens-studio-kiro', createdAt: new Date().toISOString() }) + '\n');
}

export function isStateDirMarked(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    return (JSON.parse(readFileSync(join(stateDir(env), MARKER), 'utf8')) as { tool?: string }).tool === 'lens-studio-kiro';
  } catch {
    return false;
  }
}
