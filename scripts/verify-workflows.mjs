// Checks power/dev.kiro/steering/workflows.md against the pinned CLAD checkout and the recorded tool list.
// Usage: node scripts/verify-workflows.mjs <path to the pinned ls-extensions checkout>
// Used by CI after the pinned upstream has been fetched. Exits 1 on any mismatch.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const checkout = process.argv[2];
if (!checkout) {
  console.error('usage: node scripts/verify-workflows.mjs <ls-extensions checkout>');
  process.exit(2);
}
const pin = JSON.parse(readFileSync(join(root, 'upstream.json'), 'utf8'));
const skillsDir = join(checkout, ...pin.plugin.split('/'), 'skills');
const tools = new Set(JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'lens-studio-tools.json'), 'utf8')).tools);
const doc = readFileSync(join(root, 'power', 'dev.kiro', 'steering', 'workflows.md'), 'utf8');

const rows = doc.split('\n').filter((l) => /^\|/.test(l) && !/^\|[-\s|]+\|$/.test(l)).slice(1);
const problems = [];
for (const row of rows) {
  const cells = row.split('|').map((c) => c.trim());
  const toolCell = cells[2] ?? '';
  const skillCell = cells[3] ?? '';
  for (const m of toolCell.matchAll(/`([^`]+)`/g)) {
    if (!tools.has(m[1])) problems.push(`unknown MCP tool "${m[1]}" in row: ${cells[1]}`);
  }
  for (const m of skillCell.matchAll(/`([^`]+)`/g)) {
    if (!existsSync(join(skillsDir, m[1], 'SKILL.md'))) problems.push(`skill "${m[1]}" not found in upstream (row: ${cells[1]})`);
  }
}
if (rows.length < 5) problems.push('workflow table could not be parsed');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`workflows.md OK: ${rows.length} workflows checked against ${tools.size} listed tools and the pinned upstream skills.`);
