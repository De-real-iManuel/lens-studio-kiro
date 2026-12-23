import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { detectKiro, detectLensStudio, findProject } from '../src/detection/environment.js';
import { readProjectCredentials, redactUrl, tokenFromAuthorization } from '../src/detection/mcp.js';
import { platformName } from '../src/platform.js';
import { cleanup, makeProject, okRunner, SECRET, tmp } from './helpers.js';

const dirs: string[] = [];
const t = () => {
  const d = tmp();
  dirs.push(d);
  return d;
};
afterEach(() => cleanup(...dirs.splice(0)));

describe('platform detection', () => {
  it('maps node platform names', () => {
    assert.equal(platformName('win32'), 'win32');
    assert.equal(platformName('darwin'), 'darwin');
    assert.equal(platformName('linux'), 'linux');
    assert.equal(platformName('freebsd'), 'linux');
  });
});

describe('Kiro detection', () => {
  it('finds the kiro command', () => {
    assert.equal(detectKiro({}, okRunner(), 'linux').found, true);
  });
  it('reports not found when nothing is installed', () => {
    const r = detectKiro({ LOCALAPPDATA: t() }, okRunner({ where: { code: 1 }, which: { code: 1 } }), 'win32');
    assert.equal(r.found, false);
  });
  it('finds the Windows install location', () => {
    const local = t();
    mkdirSync(join(local, 'Programs', 'Kiro'), { recursive: true });
    writeFileSync(join(local, 'Programs', 'Kiro', 'Kiro.exe'), '');
    const r = detectKiro({ LOCALAPPDATA: local }, okRunner({ where: { code: 1 } }), 'win32');
    assert.equal(r.found, true);
  });
});

describe('Lens Studio detection', () => {
  it('uses the live instance record in the project folder', () => {
    const dir = makeProject(join(t(), 'p'));
    const exe = join(dir, 'LensStudio.exe');
    writeFileSync(exe, '');
    writeFileSync(join(dir, 'ls-live-instance.json'), JSON.stringify({ executablePath: exe, studioVersion: '5.26.0' }));
    const r = detectLensStudio(dir, {}, 'win32');
    assert.equal(r.found, true);
    assert.equal(r.path, exe);
    assert.match(r.detail ?? '', /5\.26/);
  });
  it('says so when Lens Studio is missing', () => {
    assert.equal(detectLensStudio(undefined, { ProgramFiles: t() }, 'win32').found, false);
  });
});

describe('project discovery', () => {
  it('finds a project in the current folder', () => {
    const dir = makeProject(join(t(), 'p'));
    const r = findProject(dir);
    assert.equal(r.kind, 'found');
  });
  it('finds a single project in a subfolder', () => {
    const root = t();
    makeProject(join(root, 'lens'));
    const r = findProject(root);
    assert.equal(r.kind === 'found' && r.project.dir, join(root, 'lens'));
  });
  it('does not guess between several projects', () => {
    const root = t();
    makeProject(join(root, 'a'), { name: 'a' });
    makeProject(join(root, 'b'), { name: 'b' });
    assert.equal(findProject(root).kind, 'ambiguous');
  });
  it('finds a project in a parent folder', () => {
    const root = makeProject(join(t(), 'p'));
    const sub = join(root, 'Assets', 'Scripts');
    mkdirSync(sub, { recursive: true });
    const r = findProject(sub);
    assert.equal(r.kind === 'found' && r.project.dir, root);
  });
  it('reports none', () => {
    assert.equal(findProject(t()).kind, 'none');
  });
});

describe('endpoint and token discovery', () => {
  it('reads a dynamic port and the token from .mcp.json', () => {
    const dir = makeProject(join(t(), 'p'), { port: 61234 });
    const c = readProjectCredentials(dir);
    assert.equal(c?.url, 'http://localhost:61234/mcp');
    assert.equal(c?.token, SECRET);
  });
  it('returns undefined without .mcp.json or on invalid JSON', () => {
    const dir = makeProject(join(t(), 'p'), { token: null });
    assert.equal(readProjectCredentials(dir), undefined);
    writeFileSync(join(dir, '.mcp.json'), '{not json');
    assert.equal(readProjectCredentials(dir), undefined);
  });
  it('parses bearer headers', () => {
    assert.equal(tokenFromAuthorization('Bearer abc'), 'abc');
    assert.equal(tokenFromAuthorization('bearer  abc '), 'abc');
    assert.equal(tokenFromAuthorization('Basic abc'), undefined);
    assert.equal(tokenFromAuthorization(5), undefined);
  });
  it('redacts credentials, query strings and fragments from URLs', () => {
    assert.equal(redactUrl('http://user:pw@localhost:50040/mcp?token=abc#x'), 'http://localhost:50040/mcp');
    assert.equal(redactUrl('nonsense'), '<invalid url>');
  });
});
