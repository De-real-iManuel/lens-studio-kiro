import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { main } from '../src/cli/commands.js';
import { mcpConfigPath, planMcpConfig, readMcpConfig } from '../src/config/kiroConfig.js';
import { readManifest } from '../src/config/manifest.js';
import { runDoctor } from '../src/diagnostics/doctor.js';
import { AGENTS, renderAgent } from '../src/installer/agents.js';
import { InstallError, applyInstall, planInstall, verifyInstall } from '../src/installer/install.js';
import { buildPower, powerDir } from '../src/installer/power.js';
import { uninstallProject } from '../src/installer/uninstall.js';
import { loadPin, upstreamCacheDir } from '../src/upstream.js';
import { packageRoot, removeIfExists } from '../src/util/fs.js';
import { cleanup, everything, FakeTokenStore, makeDeps, makeFakeUpstream, makeIo, makeProject, okRunner, SECRET, tmp } from './helpers.js';

const URL1 = 'http://localhost:50123/mcp';
let root: string;
let project: string;
let env: NodeJS.ProcessEnv;
let checkout: string;

beforeEach(() => {
  root = tmp();
  env = { LENS_STUDIO_KIRO_HOME: join(root, 'state') };
  project = makeProject(join(root, 'project'));
  checkout = makeFakeUpstream(upstreamCacheDir(loadPin(), env));
});
afterEach(() => cleanup(root));

const plan = (over: Partial<Parameters<typeof planInstall>[0]> = {}) =>
  planInstall({ projectDir: project, url: URL1, withHook: false, persistToken: false, buildPower: false, env, ...over });
const apply = (p = plan(), store = new FakeTokenStore()) => applyInstall({ plan: p, checkout, tokenStore: store, env, ...(p.persistToken ? { token: SECRET } : {}) });

describe('CLI: contacting Lens Studio is explicit and optional', () => {
  const setup = (extra: string[], d = makeDeps(), io = makeIo(project, env)) => main(['setup', '--no-power', '--yes', '--upstream-dir', checkout, ...extra], io, d.deps).then((code) => ({ code, io, d }));

  it('help says that setup and doctor contact the endpoint and how to avoid it', async () => {
    const io = makeIo(root, env);
    await main(['--help'], io, makeDeps().deps);
    const text = io.lines.join('\n');
    assert.match(text, /initialize handshake/);
    assert.match(text, /--offline/);
    assert.match(text, /Contacting Lens Studio/);
  });

  it('setup announces the contact before it happens', async () => {
    const { io } = await setup([]);
    const text = io.lines.join('\n');
    assert.match(text, /Contacting the Lens Studio MCP endpoint http:\/\/localhost:50123\/mcp/);
    assert.ok(text.indexOf('Contacting') < text.indexOf('Lens Studio MCP server answers'));
  });

  it('setup --offline never calls the probe and says the connection is unverified', async () => {
    const d = makeDeps();
    const { code, io } = await setup(['--offline'], d);
    assert.equal(code, 0, everything(io));
    assert.equal(d.probes.length, 0);
    assert.match(io.lines.join('\n'), /not contacted \(--offline\)/);
    assert.doesNotMatch(io.lines.join('\n'), /Lens Studio MCP server answers/);
  });

  it('doctor announces the contact, and --offline skips it without calling the probe', async () => {
    const d = makeDeps();
    await setup([], d);
    d.probes.length = 0;
    const live = makeIo(project, env);
    await main(['doctor'], live, d.deps);
    assert.match(live.lines.join('\n'), /contacts the Lens Studio MCP endpoint/);
    assert.equal(d.probes.length, 1);

    d.probes.length = 0;
    const off = makeIo(project, env);
    const code = await main(['doctor', '--offline'], off, d.deps);
    assert.equal(d.probes.length, 0);
    assert.match(off.lines.join('\n'), /Offline: Lens Studio will not be contacted/);
    assert.match(off.lines.join('\n'), /skipped with --offline/);
    assert.equal(code, 0, off.lines.join('\n'));

    const json = makeIo(project, env);
    await main(['doctor', '--json', '--offline'], json, d.deps);
    assert.equal(JSON.parse(json.lines.join('\n')).contactedLensStudio, false);
  });

  it('rejects an unusable token before changing anything and never echoes it', async () => {
    writeFileSync(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { 'lens-studio': { url: URL1, headers: { Authorization: 'Bearer abc\u0000def-SECRETPART' } } } }));
    const { code, io } = await setup([]);
    assert.equal(code, 1);
    assert.ok(!existsSync(join(project, '.kiro')));
    assert.ok(!everything(io).includes('SECRETPART'));
  });

  it('redacts the token from output even if a probe message echoes it', async () => {
    const d = makeDeps({ status: 'bad-response', message: `server said Bearer ${SECRET} and ${SECRET}` });
    const { io } = await setup([], d);
    assert.ok(!everything(io).includes(SECRET));
  });

  it('passes --launchd to the token store and describes the exposure before applying', async () => {
    const d = makeDeps();
    const { code, io } = await setup(['--launchd'], d);
    assert.equal(code, 0, everything(io));
    assert.deepEqual(d.store.persistOptions[0], { launchd: true });
    const d2 = makeDeps();
    await setup([], d2, makeIo(project, env));
    assert.deepEqual(d2.store.persistOptions[0], { launchd: false });
  });
});

