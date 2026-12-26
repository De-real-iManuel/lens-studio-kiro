import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hasHardcodedSecret, mcpConfigPath, readMcpConfig } from '../config/kiroConfig.js';
import { readManifest } from '../config/manifest.js';
import type { TokenStore } from '../config/tokenStore.js';
import { detectKiro, detectLensStudio, findProject } from '../detection/environment.js';
import { probeMcp, readProjectCredentials, redactUrl, type ProbeResult } from '../detection/mcp.js';
import { powerDir, packageVersion } from '../installer/power.js';
import { MCP_SERVER_NAME, TOKEN_ENV } from '../platform.js';
import { loadPin, upstreamCacheDir, verifyUpstream } from '../upstream.js';
import { fileSha256, sha256 } from '../util/fs.js';
import { run, type Runner } from '../util/proc.js';

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'skip';

export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  detail?: string;
  fix?: string;
}

export interface DoctorOptions {
  /** Project folder. When omitted, it is discovered from `cwd`. */
  projectDir?: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  runner?: Runner;
  tokenStore: TokenStore;
  probe?: (url: string, token: string | undefined) => Promise<ProbeResult>;
  /** Do not contact Lens Studio. The live handshake check is reported as skipped. */
  offline?: boolean;
  nodeVersion?: string;
}

function meetsNode(v: string, min: [number, number]): boolean {
  const [maj = 0, mnr = 0] = v.replace(/^v/, '').split('.').map(Number);
  return maj > min[0] || (maj === min[0] && mnr >= min[1]);
}

