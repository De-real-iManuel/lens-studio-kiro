import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, isDirectory, packageRoot, readJsonFile } from './util/fs.js';
import { run, type Runner } from './util/proc.js';
import { stateDir } from './platform.js';
import { markStateDir } from './state.js';

export interface UpstreamPin {
  repository: string;
  commit: string;
  plugin: string;
  pluginName: string;
  pluginVersion: string;
  license: string;
  expectedSkillCount: number;
  pinnedOn: string;
}

export function loadPin(): UpstreamPin {
  return readJsonFile(join(packageRoot(), 'upstream.json')) as UpstreamPin;
}

/** Cache location for the pinned upstream checkout. Shared by every project on this machine. */
export function upstreamCacheDir(pin: UpstreamPin = loadPin(), env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'upstream', pin.commit);
}

/** Root of the ls-clad plugin inside an upstream checkout. */
export function pluginRoot(checkout: string, pin: UpstreamPin = loadPin()): string {
  return join(checkout, ...pin.plugin.split('/'));
}

export interface UpstreamReport {
  ok: boolean;
  issues: string[];
  skillCount: number;
  pluginVersion?: string;
  commit?: string;
}

/** Check that a checkout looks like the pinned, licensed, complete ls-clad plugin. Never modifies it. */
export function verifyUpstream(checkout: string, runner: Runner = run, pin: UpstreamPin = loadPin()): UpstreamReport {
  const issues: string[] = [];
  const report: UpstreamReport = { ok: false, issues, skillCount: 0 };

  if (!isDirectory(checkout)) {
    issues.push(`Upstream checkout not found at ${checkout}.`);
    return report;
  }
  if (!existsSync(join(checkout, 'LICENSE'))) issues.push('Upstream LICENSE file is missing.');
  else if (!/Apache License/.test(readFileSync(join(checkout, 'LICENSE'), 'utf8'))) {
    issues.push('Upstream LICENSE is no longer the Apache License 2.0. Review licensing before continuing.');
  }

  const root = pluginRoot(checkout, pin);
  const manifestPath = join(root, '.claude-plugin', 'plugin.json');
  if (!existsSync(manifestPath)) {
    issues.push(`Upstream plugin manifest not found: ${manifestPath}`);
  } else {
    const manifest = readJsonFile(manifestPath) as { name?: string; version?: string };
    if (manifest.name !== pin.pluginName) issues.push(`Upstream plugin name is "${manifest.name}", expected "${pin.pluginName}".`);
    if (manifest.version) report.pluginVersion = manifest.version;
    if (manifest.version !== pin.pluginVersion) {
      issues.push(`Upstream plugin version is ${manifest.version}, pinned version is ${pin.pluginVersion}.`);
    }
  }

  const skillsDir = join(root, 'skills');
  if (!isDirectory(skillsDir)) {
    issues.push('Upstream skills/ directory is missing.');
  } else {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const skillFile = join(skillsDir, entry.name, 'SKILL.md');
      if (!existsSync(skillFile)) {
        issues.push(`Skill ${entry.name} has no SKILL.md.`);
        continue;
      }
      report.skillCount++;
      const head = readFileSync(skillFile, 'utf8').slice(0, 4000);
      const nameLine = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(head);
      if (!nameLine || nameLine[1] !== entry.name) issues.push(`Skill ${entry.name}: frontmatter name does not match the folder.`);
    }
    if (report.skillCount !== pin.expectedSkillCount) {
      issues.push(`Found ${report.skillCount} skills, expected ${pin.expectedSkillCount}.`);
    }
  }

  if (isDirectory(join(checkout, '.git'))) {
    const head = runner('git', ['-C', checkout, 'rev-parse', 'HEAD']);
    if (head.code === 0) {
      report.commit = head.stdout.trim();
      if (report.commit !== pin.commit) issues.push(`Checkout is at ${report.commit.slice(0, 10)}, pinned commit is ${pin.commit.slice(0, 10)}.`);
    }
    const dirty = runner('git', ['-C', checkout, 'status', '--porcelain']);
    if (dirty.code === 0 && dirty.stdout.trim()) issues.push('Upstream checkout has local modifications. It must stay read-only.');
  }

  report.ok = issues.length === 0;
  return report;
}

export interface FetchResult {
  checkout: string;
  fetched: boolean;
}

/**
 * Make sure the pinned upstream commit is available in the cache. Uses git; fetches exactly the pinned commit.
 * Throws with an actionable message when git or the network is unavailable.
 */
export function ensureUpstream(opts: { env?: NodeJS.ProcessEnv; runner?: Runner; log?: (m: string) => void } = {}): FetchResult {
  const env = opts.env ?? process.env;
  const runner = opts.runner ?? run;
  const pin = loadPin();
  const checkout = upstreamCacheDir(pin, env);

  if (isDirectory(join(checkout, '.git'))) {
    const head = runner('git', ['-C', checkout, 'rev-parse', 'HEAD']);
    if (head.code === 0 && head.stdout.trim() === pin.commit) return { checkout, fetched: false };
  }

  if (runner('git', ['--version']).code !== 0) {
    throw new Error('git is required to download the pinned CLAD upstream. Install git, or pass --upstream-dir <path> with an existing checkout.');
  }
  markStateDir(env);
  opts.log?.(`Downloading CLAD upstream ${pin.commit.slice(0, 10)} ...`);
  ensureDir(checkout);
  const steps: string[][] = [
    ['init', '--quiet'],
    ['remote', 'add', 'origin', pin.repository],
    ['fetch', '--quiet', '--depth', '1', 'origin', pin.commit],
    ['-c', 'advice.detachedHead=false', 'checkout', '--quiet', 'FETCH_HEAD'],
  ];
  for (const args of steps) {
    // A previous interrupted attempt may have left a remote behind.
    if (args[0] === 'remote') runner('git', ['-C', checkout, 'remote', 'remove', 'origin']);
    const r = runner('git', ['-C', checkout, ...args], { timeoutMs: 600_000 });
    if (r.code !== 0) {
      throw new Error(`git ${args[0]} failed: ${(r.stderr || r.error || 'unknown error').trim().split('\n')[0]}. Check your network connection, or pass --upstream-dir <path>.`);
    }
  }
  return { checkout, fetched: true };
}
