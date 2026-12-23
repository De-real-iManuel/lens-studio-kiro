import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, packageRoot, removeIfExists, writeFileAtomic } from '../util/fs.js';
import { stateDir } from '../platform.js';
import { loadPin, pluginRoot, type UpstreamPin } from '../upstream.js';

export function powerDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), 'power', 'lens-studio-clad');
}

export function packageVersion(): string {
  return (JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')) as { version: string }).version;
}

/**
 * Assemble a Kiro Power (Agent Plugins format) from this package's power/ files plus byte-identical copies of the
 * upstream skills, references and agent procedures. The copy is required: Kiro rejects package files that resolve
 * outside the plugin root, so the upstream cache cannot simply be referenced.
 * The result is generated output under the per-user state directory and is not committed anywhere.
 */
export function buildPower(checkout: string, env: NodeJS.ProcessEnv = process.env, pin: UpstreamPin = loadPin()): string {
  const out = powerDir(env);
  removeIfExists(out);
  ensureDir(out);
  const own = join(packageRoot(), 'power');
  cpSync(own, out, { recursive: true });

  const manifest = readFileSync(join(own, 'plugin.json'), 'utf8').replace('{{VERSION}}', packageVersion());
  writeFileAtomic(join(out, 'plugin.json'), manifest);

  const upstream = pluginRoot(checkout, pin);
  for (const dir of ['skills', 'references', 'agents']) {
    cpSync(join(upstream, dir), join(out, dir), { recursive: true });
  }
  cpSync(join(checkout, 'LICENSE'), join(out, 'LICENSE'));
  writeFileAtomic(
    join(out, 'NOTICE'),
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
  return out;
}