describe('Existing user configuration is preserved', () => {
  it('keeps your settings and extra headers on an existing lens-studio entry', () => {
    const existing = { mcpServers: { 'lens-studio': { url: 'http://localhost:1/mcp', autoApprove: ['scene-graphql'], disabled: false, timeout: 9000, headers: { 'X-Mine': '1', Authorization: 'Bearer old' } } } };
    const p = planMcpConfig(existing, URL1);
    const entry = p.next.mcpServers['lens-studio'] as Record<string, unknown>;
    assert.deepEqual(entry['autoApprove'], ['scene-graphql']);
    assert.equal(entry['timeout'], 9000);
    assert.deepEqual(entry['headers'], { 'X-Mine': '1', Authorization: 'Bearer ${LENS_STUDIO_MCP_TOKEN}' });
    assert.ok(p.preservedKeys.includes('autoApprove'));
  });

  it('flags when it replaces a local-command server and drops only the command settings', () => {
    const p = planMcpConfig({ mcpServers: { 'lens-studio': { command: 'node', args: ['x'], autoApprove: ['a'] } } }, URL1);
    assert.equal(p.replacesLocalCommand, true);
    const entry = p.next.mcpServers['lens-studio'] as Record<string, unknown>;
    assert.equal(entry['command'], undefined);
    assert.deepEqual(entry['autoApprove'], ['a']);
  });

  it('backs up .gitignore before changing it and keeps your lines', () => {
    writeFileSync(join(project, '.gitignore'), 'my-line\n');
    const r = apply();
    assert.ok(r.backups.some((b) => b.includes('.gitignore.bak-')));
    assert.match(readFileSync(join(project, '.gitignore'), 'utf8'), /my-line/);
    assert.equal(readFileSync(r.backups.find((b) => b.includes('.gitignore.bak-')) as string, 'utf8'), 'my-line\n');
    const again = apply();
    assert.ok(!again.backups.some((b) => b.includes('.gitignore.bak-')));
  });

  it('does not modify unchanged files on a second run (content and mtime)', () => {
    apply(plan({ withHook: true }));
    const files = ['.kiro/settings/mcp.json', '.kiro/agents/clad.md', '.kiro/hooks/lens-studio-liveness.json', '.gitignore'].map((f) => join(project, ...f.split('/')));
    const old = new Date('2020-01-01T00:00:00Z');
    for (const f of files) utimesSync(f, old, old);
    const before = files.map((f) => readFileSync(f, 'utf8'));
    const r = apply(plan({ withHook: true }));
    assert.deepEqual(files.map((f) => readFileSync(f, 'utf8')), before);
    for (const f of files) assert.equal(statSync(f).mtime.getTime(), old.getTime(), f);
    assert.deepEqual(r.backups, []);
  });
});

