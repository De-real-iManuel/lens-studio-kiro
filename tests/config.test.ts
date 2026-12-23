import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { applyGitignore, hasHardcodedSecret, planMcpConfig, removeGitignoreBlock, removeServer, writeMcpConfig } from '../src/config/kiroConfig.js';
import { createTokenStore } from '../src/config/tokenStore.js';
import { backupFile } from '../src/util/fs.js';
import type { RunResult } from '../src/util/proc.js';
import { cleanup, SECRET, tmp } from './helpers.js';

const dirs: string[] = [];
const t = () => {
  const d = tmp();
  dirs.push(d);
  return d;
};
afterEach(() => cleanup(...dirs.splice(0)));

const URL1 = 'http://localhost:50040/mcp';

describe('MCP configuration generation', () => {
  it('creates a config that references the token variable and contains no secret', () => {
    const plan = planMcpConfig(undefined, URL1);
    assert.equal(plan.change, 'create');
    const text = JSON.stringify(plan.next);
    assert.match(text, /\$\{LENS_STUDIO_MCP_TOKEN\}/);
    assert.ok(!text.includes(SECRET));
  });

  it('preserves other servers and unknown keys', () => {
    const existing = { mcpServers: { other: { command: 'x' }, 'lens-studio': { url: 'http://localhost:1/mcp' } }, custom: { keep: true } };
    const plan = planMcpConfig(existing, URL1);
    assert.equal(plan.change, 'update');
    assert.deepEqual(plan.next.mcpServers['other'], { command: 'x' });
    assert.deepEqual(plan.next['custom'], { keep: true });
    assert.equal(plan.next.mcpServers['lens-studio']?.url, URL1);
  });

  it('is idempotent', () => {
    const first = planMcpConfig(undefined, URL1).next;
    assert.equal(planMcpConfig(first, URL1).change, 'unchanged');
  });

  it('adds the server to a config that has none', () => {
    assert.equal(planMcpConfig({ mcpServers: { a: { command: 'x' } } }, URL1).change, 'add');
  });

  it('flags a literal token in an existing entry and recognises references', () => {
    const bad = { mcpServers: { 'lens-studio': { url: URL1, headers: { Authorization: `Bearer ${SECRET}` } } } };
    assert.equal(planMcpConfig(bad, URL1).replacesHardcodedSecret, true);
    assert.equal(hasHardcodedSecret({ headers: { Authorization: 'Bearer ${LENS_STUDIO_MCP_TOKEN}' } }), false);
    assert.equal(hasHardcodedSecret({}), false);
  });

  it('removes only the lens-studio server', () => {
    const dir = t();
    const p = join(dir, 'mcp.json');
    writeMcpConfig(p, { mcpServers: { a: { command: 'x' }, 'lens-studio': { url: URL1 } } });
    assert.equal(removeServer(p), 'removed');
    assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')).mcpServers, { a: { command: 'x' } });
    writeMcpConfig(p, { mcpServers: { 'lens-studio': { url: URL1 } } });
    assert.equal(removeServer(p), 'file-now-empty');
  });
});

describe('.gitignore management', () => {
  it('adds a managed block, keeps user and Lens Studio lines, and is idempotent', () => {
    const dir = t();
    const p = join(dir, '.gitignore');
    writeFileSync(p, 'Cache/**\n# Shipped by Lens Studio\n.mcp.json\n');
    assert.equal(applyGitignore(p), 'updated');
    const once = readFileSync(p, 'utf8');
    assert.match(once, /Cache\/\*\*/);
    assert.match(once, /\.kiro\/settings\/mcp\.json/);
    assert.equal(applyGitignore(p), 'unchanged');
    assert.equal(readFileSync(p, 'utf8'), once);
  });
  it('creates the file when absent and removes only its block', () => {
    const dir = t();
    const p = join(dir, '.gitignore');
    assert.equal(applyGitignore(p), 'created');
    writeFileSync(p, 'mine\n' + readFileSync(p, 'utf8'));
    assert.equal(removeGitignoreBlock(p), true);
    assert.equal(readFileSync(p, 'utf8').trim(), 'mine');
    assert.equal(removeGitignoreBlock(p), false);
  });
  it('preserves CRLF line endings', () => {
    const dir = t();
    const p = join(dir, '.gitignore');
    writeFileSync(p, 'a\r\nb\r\n');
    applyGitignore(p);
    assert.ok(!/[^\r]\n/.test(readFileSync(p, 'utf8')));
  });
});

describe('backups', () => {
  it('copies an existing file and returns nothing for a missing one', () => {
    const dir = t();
    const p = join(dir, 'f.json');
    assert.equal(backupFile(p), undefined);
    writeFileSync(p, 'x');
    const b = backupFile(p);
    assert.ok(b && existsSync(b));
    assert.equal(readFileSync(b, 'utf8'), 'x');
  });
});

describe('token storage', () => {
  it('on Windows passes the token through stdin, never through arguments', () => {
    const calls: Array<{ cmd: string; args: string[]; input?: string }> = [];
    const store = createTokenStore('win32', (cmd, args, opts): RunResult => {
      calls.push({ cmd, args, ...(opts?.input !== undefined ? { input: opts.input } : {}) });
      return { code: 0, stdout: '', stderr: '' };
    });
    const r = store.persist(SECRET);
    assert.equal(r.ok, true);
    assert.equal(calls[0]?.input, SECRET);
    assert.ok(!calls.some((c) => c.args.join(' ').includes(SECRET)));
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('rejects tokens with unsafe characters', () => {
    const store = createTokenStore('win32', () => ({ code: 0, stdout: '', stderr: '' }));
    assert.throws(() => store.persist("a'; Remove-Item *"), /not allowed/);
  });

  it('reports a failed Windows write without leaking the token', () => {
    const store = createTokenStore('win32', () => ({ code: 1, stdout: '', stderr: 'denied' }));
    const r = store.persist(SECRET);
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('on Linux writes 0600 files and can read and remove them', () => {
    const home = t();
    const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state') };
    const store = createTokenStore('linux', () => ({ code: 0, stdout: '', stderr: '' }), env, home);
    assert.equal(store.persist(SECRET).ok, true);
    const tokenFile = join(home, 'state', 'token.env');
    assert.ok(existsSync(tokenFile));
    if (process.platform !== 'win32') assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
    assert.equal(store.read(), SECRET);
    store.remove();
    assert.equal(existsSync(tokenFile), false);
    assert.equal(store.read(), undefined);
  });

  it('on macOS also sets the launchd environment', () => {
    const calls: string[][] = [];
    const home = t();
    const store = createTokenStore('darwin', (cmd, args) => {
      calls.push([cmd, ...args]);
      return { code: 0, stdout: '', stderr: '' };
    }, { LENS_STUDIO_KIRO_HOME: join(home, 's') }, home);
    assert.equal(store.persist(SECRET).ok, true);
    assert.deepEqual(calls[0]?.slice(0, 2), ['launchctl', 'setenv']);
  });
});
