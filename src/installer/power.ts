import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ensureDir, packageRoot, removeIfExists, sha256, writeFileAtomic } from '../util/fs.js';
import { stateDir } from '../platform.js';
import { markStateDir } from '../state.js';
import { loadPin, pluginRoot, type UpstreamPin } from '../upstream.js';

export function powerDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'power', 'lens-studio-clad');
}

export function packageVersion(): string {
  return (JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')) as { version: string }).version;
}

const STAMP_FILE = '.lens-studio-kiro-build.json';

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]))
    .sort();
}

/** Fingerprint of everything that determines the Power's content: this package's files, the version and the pin. */
export function powerStamp(pin: UpstreamPin = loadPin()): string {
  const own = join(packageRoot(), 'power');
  const parts = [packageVersion(), pin.commit, pin.pluginVersion];
  for (const f of listFiles(own)) parts.push(relative(own, f).replace(/\\/g, '/'), sha256(readFileSync(f)));
  return sha256(parts.join('\n'));
}

export interface PowerBuild {
  path: string;
  /** False when an up-to-date Power already existed and nothing was written. */
  rebuilt: boolean;
}

/**
 * Assemble a Kiro Power (Agent Plugins format) from this package's power/ files plus byte-identical copies of the
 * upstream skills, references and agent procedures. The copy is required: Kiro rejects package files that resolve
 * outside the plugin root, so the upstream cache cannot simply be referenced.
 *
 * The result is generated output under the per-user state directory. It is built in a sibling directory and swapped
 * in with renames, so an interrupted build never leaves a half-written Power at the final path. An existing,
 * up-to-date Power is left untouched.
 */
export function buildPower(checkout: string, env: NodeJS.ProcessEnv = process.env, pin: UpstreamPin = loadPin()): PowerBuild {
  const out = powerDir(env);
  const stamp = powerStamp(pin);
  try {
    const existing = JSON.parse(readFileSync(join(out, STAMP_FILE), 'utf8')) as { stamp?: string };
    if (existing.stamp === stamp && existsSync(join(out, 'plugin.json')) && statSync(join(out, 'skills')).isDirectory()) {
      return { path: out, rebuilt: false };
    }
  } catch {
    /* no usable previous build */
  }

  markStateDir(env);
  const staging = `${out}.building`;
  const previous = `${out}.previous`;
  removeIfExists(staging);
  ensureDir(staging);
  try {
    const own = join(packageRoot(), 'power');
    cpSync(own, staging, { recursive: true });
    writeFileAtomic(join(staging, 'plugin.json'), readFileSync(join(own, 'plugin.json'), 'utf8').replace('{{VERSION}}', packageVersion()));

    const upstream = pluginRoot(checkout, pin);
    for (const dir of ['skills', 'references', 'agents']) {
      cpSync(join(upstream, dir), join(staging, dir), { recursive: true });
    }
    cpSync(join(checkout, 'LICENSE'), join(staging, 'LICENSE'));
    writeFileAtomic(
      join(staging, 'NOTICE'),
      [
        'Lens Studio for Kiro (CLAD power)',
        '',
        `The skills/, references/ and agents/ directories are verbatim copies of ${pin.plugin} from`,
        `${pin.repository.replace(/\.git$/, '')} at commit ${pin.commit}`,
        '(Copyright 2026 Specs Inc., Apache License 2.0, see LICENSE). They are not modified.',
        '',
        'Added by lens-studio-kiro (Apache License 2.0): plugin.json, dev.kiro/, skills/lens-studio-kiro-troubleshooting/, NOTICE.',
        'Independent community project. Not an official Snap, Lens Studio or Kiro product.',
        '',
      ].join('\n'),
    );
    writeFileAtomic(join(staging, STAMP_FILE), JSON.stringify({ stamp, version: packageVersion(), commit: pin.commit }) + '\n');

    removeIfExists(previous);
    if (existsSync(out)) renameSync(out, previous);
    try {
      renameSync(staging, out);
    } catch (e) {
      if (existsSync(previous) && !existsSync(out)) renameSync(previous, out); // put the old Power back
      throw e;
    }
    removeIfExists(previous);
  } catch (e) {
    removeIfExists(staging);
    throw e;
  }
  return { path: out, rebuilt: true };
}