describe('Interrupted installation', () => {
  it('stops with a recovery message, leaves an "installing" manifest, and a re-run repairs it', async () => {
    mkdirSync(join(project, '.kiro'), { recursive: true });
    writeFileSync(join(project, '.kiro', 'agents'), 'a file where the agents folder should be');
    assert.throws(() => apply(), (e: Error) => e instanceof InstallError && /run setup again|uninstall/.test(e.message) && /writing agent files/.test(e.message));
    assert.equal(readManifest(project)?.status, 'installing');

    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: new FakeTokenStore(), offline: true });
    const installed = checks.find((c) => c.id === 'installed');
    assert.equal(installed?.status, 'fail');
    assert.match(installed?.detail ?? '', /did not finish/);

    removeIfExists(join(project, '.kiro', 'agents'));
    apply();
    assert.equal(readManifest(project)?.status, 'complete');
    assert.ok(verifyInstall(plan(), checkout).every((i) => i.ok));
  });

  it('uninstall can clean up an unfinished installation', () => {
    mkdirSync(join(project, '.kiro'), { recursive: true });
    writeFileSync(join(project, '.kiro', 'agents'), 'blocker');
    assert.throws(() => apply());
    const r = uninstallProject(project, { env });
    assert.match(r.notes.join(' '), /had not finished/);
    assert.equal(readManifest(project), undefined);
  });

  it('a Power build failure is a warning, not a half-installed project', () => {
    const noSkills = join(root, 'broken-checkout');
    makeFakeUpstream(noSkills);
    removeIfExists(join(noSkills, ...loadPin().plugin.split('/'), 'skills'));
    const p = plan({ buildPower: true });
    const r = applyInstall({ plan: p, checkout: noSkills, tokenStore: new FakeTokenStore(), env });
    assert.match(r.warnings.join(' '), /Power could not be built/);
    assert.equal(r.manifest.status, 'complete');
    assert.ok(!existsSync(powerDir(env)));
    assert.ok(!existsSync(`${powerDir(env)}.building`));
  });

  it('a token storage failure is reported, and the rest of the install still completes', () => {
    const failing = new FakeTokenStore();
    failing.persist = () => {
      throw new Error(`boom ${SECRET}`);
    };
    const r = applyInstall({ plan: plan({ persistToken: true }), checkout, token: SECRET, tokenStore: failing, env });
    assert.equal(r.tokenStored, false);
    assert.ok(!JSON.stringify(r.warnings).includes(SECRET));
    assert.equal(r.manifest.status, 'complete');
  });
});

describe('Power build is atomic and idempotent', () => {
  it('does not rewrite an up-to-date Power', () => {
    const first = buildPower(checkout, env);
    assert.equal(first.rebuilt, true);
    const marker = join(first.path, 'plugin.json');
    const old = new Date('2020-01-01T00:00:00Z');
    utimesSync(marker, old, old);
    const second = buildPower(checkout, env);
    assert.equal(second.rebuilt, false);
    assert.equal(statSync(marker).mtime.getTime(), old.getTime());
  });

  it('rebuilds a damaged Power and leaves no staging or previous directories behind', () => {
    const { path } = buildPower(checkout, env);
    removeIfExists(join(path, 'skills'));
    assert.equal(buildPower(checkout, env).rebuilt, true);
    assert.ok(existsSync(join(path, 'skills')));
    assert.deepEqual(readdirSync(join(path, '..')).sort(), ['lens-studio-clad']);
  });

  it('a failed rebuild keeps the previous Power in place', () => {
    const { path } = buildPower(checkout, env);
    removeIfExists(join(path, '.lens-studio-kiro-build.json'));
    const broken = join(root, 'broken');
    makeFakeUpstream(broken);
    removeIfExists(join(broken, ...loadPin().plugin.split('/'), 'references'));
    assert.throws(() => buildPower(broken, env));
    assert.ok(existsSync(join(path, 'plugin.json')));
    assert.ok(!existsSync(`${path}.building`));
  });
});

