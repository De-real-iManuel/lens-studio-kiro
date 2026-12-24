// Fails if the npm package would contain anything that must not ship: upstream CLAD content, .lspkg binaries,
// credentials, local state, or sources outside the allow-list. Usage: node scripts/check-pack.mjs
import { spawnSync } from 'node:child_process';

// Constant command string: no arguments are interpolated, so running it through the shell (needed for npm.cmd on Windows) is safe.
const r = spawnSync('npm pack --dry-run --json', { encoding: 'utf8', shell: true });
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(1);
}
const files = JSON.parse(r.stdout)[0].files.map((f) => f.path.replace(/\\/g, '/'));

const allowed = [/^dist\/src\/.+\.js$/, /^templates\//, /^power\//, /^(LICENSE|NOTICE|README\.md|package\.json|upstream\.json)$/];
const forbidden = [
  [/\.lspkg$/i, 'binary package of unknown provenance'],
  [/(^|\/)\.mcp\.json$|(^|\/)mcp\.json$/, 'MCP configuration'],
  [/\.env$|(^|\/)token(\.env)?$|credentials\.json$/i, 'credential-like file'],
  [/\.bak-/, 'backup file'],
  [/^power\/skills\/(?!lens-studio-kiro-troubleshooting\/)/, 'upstream skill content must not be committed or packaged'],
  [/^(power\/)?(references|agents|hooks)\//, 'upstream content'],
];

const problems = [];
for (const f of files) {
  if (!allowed.some((re) => re.test(f))) problems.push(`not in the allow-list: ${f}`);
  for (const [re, why] of forbidden) if (re.test(f)) problems.push(`${f}: ${why}`);
}
if (files.length === 0) problems.push('package is empty');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`check-pack OK: ${files.length} files, all allow-listed, no upstream CLAD content, no .lspkg, no credentials.`);
