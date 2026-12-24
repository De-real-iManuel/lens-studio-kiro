import { existsSync, readdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mcpConfigPath, readMcpConfig, removeGitignoreBlock, removeServer, writeMcpConfig } from '../config/kiroConfig.js';
import { manifestPath, readManifest, writeManifest, type InstallManifest } from '../config/manifest.js';
import type { TokenStore } from '../config/tokenStore.js';
import { backupFile, fileSha256, isDirectory, removeIfExists } from '../util/fs.js';
import { stateDir } from '../platform.js';
import { isStateDirMarked } from '../state.js';

export interface UninstallReport {
  removed: string[];
  keptModified: string[];
  notes: string[];
}

function pruneEmptyDirs(start: string, stop: string): void {
  let dir = start;
  while (dir.length > stop.length && isDirectory(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    dir = dirname(dir);
  }
}

/**
 * Remove exactly what `setup` recorded in the manifest. Files that you edited since setup are kept unless `force`.
 * Other MCP servers, other agents and your own .gitignore lines are never touched.
 *
 * `purge` additionally removes machine-wide things this tool created: the CLAD cache and generated Power (only
 * inside a state directory this tool marked as its own) and the stored token (only the parts recorded as created
 * by this tool and unchanged since). These are shared by every project on the machine.
 */
export function uninstallProject(
  projectDir: string,
  opts: { force?: boolean; purge?: boolean; tokenStore?: TokenStore; env?: NodeJS.ProcessEnv } = {},
): UninstallReport {
  const report: UninstallReport = { removed: [], keptModified: [], notes: [] };
  const manifest: InstallManifest | undefined = readManifest(projectDir);
  if (!manifest) {
    report.notes.push('No lens-studio-kiro installation was recorded in this project. Nothing was changed.');
  } else {
    if (manifest.status === 'installing') report.notes.push('The recorded installation had not finished. Removing what it recorded.');
    for (const f of manifest.files) {
      const abs = join(projectDir, ...f.path.split('/'));
      const current = fileSha256(abs);
      if (current === undefined) continue;
      if (current !== f.sha256 && !opts.force) {
        report.keptModified.push(f.path);
        continue;
      }
      if (current !== f.sha256) backupFile(abs);
      removeIfExists(abs);
      report.removed.push(f.path);
    }

    const mcpPath = mcpConfigPath(projectDir);
    if (existsSync(mcpPath)) {
      const outcome = removeServer(mcpPath);
      if (outcome === 'file-now-empty') {
        if (manifest.mcp.createdFile) removeIfExists(mcpPath);
        else writeMcpConfig(mcpPath, { ...(readMcpConfig(mcpPath) ?? { mcpServers: {} }), mcpServers: {} });
        report.removed.push('.kiro/settings/mcp.json (lens-studio server)');
      } else if (outcome === 'removed') {
        report.removed.push('lens-studio server from .kiro/settings/mcp.json');
      }
    }
    if (removeGitignoreBlock(join(projectDir, '.gitignore'))) report.removed.push('managed block in .gitignore');
    if (report.keptModified.length > 0) {
      // Keep a manifest that lists only the files left behind, so a later uninstall --force can still remove them.
      const kept = new Set(report.keptModified);
      writeManifest(projectDir, { ...manifest, status: 'complete', files: manifest.files.filter((f) => kept.has(f.path)) });
      report.notes.push('Files you edited were kept. Run uninstall --force to remove them too (a backup is made first).');
    } else {
      removeIfExists(manifestPath(projectDir));
      report.removed.push('.kiro/lens-studio-kiro.json');
    }
    for (const d of ['agents', 'hooks', 'settings']) pruneEmptyDirs(join(projectDir, '.kiro', d), projectDir);
    pruneEmptyDirs(join(projectDir, '.kiro'), projectDir);
  }

  if (opts.purge) {
    const env = opts.env ?? process.env;
    if (opts.tokenStore) {
      const t = opts.tokenStore.remove();
      for (const r of t.removed) report.removed.push(`stored token: ${r}`);
      for (const k of t.kept) report.notes.push(`Kept ${k}`);
    }
    if (isStateDirMarked(env)) {
      for (const sub of ['upstream', 'power']) {
        if (removeIfExists(join(stateDir(env), sub))) report.removed.push(`shared ${sub === 'upstream' ? 'CLAD cache' : 'generated Power'} (used by every project on this machine)`);
      }
    } else {
      report.notes.push(`${stateDir(env)} was not created by lens-studio-kiro, so the CLAD cache and Power there were not removed.`);
    }
    report.notes.push("If you imported the Power through Kiro's Powers panel, remove it there too.");
  }
  return report;
}
