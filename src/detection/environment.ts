import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { platformName } from '../platform.js';
import { isDirectory, readJsonIfExists } from '../util/fs.js';
import { commandExists, run, type Runner } from '../util/proc.js';

export interface Detected {
  found: boolean;
  path?: string;
  detail?: string;
}

/** Look for the Kiro IDE: the `kiro` command first, then the usual install locations. */
export function detectKiro(env: NodeJS.ProcessEnv = process.env, runner: Runner = run, platform: string = process.platform): Detected {
  if (commandExists('kiro', runner)) return { found: true, detail: '`kiro` command on PATH' };
  const p = platformName(platform);
  const candidates: string[] = [];
  if (p === 'win32') {
    if (env['LOCALAPPDATA']) candidates.push(join(env['LOCALAPPDATA'], 'Programs', 'Kiro', 'Kiro.exe'));
    if (env['ProgramFiles']) candidates.push(join(env['ProgramFiles'], 'Kiro', 'Kiro.exe'));
  } else if (p === 'darwin') {
    candidates.push('/Applications/Kiro.app');
    if (env['HOME']) candidates.push(join(env['HOME'], 'Applications', 'Kiro.app'));
  } else {
    candidates.push('/usr/share/kiro', '/opt/Kiro', '/opt/kiro');
  }
  const hit = candidates.find((c) => existsSync(c));
  return hit ? { found: true, path: hit } : { found: false };
}

export interface LiveInstance {
  executablePath?: string;
  studioVersion?: string;
  projectPath?: string;
}

/** Lens Studio writes ls-live-instance.json into the project folder while it has the project open. */
export function readLiveInstance(projectDir: string): LiveInstance | undefined {
  try {
    const data = readJsonIfExists(join(projectDir, 'ls-live-instance.json'));
    return data && typeof data === 'object' ? (data as LiveInstance) : undefined;
  } catch {
    return undefined;
  }
}

/** Find a Lens Studio installation: the live-instance record is authoritative, default install paths are the fallback. */
export function detectLensStudio(projectDir: string | undefined, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): Detected {
  const live = projectDir ? readLiveInstance(projectDir) : undefined;
  if (live?.executablePath && existsSync(live.executablePath)) {
    return { found: true, path: live.executablePath, detail: live.studioVersion ? `version ${live.studioVersion}` : undefined };
  }
  const p = platformName(platform);
  const candidates: string[] = [];
  if (p === 'win32') {
    for (const base of [env['ProgramFiles'], env['ProgramFiles(x86)'], env['LOCALAPPDATA'] && join(env['LOCALAPPDATA'], 'Programs')]) {
      if (!base) continue;
      candidates.push(join(base, 'Lens Studio', 'Lens Studio.exe'), join(base, 'Snap Inc', 'Lens Studio', 'Lens Studio.exe'));
    }
  } else if (p === 'darwin') {
    candidates.push('/Applications/Lens Studio.app');
  }
  const hit = candidates.find((c) => existsSync(c));
  return hit ? { found: true, path: hit } : { found: false, detail: p === 'linux' ? 'Lens Studio has no Linux build' : undefined };
}

export interface ProjectLocation {
  dir: string;
  esproj: string;
}

export type ProjectSearch =
  | { kind: 'found'; project: ProjectLocation }
  | { kind: 'ambiguous'; candidates: ProjectLocation[] }
  | { kind: 'none' };

function esprojIn(dir: string): string | undefined {
  try {
    return readdirSync(dir).find((f) => f.toLowerCase().endsWith('.esproj'));
  } catch {
    return undefined;
  }
}

/**
 * Locate a Lens Studio project. Looks in `start`, then its direct subfolders, then up to three parent folders.
 * Returns "ambiguous" instead of guessing when several projects match.
 */
export function findProject(start: string): ProjectSearch {
  const here = resolve(start);
  const direct = esprojIn(here);
  if (direct) return { kind: 'found', project: { dir: here, esproj: join(here, direct) } };

  const children: ProjectLocation[] = [];
  try {
    for (const e of readdirSync(here, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const f = esprojIn(join(here, e.name));
      if (f) children.push({ dir: join(here, e.name), esproj: join(here, e.name, f) });
    }
  } catch {
    /* unreadable folder: treat as no children */
  }
  if (children.length === 1 && children[0]) return { kind: 'found', project: children[0] };
  if (children.length > 1) return { kind: 'ambiguous', candidates: children };

  let dir = here;
  for (let i = 0; i < 3; i++) {
    const parent = dirname(dir);
    if (parent === dir || !isDirectory(parent)) break;
    dir = parent;
    const f = esprojIn(dir);
    if (f) return { kind: 'found', project: { dir, esproj: join(dir, f) } };
  }
  return { kind: 'none' };
}
