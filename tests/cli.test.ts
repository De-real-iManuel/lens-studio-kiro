import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { main } from '../src/cli/commands.js';
import { loadPin, upstreamCacheDir } from '../src/upstream.js';
import { cleanup, everything, makeDeps, makeFakeUpstream, makeIo, makeProject, SECRET, sharedEnv, tmp } from './helpers.js';

let root: string;
let project: string;
let env: NodeJS.ProcessEnv;
let upstream: string;

beforeEach(() => {
  root = tmp();
  ({ env, cache: upstream } = sharedEnv());
  project = makeProject(join(root, 'project'));
});
afterEach(() => cleanup(root));

describe('CLI argument parsing', () => {
  it('prints help and version', async () => {
    const io = makeIo(root, env);
    assert.equal(await main(['--help'], io, makeDeps().deps), 0);
    assert.match(io.lines.join('\n'), /setup[\s\S]*doctor[\s\S]*update[\s\S]*uninstall/);
    assert.match(io.lines.join('\n'), /Not an official Snap, Lens Studio or Kiro product/);
    const v = makeIo(root, env);
    assert.equal(await main(['--version'], v, makeDeps().deps), 0);
    assert.match(v.lines[0] ?? '', /^\d+\.\d+\.\d+/);
  });
  it('rejects unknown commands and options with exit code 2', async () => {
    const a = makeIo(root, env);
    assert.equal(await main(['frobnicate'], a, makeDeps().deps), 2);
    const b = makeIo(root, env);
    assert.equal(await main(['setup', '--nope'], b, makeDeps().deps), 2);
    assert.match(b.errors.join('\n'), /nope/);
  });
  it('help works after a command name', async () => {
    const io = makeIo(root, env);
    assert.equal(await main(['setup', '--help'], io, makeDeps().deps), 0);
  });
  it('fails clearly when no project can be found', async () => {
    const io = makeIo(root, env);
    const empty = join(root, 'empty');
    const io2 = makeIo(tmp(), env);
    void empty;
    assert.equal(await main(['setup', '--yes'], io2, makeDeps().deps), 2);
    assert.match(io2.errors.join('\n'), /No Lens Studio project/);
    void io;
  });
});

describe('setup command', () => {
  const run = (extra: string[], io = makeIo(project, env), d = makeDeps()) => main(['setup', '--no-power', '--upstream-dir', upstream, ...extra], io, d.deps).then((code) => ({ code, io, d }));

  it('dry run changes nothing', async () => {
    const { code, io } = await run(['--dry-run']);
    assert.equal(code, 0);
    assert.ok(!existsSync(join(project, '.kiro')));
    assert.match(io.lines.join('\n'), /Dry run: nothing was changed/);
  });

  it('refuses to change anything without confirmation in a non-interactive terminal', async () => {
    const { code, io } = await run([]);
    assert.equal(code, 2);
    assert.ok(!existsSync(join(project, '.kiro')));
    assert.match(io.errors.join('\n'), /--yes/);
  });

  it('does nothing when the user declines', async () => {
    const { code } = await run([], makeIo(project, env, { interactive: true, answers: [false] }));
    assert.equal(code, 0);
    assert.ok(!existsSync(join(project, '.kiro')));
  });

  it('installs with --yes, reports only what passed, and never prints the token', async () => {
    const { code, io, d } = await run(['--yes']);
    assert.equal(code, 0, everything(io));
    const out = everything(io);
    assert.ok(!out.includes(SECRET));
    assert.match(out, /Lens Studio MCP server answers/);
    assert.match(out, /CLAD upstream verified/);
    assert.match(out, /Installation complete/);
    assert.equal(d.store.value, SECRET);
    assert.equal(d.probes[0]?.url, 'http://localhost:50123/mcp');
    assert.ok(existsSync(upstreamCacheDir(loadPin(), io.env)));
    assert.ok(existsSync(join(project, '.kiro', 'agents', 'clad.md')));
  });

  it('does not claim a connection when the MCP server is not answering', async () => {
    const d = makeDeps({ status: 'unreachable', message: 'Nothing answered at http://localhost:50123/mcp (ECONNREFUSED).' });
    const { code, io } = await run(['--yes'], makeIo(project, env), d);
    assert.equal(code, 0);
    const out = everything(io);
    assert.match(out, /did not answer/);
    assert.match(out, /not verified yet/);
    assert.doesNotMatch(out, /\[\u2713\] Lens Studio MCP server answers/);
  });

  it('is idempotent when run twice', async () => {
    await run(['--yes']);
    const first = readFileSync(join(project, '.kiro', 'settings', 'mcp.json'), 'utf8');
    const { code, io } = await run(['--yes']);
    assert.equal(code, 0, everything(io));
    assert.equal(readFileSync(join(project, '.kiro', 'settings', 'mcp.json'), 'utf8'), first);
    assert.match(io.lines.join('\n'), /keep \(already correct\)/);
  });

  it('follows a new port after Lens Studio restarts', async () => {
    await run(['--yes']);
    makeProject(project, { port: 60999, token: 'newtoken-abcdef' });
    const { code } = await run(['--yes']);
    assert.equal(code, 0);
    assert.match(readFileSync(join(project, '.kiro', 'settings', 'mcp.json'), 'utf8'), /60999/);
  });

  it('accepts a manual endpoint and a token on stdin when Lens Studio wrote no .mcp.json', async () => {
    const bare = makeProject(join(root, 'bare'), { token: null });
    const d = makeDeps();
    const io = makeIo(bare, env, { stdin: 'stdin-token-xyz\n' });
    const code = await main(['setup', '--yes', '--no-power', '--upstream-dir', upstream, '--url', 'http://localhost:7777/mcp', '--token-stdin'], io, d.deps);
    assert.equal(code, 0, everything(io));
    assert.equal(d.store.value, 'stdin-token-xyz');
    assert.match(readFileSync(join(bare, '.kiro', 'settings', 'mcp.json'), 'utf8'), /7777/);
  });

  it('explains how to proceed when there is no endpoint', async () => {
    const bare = makeProject(join(root, 'bare2'), { token: null });
    const io = makeIo(bare, env);
    const code = await main(['setup', '--yes', '--no-power', '--upstream-dir', upstream], io, makeDeps().deps);
    assert.equal(code, 1);
    assert.match(io.errors.join('\n'), /start its MCP server|--url/);
  });

  it('fails before changing anything when the upstream cannot be verified', async () => {
    const io = makeIo(project, env);
    const code = await main(['setup', '--yes', '--upstream-dir', join(root, 'does-not-exist')], io, makeDeps().deps);
    assert.equal(code, 1);
    assert.ok(!existsSync(join(project, '.kiro')));
    assert.match(io.errors.join('\n'), /not usable|stopped before changing anything/);
  });

  it('--no-token leaves the environment alone', async () => {
    const { d } = await run(['--yes', '--no-token']);
    assert.equal(d.store.persisted.length, 0);
  });
});

