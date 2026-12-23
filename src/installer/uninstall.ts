import { existsSync, readdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mcpConfigPath, readMcpConfig, removeGitignoreBlock, removeServer, writeMcpConfig } from '../config/kiroConfig.js';
import { manifestPath, readManifest, type InstallManifest } from '../config/manifest.js';
import type { TokenStore } from '../config/tokenStore.js';
import { backupFile, fileSha256, removeIfExists } from '../util/fs.js';
import { stateDir } from '../platform.js';

export interface UninstallReport {
  removed: string[];
  keptModified: string[];
  notes: string[];
}

function pruneEmptyDirs(start: string, stop: string): void {
  let dir = start;
  while (dir.length > stop.length && existsSync(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    dir = dirname(dir);
  }
}

/**
 * Remove exactly what `setup` recorded in the manifest. Files that you edited since setup are kept unless `force`.
 * Other MCP servers, other agents and your own .gitignore lines are never touched.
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
    removeIfExists(manifestPath(projectDir));
    report.removed.push('.kiro/lens-studio-kiro.json');
    for (const d of ['agents', 'hooks', 'settings']) pruneEmptyDirs(join(projectDir, '.kiro', d), projectDir);
    pruneEmptyDirs(join(projectDir, '.kiro'), projectDir);
  }

  if (opts.purge) {
    const env = opts.env ?? process.env;
    opts.tokenStore?.remove();
    report.removed.push('stored bearer token');
    removeIfExists(join(stateDir(env), 'upstream'));
    removeIfExists(join(stateDir(env), 'power'));
    report.removed.push('shared upstream cache and generated Power (used by every project on this machine)');
    report.notes.push('If you imported the Power through Kiro\'s Powers panel, remove it there too.');
  }
  return report;
}
