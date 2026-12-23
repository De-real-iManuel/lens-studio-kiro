import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { readManifest } from '../src/config/manifest.js';
import { AGENTS } from '../src/installer/agents.js';
import { applyInstall, planInstall, verifyInstall } from '../src/installer/install.js';
import { powerDir } from '../src/installer/power.js';
import { uninstallProject } from '../src/installer/uninstall.js';
import { loadPin, upstreamCacheDir } from '../src/upstream.js';
import { cleanup, FakeTokenStore, makeFakeUpstream, makeProject, SECRET, sharedEnv, tmp } from './helpers.js';

let root: string;
let project: string;
let env: NodeJS.ProcessEnv;
let checkout: string;
const URL1 = 'http://localhost:50123/mcp';

beforeEach(() => {
  root = tmp();
  ({ env, cache: checkout } = sharedEnv());
  project = makeProject(join(root, 'project'));
});
afterEach(() => cleanup(root));

function install(opts: { withHook?: boolean; buildPower?: boolean } = {}) {
  const plan = planInstall({ projectDir: project, url: URL1, withHook: opts.withHook ?? false, persistToken: true, buildPower: opts.buildPower ?? false, env });
  const store = new FakeTokenStore();
  const applied = applyInstall({ plan, checkout, token: SECRET, tokenStore: store, env });
  return { plan, store, applied };
}

describe('installation', () => {
  it('writes MCP config, agents, gitignore, manifest and power, and verifies them', () => {
    const { plan, store } = install({ buildPower: true });
    assert.ok(verifyInstall(plan, checkout).every((i) => i.ok));
    const cfg = JSON.parse(readFileSync(join(project, '.kiro', 'settings', 'mcp.json'), 'utf8'));
    assert.equal(cfg.mcpServers['lens-studio'].url, URL1);
    assert.equal(cfg.mcpServers['lens-studio'].headers.Authorization, 'Bearer ${LENS_STUDIO_MCP_TOKEN}');
    for (const a of AGENTS) assert.ok(existsSync(join(project, '.kiro', 'agents', `${a.name}.md`)), a.name);
    assert.match(readFileSync(join(project, '.gitignore'), 'utf8'), /lens-studio-kiro/);
    assert.equal(store.value, SECRET);
    assert.ok(existsSync(join(powerDir(env), 'plugin.json')));
  });

  it('never writes the token into any file in the project or the power', () => {
    install({ buildPower: true });
    const walk = (dir: string): string[] =>
      require_walk(dir);
    for (const f of [...walk(join(project, '.kiro')), ...walk(powerDir(env))]) {
      assert.ok(!readFileSync(f, 'utf8').includes(SECRET), f);
    }
  });

  it('generated agents use portable paths without machine-specific directories', () => {
    install();
    for (const a of AGENTS) {
      const text = readFileSync(join(project, '.kiro', 'agents', `${a.name}.md`), 'utf8');
      assert.match(text, /skill:\/\/.*\/skills\/\*\/SKILL\.md/);
      assert.match(text, /lens-studio-kiro/);
    }
  });

  it('builds a Power with verbatim upstream skills, a manifest, licence and notice', () => {
    install({ buildPower: true });
    const p = powerDir(env);
    const manifest = JSON.parse(readFileSync(join(p, 'plugin.json'), 'utf8'));
    assert.equal(manifest.name, 'lens-studio-clad');
    assert.ok(!JSON.stringify(manifest).includes('{{'));
    assert.equal(readFileSync(join(p, 'skills', 'skill-3', 'SKILL.md'), 'utf8'), readFileSync(join(checkout, ...loadPin().plugin.split('/'), 'skills', 'skill-3', 'SKILL.md'), 'utf8'));
    assert.ok(existsSync(join(p, 'skills', 'lens-studio-kiro-troubleshooting', 'SKILL.md')));
    assert.ok(existsSync(join(p, 'LICENSE')));
    assert.match(readFileSync(join(p, 'NOTICE'), 'utf8'), new RegExp(loadPin().commit));
  });

  it('is idempotent: a second run plans no changes', () => {
    install();
    const again = planInstall({ projectDir: project, url: URL1, withHook: false, persistToken: true, buildPower: true, env });
    assert.equal(again.mcp.change, 'unchanged');
    assert.ok(again.files.every((f) => f.status === 'unchanged'));
    install();
    assert.ok(verifyInstall(again, checkout).every((i) => i.ok));
  });

  it('preserves existing MCP servers and backs the file up', () => {
    const p = join(project, '.kiro', 'settings', 'mcp.json');
    mkdirSync(join(project, '.kiro', 'settings'), { recursive: true });
    writeFileSync(p, JSON.stringify({ mcpServers: { mine: { command: 'node' } } }));
    const { applied } = install();
    const cfg = JSON.parse(readFileSync(p, 'utf8'));
    assert.deepEqual(cfg.mcpServers.mine, { command: 'node' });
    assert.ok(cfg.mcpServers['lens-studio']);
    assert.ok(applied.backups.some((b) => b.includes('mcp.json.bak-')));
    assert.equal(applied.manifest.mcp.createdFile, false);
  });

  it('replaces a hard-coded token and keeps a backup, flagging it in the plan', () => {
    const p = join(project, '.kiro', 'settings', 'mcp.json');
    mkdirSync(join(project, '.kiro', 'settings'), { recursive: true });
    writeFileSync(p, JSON.stringify({ mcpServers: { 'lens-studio': { url: URL1, headers: { Authorization: `Bearer ${SECRET}` } } } }));
    const plan = planInstall({ projectDir: project, url: URL1, withHook: false, persistToken: false, buildPower: false, env });
    assert.equal(plan.mcp.replacesHardcodedSecret, true);
    applyInstall({ plan, checkout, tokenStore: new FakeTokenStore(), env });
    assert.ok(!readFileSync(p, 'utf8').includes(SECRET));
  });

  it('does not silently overwrite an agent file the user owns', () => {
    const agent = join(project, '.kiro', 'agents', 'clad.md');
    mkdirSync(join(project, '.kiro', 'agents'), { recursive: true });
    writeFileSync(agent, 'my own agent');
    const plan = planInstall({ projectDir: project, url: URL1, withHook: false, persistToken: false, buildPower: false, env });
    assert.equal(plan.files.find((f) => f.rel.endsWith('clad.md'))?.status, 'replace-user-file');
    const applied = applyInstall({ plan, checkout, tokenStore: new FakeTokenStore(), env });
    assert.ok(applied.backups.some((b) => b.includes('clad.md.bak-')));
  });

  it('installs the optional hook only when requested', () => {
    install();
    assert.ok(!existsSync(join(project, '.kiro', 'hooks')));
    install({ withHook: true });
    assert.ok(existsSync(join(project, '.kiro', 'hooks', 'lens-studio-liveness.json')));
    const hook = JSON.parse(readFileSync(join(project, '.kiro', 'hooks', 'lens-studio-liveness.json'), 'utf8'));
    assert.equal(hook.hooks[0].trigger, 'PreToolUse');
  });

  it('upgrade: a new URL (Lens Studio changed port) updates the config and manifest', () => {
    install();
    const plan = planInstall({ projectDir: project, url: 'http://localhost:60000/mcp', withHook: false, persistToken: false, buildPower: false, env });
    assert.equal(plan.mcp.change, 'update');
    applyInstall({ plan, checkout, tokenStore: new FakeTokenStore(), env });
    assert.equal(readManifest(project)?.mcp.url, 'http://localhost:60000/mcp');
  });
});

