import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { main } from '../src/cli/commands.js';
import { runDoctor, type Check } from '../src/diagnostics/doctor.js';
import { cleanup, FakeTokenStore, makeDeps, makeIo, makeProject, okRunner, SECRET, sharedEnv, tmp } from './helpers.js';

let root: string;
let project: string;
let env: NodeJS.ProcessEnv;
let upstream: string;

beforeEach(async () => {
  root = tmp();
  ({ env, cache: upstream } = sharedEnv());
  project = makeProject(join(root, 'project'));
});
afterEach(() => cleanup(root));

async function installed(): Promise<FakeTokenStore> {
  const d = makeDeps();
  await main(['setup', '--yes', '--no-power', '--upstream-dir', upstream], makeIo(project, env), d.deps);
  return d.store;
}

const status = (checks: Check[], id: string) => checks.find((c) => c.id === id)?.status;

describe('doctor diagnostics', () => {
  it('passes a healthy installation', async () => {
    const store = await installed();
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.deepEqual(checks.filter((c) => c.status === 'fail'), []);
  });

  it('detects that Lens Studio moved to another port', async () => {
    const store = await installed();
    makeProject(project, { port: 59999 });
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'port'), 'fail');
    assert.match(checks.find((c) => c.id === 'port')?.fix ?? '', /setup/);
  });

  it('detects a stale token without revealing either value', async () => {
    const store = await installed();
    makeProject(project, { token: 'a-different-token-9999' });
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'token'), 'fail');
    const text = JSON.stringify(checks);
    assert.ok(!text.includes('a-different-token-9999'));
    assert.ok(!text.includes(SECRET));
  });

  it('detects a missing token variable', async () => {
    await installed();
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: new FakeTokenStore(), probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'token'), 'fail');
  });

  it('detects a literal token committed in the MCP config', async () => {
    const store = await installed();
    const p = join(project, '.kiro', 'settings', 'mcp.json');
    writeFileSync(p, JSON.stringify({ mcpServers: { 'lens-studio': { url: 'http://localhost:50123/mcp', headers: { Authorization: `Bearer ${SECRET}` } } } }));
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'secret'), 'fail');
    assert.ok(!JSON.stringify(checks).includes(SECRET));
  });

  it('reports an unreachable server as a failure, not a pass', async () => {
    const store = await installed();
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'unreachable', message: 'Nothing answered' }) });
    assert.equal(status(checks, 'handshake'), 'fail');
  });

  it('flags an invalid MCP config file', async () => {
    const store = await installed();
    writeFileSync(join(project, '.kiro', 'settings', 'mcp.json'), '{broken');
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'mcp-config'), 'fail');
  });

  it('flags a missing or incomplete upstream cache', async () => {
    const store = await installed();
    const checks = await runDoctor({ projectDir: project, cwd: project, env: { LENS_STUDIO_KIRO_HOME: join(root, 'empty-state') }, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'upstream'), 'fail');
  });

  it('warns about edited managed files and fails on missing ones', async () => {
    const store = await installed();
    const agent = join(project, '.kiro', 'agents', 'clad.md');
    writeFileSync(agent, 'edited');
    let checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'modified'), 'warn');
    cleanup(agent);
    checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'files'), 'fail');
  });

  it('finds the project from the current folder and fails clearly without one', async () => {
    const store = await installed();
    const sub = join(project, 'Assets');
    mkdirSync(sub, { recursive: true });
    let checks = await runDoctor({ cwd: sub, env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'project'), 'pass');
    checks = await runDoctor({ cwd: tmp(), env, runner: okRunner(), tokenStore: store, probe: async () => ({ status: 'ok', message: 'ok' }) });
    assert.equal(status(checks, 'project'), 'fail');
  });

  it('flags an unsupported Node version', async () => {
    const checks = await runDoctor({ projectDir: project, cwd: project, env, runner: okRunner(), tokenStore: new FakeTokenStore(), probe: async () => ({ status: 'ok', message: 'ok' }), nodeVersion: '16.20.0' });
    assert.equal(status(checks, 'node'), 'fail');
  });
});