export async function runDoctor(opts: DoctorOptions): Promise<Check[]> {
  const env = opts.env ?? process.env;
  const runner = opts.runner ?? run;
  const probe = opts.probe ?? ((u, t) => probeMcp(u, t, { clientVersion: packageVersion() }));
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const pin = loadPin();

  const nodeV = opts.nodeVersion ?? process.versions.node;
  add({ id: 'node', label: 'Node.js >= 18.17', status: meetsNode(nodeV, [18, 17]) ? 'pass' : 'fail', detail: `v${nodeV}`, fix: 'Install a current Node.js LTS.' });

  const gitOk = runner('git', ['--version']).code === 0;
  add({ id: 'git', label: 'git available (needed to download CLAD)', status: gitOk ? 'pass' : 'warn', fix: gitOk ? undefined : 'Install git, or use --upstream-dir with an existing checkout.' });

  const kiro = detectKiro(env, runner);
  add({ id: 'kiro', label: 'Kiro detected', status: kiro.found ? 'pass' : 'warn', detail: kiro.path ?? kiro.detail, fix: kiro.found ? undefined : 'Install Kiro from https://kiro.dev. Detection can miss custom install locations.' });

  // Project
  let projectDir = opts.projectDir;
  if (!projectDir) {
    const found = findProject(opts.cwd);
    if (found.kind === 'found') projectDir = found.project.dir;
    else
      add({
        id: 'project',
        label: 'Lens Studio project found',
        status: 'fail',
        detail: found.kind === 'ambiguous' ? `several projects: ${found.candidates.map((c) => c.dir).join(', ')}` : 'no .esproj file in or near the current folder',
        fix: 'Run this from the project folder, or pass --project <folder>.',
      });
  }
  if (!projectDir) return checks;
  add({ id: 'project', label: 'Lens Studio project found', status: 'pass', detail: projectDir });

  const ls = detectLensStudio(projectDir, env);
  add({ id: 'lensstudio', label: 'Lens Studio detected', status: ls.found ? 'pass' : 'warn', detail: [ls.path, ls.detail].filter(Boolean).join(' '), fix: ls.found ? undefined : 'Install Lens Studio 5.25 or later.' });

  const creds = readProjectCredentials(projectDir);
  add({
    id: 'credentials',
    label: 'Lens Studio has generated an MCP endpoint for this project',
    status: creds ? 'pass' : 'warn',
    detail: creds ? redactUrl(creds.url) : undefined,
    fix: creds ? undefined : 'Open the project in Lens Studio and start its MCP server (AI Assistant > MCP). It writes .mcp.json into the project folder.',
  });

  // Installation
  let manifest;
  try {
    manifest = readManifest(projectDir);
  } catch (e) {
    add({ id: 'installed', label: 'Integration installed', status: 'fail', detail: (e as Error).message, fix: 'Re-run `npx lens-studio-kiro setup`.' });
  }
  if (!manifest) {
    if (!checks.some((c) => c.id === 'installed')) add({ id: 'installed', label: 'Integration installed', status: 'fail', fix: 'Run `npx lens-studio-kiro setup`.' });
  } else {
    if (manifest.status === 'installing') {
      add({ id: 'installed', label: 'Integration installed', status: 'fail', detail: 'a previous setup did not finish', fix: 'Run `npx lens-studio-kiro setup` again; it repairs a partial installation.' });
    } else {
      add({ id: 'installed', label: 'Integration installed', status: 'pass', detail: `lens-studio-kiro ${manifest.version}, CLAD ${manifest.upstream.pluginVersion} (${manifest.upstream.commit.slice(0, 10)})` });
    }
    if (manifest.upstream.commit !== pin.commit) {
      add({ id: 'stale', label: 'Installed CLAD pin matches this version of lens-studio-kiro', status: 'warn', detail: `installed ${manifest.upstream.commit.slice(0, 10)}, current ${pin.commit.slice(0, 10)}`, fix: 'Run `npx lens-studio-kiro update`.' });
    }
  }

  // Kiro MCP config
  let configured: { url: string } | undefined;
  const mcpPath = mcpConfigPath(projectDir);
  try {
    const cfg = readMcpConfig(mcpPath);
    const entry = cfg?.mcpServers[MCP_SERVER_NAME];
    if (!entry || typeof entry.url !== 'string') {
      add({ id: 'mcp-config', label: 'Kiro MCP config has a lens-studio server', status: 'fail', detail: cfg ? 'no lens-studio entry' : 'file not found', fix: 'Run `npx lens-studio-kiro setup`.' });
    } else {
      configured = { url: entry.url };
      add({ id: 'mcp-config', label: 'Kiro MCP config has a lens-studio server', status: 'pass', detail: redactUrl(entry.url) });
      if (hasHardcodedSecret(entry)) {
        add({ id: 'secret', label: 'No token stored in the MCP config', status: 'fail', detail: 'a literal bearer token is in .kiro/settings/mcp.json', fix: 'Run `npx lens-studio-kiro setup` to replace it with ${' + TOKEN_ENV + '}, then rotate the token by restarting Lens Studio MCP.' });
      } else if (entry.headers?.['Authorization'] !== undefined && !/\$\{LENS_STUDIO_MCP_TOKEN\}/.test(entry.headers['Authorization'])) {
        add({ id: 'secret', label: 'MCP config uses the token environment variable', status: 'warn', detail: 'Authorization header does not reference ${' + TOKEN_ENV + '}' });
      } else {
        add({ id: 'secret', label: 'No token stored in the MCP config', status: 'pass' });
      }
      if (creds && creds.url !== entry.url) {
        add({ id: 'port', label: 'Kiro config points at the endpoint Lens Studio currently uses', status: 'fail', detail: `Kiro: ${redactUrl(entry.url)}, Lens Studio: ${redactUrl(creds.url)}`, fix: 'Lens Studio picked a new port. Re-run `npx lens-studio-kiro setup`.' });
      } else if (creds) {
        add({ id: 'port', label: 'Kiro config points at the endpoint Lens Studio currently uses', status: 'pass' });
      }
    }
  } catch (e) {
    add({ id: 'mcp-config', label: 'Kiro MCP config is valid JSON', status: 'fail', detail: (e as Error).message, fix: 'Fix or remove the file, then re-run setup. Backups are kept as *.bak-*.' });
  }

  // Token
  const stored = env[TOKEN_ENV] ?? opts.tokenStore.read();
  if (!stored) {
    add({ id: 'token', label: `${TOKEN_ENV} is available`, status: 'fail', fix: 'Run `npx lens-studio-kiro setup` with Lens Studio running, then restart Kiro.' });
  } else if (creds?.token && sha256(stored) !== sha256(creds.token)) {
    add({ id: 'token', label: 'Stored token matches the one Lens Studio currently issues', status: 'fail', detail: 'tokens differ (values are not shown)', fix: 'Re-run `npx lens-studio-kiro setup`, then restart Kiro.' });
  } else {
    add({ id: 'token', label: creds?.token ? 'Stored token matches the one Lens Studio currently issues' : `${TOKEN_ENV} is available`, status: 'pass' });
  }

  // Live handshake with what Kiro would use
  const url = configured?.url ?? creds?.url;
  if (!url) {
    add({ id: 'handshake', label: 'Lens Studio MCP server answers', status: 'skip', detail: 'no endpoint known' });
  } else if (opts.offline) {
    add({ id: 'handshake', label: 'Lens Studio MCP server answers', status: 'skip', detail: 'skipped with --offline: nothing was sent to Lens Studio' });
  } else {
    const r = await probe(url, stored ?? creds?.token);
    add({
      id: 'handshake',
      label: 'Lens Studio MCP server answers an initialize handshake',
      status: r.status === 'ok' ? 'pass' : 'fail',
      detail: r.status === 'ok' ? [r.serverName, r.serverVersion].filter(Boolean).join(' ') || r.message : r.message,
    });
  }

  // CLAD
  const checkout = upstreamCacheDir(pin, env);
  const up = verifyUpstream(checkout, runner, pin);
  add({
    id: 'upstream',
    label: 'CLAD upstream cached, pinned and complete',
    status: up.ok ? 'pass' : 'fail',
    detail: up.ok ? `${up.skillCount} skills, plugin ${up.pluginVersion}` : up.issues.join(' '),
    fix: up.ok ? undefined : 'Run `npx lens-studio-kiro setup` (or `update`).',
  });

  if (manifest) {
    const modified: string[] = [];
    const missing: string[] = [];
    for (const f of manifest.files) {
      const h = fileSha256(join(projectDir, ...f.path.split('/')));
      if (h === undefined) missing.push(f.path);
      else if (h !== f.sha256) modified.push(f.path);
    }
    add({ id: 'files', label: 'Agents and hooks present', status: missing.length ? 'fail' : 'pass', detail: missing.length ? `missing: ${missing.join(', ')}` : `${manifest.files.length} files`, fix: missing.length ? 'Run `npx lens-studio-kiro setup`.' : undefined });
    if (modified.length) add({ id: 'modified', label: 'Managed files unmodified', status: 'warn', detail: `edited: ${modified.join(', ')}`, fix: 'Setup will back up and overwrite them. Keep edits in separate files.' });
  }
  add({ id: 'power', label: 'Kiro Power built (optional)', status: existsSync(join(powerDir(env), 'plugin.json')) ? 'pass' : 'warn', detail: powerDir(env), fix: 'Run `npx lens-studio-kiro setup`. Importing it in Kiro is a manual step in the Powers panel.' });
  return checks;
}

export function summarize(checks: Check[]): { ok: boolean; failed: number; warned: number } {
  const failed = checks.filter((c) => c.status === 'fail').length;
  const warned = checks.filter((c) => c.status === 'warn').length;
  return { ok: failed === 0, failed, warned };
}