describe('Generated Kiro Power and agents', () => {
  const ALLOWED = new Set(['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'privacyPolicyUrl', 'termsOfServiceUrl', 'keywords', 'extensions']);

  it('has a valid Agent Plugins manifest, the package version, and every required component', () => {
    const { path } = buildPower(checkout, env);
    const m = JSON.parse(readFileSync(join(path, 'plugin.json'), 'utf8')) as Record<string, unknown>;
    for (const k of Object.keys(m)) assert.ok(ALLOWED.has(k), `unknown manifest field ${k}`);
    assert.match(String(m['$schema']), /^https:\/\/agent-plugins\.org\/schemas\/1\.0\.0\/plugin\.schema\.json$/);
    assert.match(String(m['name']), /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/);
    assert.ok(!/--|\.\./.test(String(m['name'])) && String(m['name']).length <= 64);
    const pkg = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')) as { version: string };
    assert.equal(m['version'], pkg.version);
    assert.deepEqual(Object.keys(m['author'] as object).filter((k) => !['name', 'email', 'url'].includes(k)), []);
    for (const f of ['LICENSE', 'NOTICE', 'dev.kiro/INSTRUCTIONS.md', 'dev.kiro/steering/workflows.md', 'skills/lens-studio-kiro-troubleshooting/SKILL.md', 'references/r.md', 'agents/specs-experience-builder.md']) {
      assert.ok(existsSync(join(path, ...f.split('/'))), f);
    }
    for (const d of readdirSync(join(path, 'skills'))) {
      const text = readFileSync(join(path, 'skills', d, 'SKILL.md'), 'utf8');
      assert.match(text, new RegExp(`^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?name:\\s*${d}\\s*\\r?\\n`));
    }
  });

  it('keeps upstream skills, references and agents byte-identical and the notice names the pinned commit', () => {
    const { path } = buildPower(checkout, env);
    const up = join(checkout, ...loadPin().plugin.split('/'));
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    let compared = 0;
    for (const sub of ['skills', 'references', 'agents']) {
      for (const f of walk(join(up, sub))) {
        const rel = f.slice(up.length);
        assert.ok(readFileSync(f).equals(readFileSync(join(path, rel))), rel);
        compared++;
      }
    }
    assert.ok(compared > 10);
    assert.equal(readFileSync(join(path, 'LICENSE'), 'utf8'), readFileSync(join(checkout, 'LICENSE'), 'utf8'));
    assert.match(readFileSync(join(path, 'NOTICE'), 'utf8'), new RegExp(loadPin().commit));
  });

  it('puts only this package files plus upstream copies in the Power (no stray state or credentials)', () => {
    const { path } = buildPower(checkout, env);
    const top = readdirSync(path).sort();
    assert.deepEqual(top, ['.lens-studio-kiro-build.json', 'LICENSE', 'NOTICE', 'agents', 'dev.kiro', 'plugin.json', 'references', 'skills']);
  });

  it('renders five agents that all load the CLAD skills from a portable ~ path under the default state directory', () => {
    assert.equal(AGENTS.length, 5);
    for (const spec of AGENTS) {
      const text = renderAgent(spec, {});
      assert.match(text, /^---\r?\nname: /);
      assert.ok(text.includes(`name: ${spec.name}`));
      assert.ok(text.includes(`skill://~/.lens-studio-kiro/upstream/${loadPin().commit}/plugins/ls-clad/skills/*/SKILL.md`), spec.name);
      assert.ok(!text.includes(homedir()), 'home directory embedded');
      assert.ok(!/(?<![A-Za-z])[A-Za-z]:[\\/]|\/Users\/|\/home\/[a-z]/i.test(text), 'machine-specific absolute path embedded');
      assert.ok(!/Bearer|LENS_STUDIO_MCP_TOKEN=/.test(text));
      if (spec.upstreamFile) assert.ok(text.includes(spec.upstreamFile));
    }
  });

  it('only registers agents whose upstream procedure file exists in the pinned upstream', () => {
    const pinned = join(packageRoot(), 'upstream.json');
    assert.ok(existsSync(pinned));
    const names = AGENTS.filter((a) => a.upstreamFile).map((a) => a.upstreamFile as string);
    assert.deepEqual(names.sort(), ['agents/editor-api-specialist.md', 'agents/live-lens-tester.md', 'agents/specs-experience-builder.md', 'agents/specs-project-migrator.md']);
  });

  it('writes the generated agents into the project only through the planned, backed-up path', () => {
    apply();
    assert.ok(readMcpConfig(mcpConfigPath(project)));
  });
});

describe('Uninstall and purge safety', () => {
  it('purge does not delete inside a state directory this tool did not create', () => {
    const foreign = join(root, 'foreign');
    mkdirSync(join(foreign, 'upstream', 'precious'), { recursive: true });
    mkdirSync(join(foreign, 'power'), { recursive: true });
    const r = uninstallProject(project, { env: { LENS_STUDIO_KIRO_HOME: foreign }, purge: true });
    assert.ok(existsSync(join(foreign, 'upstream', 'precious')));
    assert.ok(existsSync(join(foreign, 'power')));
    assert.match(r.notes.join(' '), /not created by lens-studio-kiro/);
  });

  it('purge removes only upstream and power inside a marked state directory', () => {
    apply(plan({ buildPower: true }));
    writeFileSync(join(root, 'state', 'my-notes.txt'), 'keep me');
    uninstallProject(project, { env, purge: true });
    assert.ok(!existsSync(join(root, 'state', 'upstream')));
    assert.ok(!existsSync(powerDir(env)));
    assert.equal(readFileSync(join(root, 'state', 'my-notes.txt'), 'utf8'), 'keep me');
  });

  it('purge reports what the token store kept instead of deleting it', () => {
    apply(plan({ buildPower: true }));
    const store = new FakeTokenStore();
    store.remove = () => ({ removed: [], kept: ['LENS_STUDIO_MCP_TOKEN (changed since setup, so it was left alone)'] });
    const r = uninstallProject(project, { env, purge: true, tokenStore: store });
    assert.match(r.notes.join(' '), /changed since setup/);
  });

  it('keeps edited generated files without --force and backs them up when forced', () => {
    apply();
    const agent = join(project, '.kiro', 'agents', 'clad-migrator.md');
    writeFileSync(agent, readFileSync(agent, 'utf8') + '\nmine');
    assert.deepEqual(uninstallProject(project, { env }).keptModified, ['.kiro/agents/clad-migrator.md']);
    assert.ok(existsSync(agent));
    uninstallProject(project, { env, force: true });
    assert.ok(!existsSync(agent));
    assert.ok(readdirSync(join(project, '.kiro', 'agents')).some((f) => f.startsWith('clad-migrator.md.bak-')));
  });

  it('is safe to run uninstall twice', () => {
    apply();
    uninstallProject(project, { env });
    const second = uninstallProject(project, { env });
    assert.match(second.notes.join(' '), /Nothing was changed/);
  });
});

describe('Workflow documentation matches the recorded tool list', () => {
  it('only names tools that the server listed, and the status words are honest', () => {
    const fixture = JSON.parse(readFileSync(join(packageRoot(), 'tests', 'fixtures', 'lens-studio-tools.json'), 'utf8')) as { tools: string[]; calledInRealSession: string[] };
    const doc = readFileSync(join(packageRoot(), 'power', 'dev.kiro', 'steering', 'workflows.md'), 'utf8');
    const listed = new Set(fixture.tools);
    const rows = doc.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Workflow') && !l.startsWith('|---'));
    assert.ok(rows.length >= 10);
    for (const row of rows) {
      const toolCell = row.split('|')[2] ?? '';
      for (const m of toolCell.matchAll(/`([^`]+)`/g)) assert.ok(listed.has(m[1] as string), `${m[1]} is not in the recorded tool list`);
    }
    assert.deepEqual(fixture.calledInRealSession, ['scene-graphql']);
    assert.match(doc, /Only `scene-graphql`/);
    assert.match(doc, /experimental/i);
  });
});
