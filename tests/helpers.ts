import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Io } from '../src/cli/io.js';
import type { PersistOptions, RemoveResult, TokenStore } from '../src/config/tokenStore.js';
import type { Deps } from '../src/cli/commands.js';
import type { ProbeResult } from '../src/detection/mcp.js';
import { loadPin, upstreamCacheDir } from '../src/upstream.js';
import type { Runner, RunResult } from '../src/util/proc.js';

export function tmp(prefix = 'lsk-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanup(...dirs: string[]): void {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

let shared: { env: NodeJS.ProcessEnv; cache: string } | undefined;

/**
 * One state directory with a fake upstream cache per test file. Building 77 skill folders is slow on Windows,
 * so tests that only read the cache share it. Tests that delete the cache must use their own environment.
 */
export function sharedEnv(): { env: NodeJS.ProcessEnv; cache: string } {
  if (!shared) {
    const home = tmp('lsk-shared-');
    const env = { LENS_STUDIO_KIRO_HOME: join(home, 'state') };
    const cache = makeFakeUpstream(upstreamCacheDir(loadPin(), env));
    shared = { env, cache };
    process.on('exit', () => cleanup(home));
  }
  return shared;
}

export const SECRET = 'tok_SECRET_value-1234567890abcdef';

/** Create a Lens Studio project folder like the one Lens Studio generates. */
export function makeProject(dir: string, opts: { port?: number; token?: string | null; name?: string } = {}): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${opts.name ?? 'demo'}.esproj`), '{}');
  if (opts.token !== null) {
    const entry = {
      type: 'http',
      url: `http://localhost:${opts.port ?? 50123}/mcp`,
      headers: { Authorization: `Bearer ${opts.token ?? SECRET}` },
    };
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { 'lens-studio': entry } }, null, 2));
  }
  return dir;
}

/** A fake upstream checkout that satisfies the pin (name, version, skill count, license). */
export function makeFakeUpstream(dir: string): string {
  const pin = loadPin();
  mkdirSync(join(dir, ...pin.plugin.split('/'), '.claude-plugin'), { recursive: true });
  writeFileSync(join(dir, 'LICENSE'), 'Copyright 2026 Specs Inc.\n\n Apache License\n Version 2.0\n');
  const root = join(dir, ...pin.plugin.split('/'));
  writeFileSync(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: pin.pluginName, version: pin.pluginVersion }));
  for (let i = 0; i < pin.expectedSkillCount; i++) {
    const name = `skill-${i}`;
    mkdirSync(join(root, 'skills', name), { recursive: true });
    writeFileSync(join(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: test\n---\nbody\n`);
  }
  mkdirSync(join(root, 'references'), { recursive: true });
  writeFileSync(join(root, 'references', 'r.md'), 'ref');
  mkdirSync(join(root, 'agents'), { recursive: true });
  writeFileSync(join(root, 'agents', 'specs-experience-builder.md'), 'agent');
  return dir;
}

export interface CapturedIo extends Io {
  lines: string[];
  errors: string[];
  answers: boolean[];
  stdin: string;
}

export function makeIo(cwd: string, env: NodeJS.ProcessEnv, opts: { interactive?: boolean; answers?: boolean[]; stdin?: string } = {}): CapturedIo {
  const io: CapturedIo = {
    lines: [],
    errors: [],
    answers: opts.answers ?? [],
    stdin: opts.stdin ?? '',
    interactive: opts.interactive ?? false,
    cwd,
    env: { NO_COLOR: '1', LSK_UNICODE: '1', ...env },
    out: (l) => void io.lines.push(l),
    err: (l) => void io.errors.push(l),
    confirm: async () => io.answers.shift() ?? false,
    readStdin: async () => io.stdin,
  };
  return io;
}

export class FakeTokenStore implements TokenStore {
  value: string | undefined;
  persisted: string[] = [];
  removed = false;
  persistOptions: PersistOptions[] = [];
  persist(token: string, opts: PersistOptions = {}) {
    this.value = token;
    this.persisted.push('x');
    this.persistOptions.push(opts);
    return { ok: true, where: 'fake store', note: 'Restart Kiro.' };
  }
  read() {
    return this.value;
  }
  remove(): RemoveResult {
    this.value = undefined;
    this.removed = true;
    return { removed: ['fake store'], kept: [] };
  }
  describe() {
    return 'fake store';
  }
}

export function okRunner(overrides: Record<string, Partial<RunResult>> = {}): Runner {
  return (cmd, args) => {
    const key = `${cmd} ${args[0] ?? ''}`.trim();
    const hit = overrides[key] ?? overrides[cmd];
    return { code: 0, stdout: '', stderr: '', ...hit };
  };
}

export function makeDeps(probe: ProbeResult = { status: 'ok', message: 'ok', serverName: 'Lens Studio', serverVersion: '5.26' }, runner: Runner = okRunner()): { deps: Deps; store: FakeTokenStore; probes: Array<{ url: string; token: string | undefined }> } {
  const store = new FakeTokenStore();
  const probes: Array<{ url: string; token: string | undefined }> = [];
  return {
    store,
    probes,
    deps: {
      tokenStore: store,
      runner,
      probe: async (url, token) => {
        probes.push({ url, token });
        return probe;
      },
    },
  };
}

export function everything(io: { lines: string[]; errors: string[] }): string {
  return [...io.lines, ...io.errors].join('\n');
}