describe('update and uninstall commands', () => {
  const base = ['--no-power', '--upstream-dir'];
  it('update requires an existing installation', async () => {
    const io = makeIo(project, env);
    assert.equal(await main(['update', ...base, upstream, '--yes'], io, makeDeps().deps), 2);
    assert.match(io.errors.join('\n'), /setup/);
  });

  it('update re-applies and keeps the optional hook', async () => {
    await main(['setup', '--yes', '--with-hook', ...base, upstream], makeIo(project, env), makeDeps().deps);
    const io = makeIo(project, env);
    const code = await main(['update', '--yes', ...base, upstream], io, makeDeps().deps);
    assert.equal(code, 0, everything(io));
    assert.ok(existsSync(join(project, '.kiro', 'hooks', 'lens-studio-liveness.json')));
    assert.match(io.lines.join('\n'), /Update complete/);
  });

  it('uninstall removes the integration', async () => {
    await main(['setup', '--yes', ...base, upstream], makeIo(project, env), makeDeps().deps);
    const io = makeIo(project, env);
    assert.equal(await main(['uninstall', '--yes'], io, makeDeps().deps), 0);
    assert.ok(!existsSync(join(project, '.kiro')));
    assert.equal((await main(['uninstall', '--yes'], makeIo(project, env), makeDeps().deps)), 0);
  });

  it('uninstall refuses without confirmation when not interactive', async () => {
    await main(['setup', '--yes', ...base, upstream], makeIo(project, env), makeDeps().deps);
    assert.equal(await main(['uninstall'], makeIo(project, env), makeDeps().deps), 2);
    assert.ok(existsSync(join(project, '.kiro', 'lens-studio-kiro.json')));
  });
});

describe('doctor command', () => {
  it('fails before setup and passes after, with accurate reasons', async () => {
    const before = makeIo(project, env);
    const d1 = makeDeps();
    assert.equal(await main(['doctor'], before, d1.deps), 1);
    assert.match(before.lines.join('\n'), /Integration installed/);

    await main(['setup', '--yes', '--no-power', '--upstream-dir', upstream], makeIo(project, env), d1.deps);
    const after = makeIo(project, env);
    const code = await main(['doctor'], after, d1.deps);
    assert.equal(code, 0, after.lines.join('\n'));
    assert.ok(!everything(after).includes(SECRET));
  });

  it('--json produces machine-readable output without secrets', async () => {
    const d = makeDeps();
    await main(['setup', '--yes', '--no-power', '--upstream-dir', upstream], makeIo(project, env), d.deps);
    const io = makeIo(project, env);
    await main(['doctor', '--json'], io, d.deps);
    const parsed = JSON.parse(io.lines.join('\n'));
    assert.equal(parsed.ok, true);
    assert.ok(!io.lines.join('\n').includes(SECRET));
  });
});
