import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { ensureUpstream, loadPin, upstreamCacheDir, verifyUpstream } from '../src/upstream.js';
import type { RunResult } from '../src/util/proc.js';
import { cleanup, makeFakeUpstream, okRunner, tmp } from './helpers.js';

const dirs: string[] = [];
const t = () => {
  const d = tmp();
  dirs.push(d);
  return d;
};
afterEach(() => cleanup(...dirs.splice(0)));

describe('upstream pin', () => {
  it('pins an exact commit, a plugin version and the licence', () => {
    const pin = loadPin();
    assert.match(pin.commit, /^[0-9a-f]{40}$/);
    assert.equal(pin.license, 'Apache-2.0');
    assert.ok(pin.expectedSkillCount > 0);
  });
});

describe('upstream verification', () => {
  it('accepts a complete checkout', () => {
    const r = verifyUpstream(makeFakeUpstream(t()), okRunner({ git: { code: 1 } }));
    assert.equal(r.ok, true, r.issues.join('; '));
  });
  it('rejects a missing licence', () => {
    const d = makeFakeUpstream(t());
    rmSync(join(d, 'LICENSE'));
    assert.match(verifyUpstream(d, okRunner()).issues.join(' '), /LICENSE/);
  });
  it('rejects a licence change away from Apache-2.0', () => {
    const d = makeFakeUpstream(t());
    writeFileSync(join(d, 'LICENSE'), 'All rights reserved.');
    assert.match(verifyUpstream(d, okRunner()).issues.join(' '), /no longer the Apache/);
  });
  it('rejects a different plugin version', () => {
    const d = makeFakeUpstream(t());
    const pin = loadPin();
    writeFileSync(join(d, ...pin.plugin.split('/'), '.claude-plugin', 'plugin.json'), JSON.stringify({ name: pin.pluginName, version: '9.9.9' }));
    assert.match(verifyUpstream(d, okRunner()).issues.join(' '), /9\.9\.9/);
  });
  it('rejects a wrong skill count and a mismatched skill name', () => {
    const d = makeFakeUpstream(t());
    const pin = loadPin();
    writeFileSync(join(d, ...pin.plugin.split('/'), 'skills', 'skill-0', 'SKILL.md'), '---\nname: other\n---\n');
    rmSync(join(d, ...pin.plugin.split('/'), 'skills', 'skill-1'), { recursive: true });
    const issues = verifyUpstream(d, okRunner()).issues.join(' ');
    assert.match(issues, /does not match the folder/);
    assert.match(issues, /expected 77/);
  });
  it('rejects a checkout at another commit or with local modifications', () => {
    const d = makeFakeUpstream(t());
    mkdirSync(join(d, '.git'));
    const git = (_cmd: string, args: string[]): RunResult => {
      if (args.includes('rev-parse')) return { code: 0, stdout: 'f'.repeat(40), stderr: '' };
      if (args.includes('status')) return { code: 0, stdout: ' M file', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    };
    const issues = verifyUpstream(d, git).issues.join(' ');
    assert.match(issues, /pinned commit/);
    assert.match(issues, /local modifications/);
    const clean = (_cmd: string, args: string[]): RunResult =>
      args.includes('rev-parse') ? { code: 0, stdout: loadPin().commit, stderr: '' } : { code: 0, stdout: '', stderr: '' };
    assert.equal(verifyUpstream(d, clean).ok, true);
  });
  it('reports a missing checkout', () => {
    assert.match(verifyUpstream(join(t(), 'nope'), okRunner()).issues[0] ?? '', /not found/);
  });
});

describe('upstream download', () => {
  it('fetches exactly the pinned commit with git and reports failures actionably', () => {
    const home = t();
    const calls: string[][] = [];
    const env = { LENS_STUDIO_KIRO_HOME: home };
    const res = ensureUpstream({
      env,
      runner: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(res.fetched, true);
    assert.equal(res.checkout, upstreamCacheDir(loadPin(), env));
    const joined = calls.map((c) => c.join(' ')).join('\n');
    assert.match(joined, new RegExp(`fetch --quiet --depth 1 origin ${loadPin().commit}`));
    assert.match(joined, /checkout --quiet FETCH_HEAD/);

    assert.throws(
      () => ensureUpstream({ env: { LENS_STUDIO_KIRO_HOME: t() }, runner: (_c, a) => (a.includes('fetch') ? { code: 128, stdout: '', stderr: 'fatal: unable to access' } : { code: 0, stdout: '', stderr: '' }) }),
      /Check your network connection/,
    );
    assert.throws(() => ensureUpstream({ env: { LENS_STUDIO_KIRO_HOME: t() }, runner: () => ({ code: 1, stdout: '', stderr: '' }) }), /git is required/);
  });
});
