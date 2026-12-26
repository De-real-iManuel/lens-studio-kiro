import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonFile, writeFileAtomic } from '../util/fs.js';

export interface ManagedFile {
  /** Path relative to the project folder, with forward slashes. */
  path: string;
  sha256: string;
}

/** Record of what `setup` changed, so `update`, `doctor` and `uninstall` act on exactly that and nothing else. */
export interface InstallManifest {
  tool: 'lens-studio-kiro';
  version: string;
  installedAt: string;
  /** "installing" until every step finished. An interrupted setup leaves "installing", which doctor reports and a re-run repairs. */
  status: 'installing' | 'complete';
  upstream: { repository: string; commit: string; pluginVersion: string };
  mcp: { server: string; url: string; createdFile: boolean };
  gitignoreManaged: boolean;
  files: ManagedFile[];
}

export function manifestPath(projectDir: string): string {
  return join(projectDir, '.kiro', 'lens-studio-kiro.json');
}

export function readManifest(projectDir: string): InstallManifest | undefined {
  const p = manifestPath(projectDir);
  if (!existsSync(p)) return undefined;
  const data = readJsonFile(p) as InstallManifest;
  if (data?.tool !== 'lens-studio-kiro') throw new Error(`${p} is not a lens-studio-kiro manifest.`);
  return data;
}

export function writeManifest(projectDir: string, m: InstallManifest): void {
  writeFileAtomic(manifestPath(projectDir), JSON.stringify(m, null, 2) + '\n');
}
