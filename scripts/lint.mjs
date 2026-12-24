// Static checks. This project deliberately has no ESLint dependency (zero runtime deps, minimal dev deps), so "lint" is:
//   1. TypeScript with unused-code checks on top of the strict settings in tsconfig.json
//   2. A scan of src/ for patterns that must never appear in this tool
// Exits 1 on any finding.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let failed = false;

const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const r = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.json'), '--noEmit', '--noUnusedLocals', '--noUnusedParameters'], { encoding: 'utf8' });
if (r.status !== 0) {
  failed = true;
  console.error(r.stdout || r.stderr);
}

const forbidden = [
  { re: /shell:\s*true/, why: 'child processes must never run through a shell' },
  { re: /\beval\s*\(|new Function\s*\(/, why: 'dynamic code execution' },
  { re: /Bearer\s+[A-Za-z0-9_\-.]{16,}/, why: 'literal bearer credential' },
  { re: /\bexecSync\s*\(|(?<![.\w])exec\s*\(/, why: 'shell-string execution (use spawnSync with an argument array)' },
  { re: /console\.(log|error|warn)\([^)]*token/i, why: 'logging something named token' },
];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
}
for (const file of walk(join(root, 'src'))) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const { re, why } of forbidden) {
      if (re.test(line)) {
        failed = true;
        console.error(`${file.slice(root.length)}:${i + 1}: ${why}`);
      }
    }
  });
}

if (failed) process.exit(1);
console.log('lint OK: tsc (strict, no unused locals or parameters) and forbidden-pattern scan passed.');