describe('uninstall', () => {
  it('removes only what setup installed and leaves other servers and user content', () => {
    const p = join(project, '.kiro', 'settings', 'mcp.json');
    mkdirSync(join(project, '.kiro', 'settings'), { recursive: true });
    writeFileSync(p, JSON.stringify({ mcpServers: { mine: { command: 'node' } } }));
    writeFileSync(join(project, '.gitignore'), 'mine\n');
    install({ withHook: true });
    const r = uninstallProject(project, { env });
    assert.ok(r.removed.length > 0);
    assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')).mcpServers, { mine: { command: 'node' } });
    assert.equal(readFileSync(join(project, '.gitignore'), 'utf8').trim(), 'mine');
    assert.ok(!existsSync(join(project, '.kiro', 'agents')));
    assert.ok(!existsSync(join(project, '.kiro', 'lens-studio-kiro.json')));
    assert.ok(existsSync(join(project, 'demo.esproj')));
  });

  it('deletes the MCP file when setup created it and nothing else is in it', () => {
    install();
    uninstallProject(project, { env });
    assert.ok(!existsSync(join(project, '.kiro')));
  });

  it('keeps files you edited unless forced', () => {
    install();
    const agent = join(project, '.kiro', 'agents', 'clad.md');
    writeFileSync(agent, readFileSync(agent, 'utf8') + '\nmy edit');
    const r = uninstallProject(project, { env });
    assert.deepEqual(r.keptModified, ['.kiro/agents/clad.md']);
    assert.ok(existsSync(agent));
    uninstallProject(project, { env, force: true });
  });

  it('does nothing when nothing was installed', () => {
    const r = uninstallProject(project, { env });
    assert.match(r.notes.join(' '), /Nothing was changed/);
  });

  it('purge removes the token, cache and power', () => {
    const iso = { LENS_STUDIO_KIRO_HOME: join(root, 'iso') };
    const co = makeFakeUpstream(upstreamCacheDir(loadPin(), iso));
    const plan = planInstall({ projectDir: project, url: URL1, withHook: false, persistToken: true, buildPower: true, env: iso });
    applyInstall({ plan, checkout: co, token: SECRET, tokenStore: new FakeTokenStore(), env: iso });
    assert.ok(existsSync(powerDir(iso)));
    const store = new FakeTokenStore();
    uninstallProject(project, { env: iso, purge: true, tokenStore: store });
    assert.equal(store.removed, true);
    assert.ok(!existsSync(powerDir(iso)));
    assert.ok(!existsSync(upstreamCacheDir(loadPin(), iso)));
  });
});

import { readdirSync, statSync } from 'node:fs';
function require_walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? require_walk(p) : [p];
  });
}
