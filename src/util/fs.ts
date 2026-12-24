import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function ensureDir(dir: string, mode?: number): void {
  mkdirSync(dir, mode === undefined ? { recursive: true } : { recursive: true, mode });
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function fileSha256(path: string): string | undefined {
  try {
    return sha256(readFileSync(path));
  } catch {
    return undefined;
  }
}

/** Write via a temp file and rename so a crash cannot leave a half-written file. */
export function writeFileAtomic(path: string, content: string, mode?: number): void {
  ensureDir(dirname(path));
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, content, mode === undefined ? { encoding: 'utf8' } : { encoding: 'utf8', mode });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  // The creation mode is reduced by the umask and ignored when the file already existed; set it explicitly.
  if (mode !== undefined) chmodSync(path, mode);
}

function stamp(): string {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/** Copy an existing file to `<file>.bak-<timestamp>`. Returns the backup path, or undefined if there was nothing to back up. */
export function backupFile(path: string): string | undefined {
  if (!existsSync(path)) return undefined;
  let target = `${path}.bak-${stamp()}`;
  let n = 1;
  while (existsSync(target)) target = `${path}.bak-${stamp()}-${n++}`;
  copyFileSync(path, target);
  return target;
}

export function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

export function readJsonIfExists(path: string): unknown | undefined {
  if (!existsSync(path)) return undefined;
  return readJsonFile(path);
}

export function removeIfExists(path: string): boolean {
  if (!existsSync(path)) return false;
  rmSync(path, { recursive: true, force: true });
  return true;
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

let cachedRoot: string | undefined;

/** Directory that holds this package's package.json (works from dist/ and from the source tree). */
export function packageRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'upstream.json'))) {
      cachedRoot = dir;
      return dir;
    }
    dir = dirname(dir);
  }
  throw new Error('Cannot locate the lens-studio-kiro package root.');
}
