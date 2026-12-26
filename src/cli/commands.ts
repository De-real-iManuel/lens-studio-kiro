import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readManifest } from '../config/manifest.js';
import { TokenError, normalizeToken, redactSecrets } from '../config/token.js';
import { createTokenStore, LAUNCHD_EXPOSURE, type TokenStore } from '../config/tokenStore.js';
import { detectKiro, detectLensStudio, findProject } from '../detection/environment.js';
import { probeMcp, readProjectCredentials, redactUrl, type ProbeResult } from '../detection/mcp.js';
import { runDoctor, summarize, type Check } from '../diagnostics/doctor.js';
import { InstallError, applyInstall, describePlan, planInstall, verifyInstall } from '../installer/install.js';
import { packageVersion } from '../installer/power.js';
import { uninstallProject } from '../installer/uninstall.js';
import { TOKEN_ENV, platformName } from '../platform.js';
import { markStateDir } from '../state.js';
import { ensureUpstream, loadPin, upstreamCacheDir, verifyUpstream } from '../upstream.js';
import { isDirectory } from '../util/fs.js';
import { run, type Runner } from '../util/proc.js';
import { mark, paint, type Io } from './io.js';

export class UsageError extends Error {}

export interface Deps {
  tokenStore: TokenStore;
  runner: Runner;
  probe: (url: string, token: string | undefined) => Promise<ProbeResult>;
}

export function defaultDeps(): Deps {
  return {
    tokenStore: createTokenStore(),
    runner: run,
    probe: (u, t) => probeMcp(u, t, { clientVersion: packageVersion() }),
  };
}

export const HELP = `Lens Studio for Kiro ${'{VERSION}'}
Independent community integration. Not an official Snap, Lens Studio or Kiro product.

Usage: lens-studio-kiro <command> [options]

Commands:
  setup       Connect Kiro to Lens Studio's MCP server and install the CLAD skills and agents
  doctor      Check the installation and the live Lens Studio connection
  update      Re-apply the installation for this version's pinned CLAD (--check only compares versions)
  uninstall   Remove what setup installed from a project

Contacting Lens Studio: setup and doctor perform one MCP initialize handshake with the Lens Studio endpoint
(no scene data is read or changed). Use --offline to skip it. Nothing else is sent to Lens Studio.

Common options:
  --project <dir>   Lens Studio project folder (default: found from the current folder)
  -h, --help        Show help
  -v, --version     Show the version

setup / update options:
  --url <url>           Use this MCP endpoint instead of the one Lens Studio wrote to .mcp.json
  --token-stdin         Read the bearer token from standard input (never pass tokens as arguments)
  --upstream-dir <dir>  Seed the CLAD cache from an existing checkout of the pinned commit (offline use)
  --with-hook           Install the experimental Lens Studio liveness hook
  --no-power            Do not build the Kiro Power
  --no-token            Do not store the token in your user environment
  --launchd             macOS: also set the token with launchctl (${'{LAUNCHD}'})
  --offline             Do not contact the Lens Studio MCP endpoint
  --dry-run             Show what would change and stop
  -y, --yes             Apply without asking

doctor options:   --json, --offline
update options:   --check
uninstall options: --force (also remove files you edited), --purge (also remove the stored token, shared CLAD cache and Power), -y

Docs: https://github.com/De-real-iManuel/lens-studio-kiro#readme
`;

function parse<T extends Record<string, { type: 'string' | 'boolean'; short?: string }>>(argv: string[], options: T) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: false, strict: true }).values as Record<string, string | boolean | undefined>;
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

function resolveProject(io: Io, flag: string | undefined): string {
  if (flag) {
    const dir = resolve(io.cwd, flag);
    if (!isDirectory(dir)) throw new UsageError(`Project folder not found: ${dir}`);
    const found = findProject(dir);
    if (found.kind === 'found' && resolve(found.project.dir) === dir) return dir;
    throw new UsageError(`No .esproj file in ${dir}. Pass the folder that contains your Lens Studio project file.`);
  }
  const found = findProject(io.cwd);
  if (found.kind === 'found') return found.project.dir;
  if (found.kind === 'ambiguous') {
    throw new UsageError(`Several Lens Studio projects found:\n  ${found.candidates.map((c) => c.dir).join('\n  ')}\nChoose one with --project <folder>.`);
  }
  throw new UsageError('No Lens Studio project (.esproj) found in or near the current folder. Run this from your project folder or pass --project <folder>.');
}

/** Wrap output so that a known secret, or anything shaped like a bearer credential, can never be printed. */
function redactingIo(io: Io, secret: () => string | undefined): Io {
  return { ...io, out: (l) => io.out(redactSecrets(l, [secret()])), err: (l) => io.err(redactSecrets(l, [secret()])) };
}

function line(io: Io, status: 'pass' | 'fail' | 'warn' | 'skip', text: string, detail?: string): void {
  io.out(`${mark[status](io.env)} ${text}${detail ? paint(io.env, 90, ` (${detail})`) : ''}`);
}

/** Make sure the pinned CLAD checkout is in the cache and verified. Throws with the reasons if it is not usable. */
function prepareUpstream(io: Io, deps: Deps, upstreamDir: string | undefined): string {
  const pin = loadPin();
  const cache = upstreamCacheDir(pin, io.env);
  if (upstreamDir) {
    const src = resolve(io.cwd, upstreamDir);
    const report = verifyUpstream(src, deps.runner, pin);
    if (!report.ok) throw new Error(`--upstream-dir is not usable: ${report.issues.join(' ')}`);
    if (!existsSync(cache) && resolve(src) !== resolve(cache)) {
      markStateDir(io.env);
      cpSync(src, cache, { recursive: true });
    }
  } else {
    ensureUpstream({ env: io.env, runner: deps.runner, log: (m) => io.out(m) });
  }
  const report = verifyUpstream(cache, deps.runner, pin);
  if (!report.ok) throw new Error(`CLAD upstream failed verification: ${report.issues.join(' ')}`);
  return cache;
}

function describeToken(deps: Deps, launchd: boolean): string {
  const where = deps.tokenStore.describe({ launchd });
  const lines = [`store the bearer token for Kiro in: ${where}`];
  if (platformName() === 'darwin' && launchd) lines.push(`(launchd option: ${LAUNCHD_EXPOSURE})`);
  return lines.join(' ');
}

export async function setupCommand(argv: string[], io: Io, deps: Deps, mode: 'setup' | 'update' = 'setup'): Promise<number> {
  const v = parse(argv, {
    project: { type: 'string' },
    url: { type: 'string' },
    'token-stdin': { type: 'boolean' },
    'upstream-dir': { type: 'string' },
    'with-hook': { type: 'boolean' },
    'no-power': { type: 'boolean' },
    'no-token': { type: 'boolean' },
    launchd: { type: 'boolean' },
    offline: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    check: { type: 'boolean' },
  });
  let tokenForRedaction: string | undefined;
  const rio = redactingIo(io, () => tokenForRedaction);
  const pin = loadPin();
  rio.out(`Lens Studio for Kiro ${packageVersion()}`);
  rio.out(paint(io.env, 90, 'Independent community integration, not an official Snap, Lens Studio or Kiro product.'));
  rio.out('');

  const projectDir = resolveProject(io, v['project'] as string | undefined);
  const manifest = readManifest(projectDir);

  if (mode === 'update' && v['check']) return updateCheck(rio, deps, manifest?.upstream.commit);
  if (mode === 'update' && !manifest) throw new UsageError('This project has no lens-studio-kiro installation to update. Run `lens-studio-kiro setup` first.');

  rio.out('Checking your environment...');
  let failed = false;
  line(rio, 'pass', `Node.js ${process.versions.node}`);
  const gitOk = deps.runner('git', ['--version']).code === 0;
  line(rio, gitOk ? 'pass' : v['upstream-dir'] ? 'skip' : 'fail', 'git available');
  if (!gitOk && !v['upstream-dir']) failed = true;
  const kiro = detectKiro(io.env, deps.runner);
  line(rio, kiro.found ? 'pass' : 'warn', kiro.found ? 'Kiro detected' : 'Kiro not detected (it may be installed in a custom location)', kiro.path ?? kiro.detail);
  const ls = detectLensStudio(projectDir, io.env);
  line(rio, ls.found ? 'pass' : 'warn', ls.found ? 'Lens Studio detected' : 'Lens Studio not detected', [ls.path, ls.detail].filter(Boolean).join(' '));
  line(rio, 'pass', 'Lens Studio project found', projectDir);

  const creds = readProjectCredentials(projectDir);
  const url = (v['url'] as string | undefined) ?? creds?.url;
  if (!url) {
    line(rio, 'fail', 'Lens Studio MCP endpoint not found');
    rio.err('Open the project in Lens Studio and start its MCP server (it writes .mcp.json into the project folder), or pass --url <endpoint>.');
    return 1;
  }
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('not http');
  } catch {
    throw new UsageError(`Not a valid http(s) URL: ${redactUrl(url)}`);
  }
  line(rio, 'pass', 'Lens Studio MCP endpoint found', redactUrl(url));

  let rawToken: string | undefined;
  if (v['token-stdin']) rawToken = (await io.readStdin()) || undefined;
  rawToken ??= creds?.token ?? io.env[TOKEN_ENV];
  let token: string | undefined;
  if (rawToken !== undefined) {
    tokenForRedaction = rawToken.trim();
    try {
      token = normalizeToken(rawToken);
      tokenForRedaction = token;
    } catch (e) {
      line(rio, 'fail', 'Authentication available');
      rio.err(`${(e as TokenError).message} Nothing was changed.`);
      return 1;
    }
  }
  line(rio, token ? 'pass' : 'warn', token ? 'Authentication available' : 'No bearer token found; the connection may be rejected', token ? undefined : `expected in ${projectDir}/.mcp.json or ${TOKEN_ENV}`);

  let probe: ProbeResult | undefined;
  if (v['offline']) {
    line(rio, 'skip', 'Lens Studio MCP server not contacted (--offline)');
  } else {
    rio.out(paint(io.env, 90, `Contacting the Lens Studio MCP endpoint ${redactUrl(url)} (one initialize handshake; no scene data is read or changed)...`));
    probe = await deps.probe(url, token);
    line(rio, probe.status === 'ok' ? 'pass' : 'warn', probe.status === 'ok' ? 'Lens Studio MCP server answers' : 'Lens Studio MCP server did not answer', probe.status === 'ok' ? [probe.serverName, probe.serverVersion].filter(Boolean).join(' ') : probe.message);
  }

  const dry = !!v['dry-run'];
  let checkout = upstreamCacheDir(pin, io.env);
  if (dry) {
    line(rio, 'skip', 'CLAD upstream not downloaded (dry run)', `pinned ${pin.commit.slice(0, 10)}`);
  } else {
    try {
      checkout = prepareUpstream(rio, deps, v['upstream-dir'] as string | undefined);
      line(rio, 'pass', 'CLAD upstream verified', `${pin.pluginName} ${pin.pluginVersion}, ${pin.commit.slice(0, 10)}, ${pin.license}`);
    } catch (e) {
      line(rio, 'fail', 'CLAD upstream verified');
      rio.err((e as Error).message);
      failed = true;
    }
  }
  if (failed) {
    rio.err('\nSetup stopped before changing anything.');
    return 1;
  }

  const launchd = !!v['launchd'];
  if (launchd && platformName() !== 'darwin') rio.out(paint(io.env, 33, '--launchd only applies to macOS and is ignored here.'));
  const withHook = !!v['with-hook'] || (manifest?.files.some((f) => f.path.startsWith('.kiro/hooks/')) ?? false);
  const plan = planInstall({ projectDir, url, withHook, persistToken: !v['no-token'] && !!token, buildPower: !v['no-power'], tokenOptions: { launchd }, env: io.env });

  rio.out('\nThis will:');
  for (const l of describePlan(plan, describeToken(deps, launchd))) rio.out(`  - ${l}`);
  rio.out('The Lens Studio scene and project assets are never modified.');
  if (dry) {
    rio.out('\nDry run: nothing was changed.');
    return 0;
  }
  if (!v['yes']) {
    if (!io.interactive) {
      rio.err('\nNot applying: no terminal to confirm in. Re-run with --yes to apply, or --dry-run to preview.');
      return 2;
    }
    if (!(await io.confirm('\nApply these changes?'))) {
      rio.out('Cancelled. Nothing was changed.');
      return 0;
    }
  }

  rio.out('\nInstalling...');
  let applied;
  try {
    applied = applyInstall({ plan, checkout, ...(token ? { token } : {}), tokenStore: deps.tokenStore, env: io.env });
  } catch (e) {
    if (e instanceof InstallError) {
      rio.err(`\n${e.message}`);
      return 1;
    }
    throw e;
  }
  const items = verifyInstall(plan, checkout);
  for (const i of items) line(rio, i.ok ? 'pass' : 'fail', i.name, i.detail);
  if (plan.persistToken) line(rio, applied.tokenStored ? 'pass' : 'warn', applied.tokenStored ? `Token stored (${deps.tokenStore.describe({ launchd })})` : 'Token could not be stored');
  if (applied.powerPath) line(rio, 'pass', applied.powerRebuilt === false ? 'Kiro Power already up to date' : 'Kiro Power built', applied.powerPath);
  for (const b of applied.backups) rio.out(paint(io.env, 90, `  backup: ${b}`));
  if (applied.tokenNote) rio.out(`  ${applied.tokenNote}`);
  for (const w of applied.warnings) line(rio, 'warn', w);

  if (items.some((i) => !i.ok)) {
    rio.err('\nInstallation finished with problems. Run `lens-studio-kiro doctor` for details. Backups of changed files were kept.');
    return 1;
  }
  rio.out(`\n${mode === 'update' ? 'Update' : 'Installation'} complete.`);
  rio.out('\nNext steps:');
  rio.out('  1. Restart Kiro and open this project folder as the workspace (the environment variable is only read at startup).');
  rio.out('  2. Keep the project open in Lens Studio with its MCP server running.');
  rio.out('  3. In Kiro\'s MCP server view, check that "lens-studio" is connected. Reconnect it if not.');
  rio.out('  4. Select the "clad" agent and ask it to inspect your Lens Studio scene.');
  if (applied.powerPath) rio.out(`  Optional: import the Power from ${applied.powerPath} (Powers panel > Add Custom Power > Import power from a folder).`);
  rio.out('  Run `npx lens-studio-kiro doctor` any time to verify the connection.');
  if (!probe) rio.out(paint(io.env, 33, '\nNote: the MCP server was not contacted (--offline), so the live connection is not verified yet.'));
  else if (probe.status !== 'ok') rio.out(paint(io.env, 33, '\nNote: the MCP server was not answering during setup, so the live connection is not verified yet. Run doctor once Lens Studio is ready.'));
  return 0;
}

async function updateCheck(io: Io, deps: Deps, installedCommit: string | undefined): Promise<number> {
  const pin = loadPin();
  io.out(`Installed in this project: ${installedCommit ? installedCommit.slice(0, 10) : 'not installed'}`);
  io.out(`Pinned by lens-studio-kiro ${packageVersion()}: ${pin.commit.slice(0, 10)} (ls-clad ${pin.pluginVersion})`);
  const r = deps.runner('git', ['ls-remote', pin.repository, 'HEAD'], { timeoutMs: 30_000 });
  if (r.code !== 0) {
    io.err(`Could not reach the upstream repository: ${(r.stderr || r.error || '').trim().split('\n')[0]}`);
    return 1;
  }
  const head = r.stdout.split(/\s+/)[0] ?? '';
  io.out(`Upstream HEAD: ${head.slice(0, 10)}`);
  if (head && head !== pin.commit) io.out('Upstream has newer commits. They are not applied automatically: a new lens-studio-kiro release re-pins CLAD after a compatibility review (see docs/maintenance.md).');
  else io.out('The pin is current with upstream HEAD.');
  if (installedCommit && installedCommit !== pin.commit) io.out('This project uses an older pin. Run `npx lens-studio-kiro@latest update` to move to the current one.');
  return 0;
}

export async function doctorCommand(argv: string[], io: Io, deps: Deps): Promise<number> {
  const v = parse(argv, { project: { type: 'string' }, json: { type: 'boolean' }, offline: { type: 'boolean' } });
  let projectDir: string | undefined;
  try {
    projectDir = resolveProject(io, v['project'] as string | undefined);
  } catch (e) {
    if (v['project']) throw e;
  }
  if (!v['json']) {
    io.out(`Lens Studio for Kiro ${packageVersion()}: doctor\n`);
    io.out(
      v['offline']
        ? paint(io.env, 90, 'Offline: Lens Studio will not be contacted.\n')
        : paint(io.env, 90, 'This check contacts the Lens Studio MCP endpoint with one initialize handshake (no scene data is read or changed). Use --offline to skip it.\n'),
    );
  }
  const checks: Check[] = await runDoctor({
    ...(projectDir ? { projectDir } : {}),
    cwd: io.cwd,
    env: io.env,
    runner: deps.runner,
    tokenStore: deps.tokenStore,
    probe: deps.probe,
    offline: !!v['offline'],
  });
  const s = summarize(checks);
  if (v['json']) {
    io.out(JSON.stringify({ ok: s.ok, contactedLensStudio: !v['offline'] && checks.some((c) => c.id === 'handshake' && c.status !== 'skip'), checks }, null, 2));
    return s.ok ? 0 : 1;
  }
  for (const c of checks) {
    line(io, c.status, c.label, c.detail);
    if (c.fix && (c.status === 'fail' || c.status === 'warn')) io.out(`      fix: ${c.fix}`);
  }
  io.out(s.ok ? `\nNo failures${s.warned ? `, ${s.warned} warning(s)` : ''}.` : `\n${s.failed} check(s) failed.`);
  return s.ok ? 0 : 1;
}

export async function uninstallCommand(argv: string[], io: Io, deps: Deps): Promise<number> {
  const v = parse(argv, { project: { type: 'string' }, force: { type: 'boolean' }, purge: { type: 'boolean' }, yes: { type: 'boolean', short: 'y' } });
  const projectDir = resolveProject(io, v['project'] as string | undefined);
  const manifest = readManifest(projectDir);
  io.out(`Project: ${projectDir}`);
  if (!manifest && !v['purge']) {
    io.out('No lens-studio-kiro installation is recorded here. Nothing to remove.');
    return 0;
  }
  io.out('This will remove:');
  for (const f of manifest?.files ?? []) io.out(`  - ${f.path}${v['force'] ? '' : ' (only if you have not edited it)'}`);
  if (manifest) io.out('  - the lens-studio server entry in .kiro/settings/mcp.json (other servers stay)\n  - the managed block in .gitignore\n  - .kiro/lens-studio-kiro.json');
  if (v['purge']) {
    io.out('  - PURGE, which affects every project on this machine:');
    io.out('      the CLAD cache and generated Power in the lens-studio-kiro state directory');
    io.out('      the stored bearer token, only the parts this tool recorded and that are unchanged');
  }
  io.out('The Lens Studio scene, assets and your other Kiro settings are not touched.');
  if (!v['yes']) {
    if (!io.interactive) {
      io.err('\nNot applying: no terminal to confirm in. Re-run with --yes.');
      return 2;
    }
    if (!(await io.confirm('\nContinue?'))) {
      io.out('Cancelled. Nothing was changed.');
      return 0;
    }
  }
  const r = uninstallProject(projectDir, { force: !!v['force'], purge: !!v['purge'], tokenStore: deps.tokenStore, env: io.env });
  for (const x of r.removed) line(io, 'pass', `removed ${x}`);
  for (const x of r.keptModified) line(io, 'warn', `kept ${x}`, 'edited since setup; use --force to remove');
  for (const n of r.notes) io.out(n);
  io.out('\nRestart Kiro to drop the lens-studio server from its connection list.');
  return 0;
}

export async function main(argv: string[], io: Io, deps: Deps = defaultDeps()): Promise<number> {
  const [cmd, ...rest] = argv;
  const help = () => io.out(HELP.replace('{VERSION}', packageVersion()).replace('{LAUNCHD}', 'the token is briefly visible in the process list'));
  try {
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      help();
      return 0;
    }
    if (cmd === '--version' || cmd === '-v') {
      io.out(packageVersion());
      return 0;
    }
    if (rest.includes('--help') || rest.includes('-h')) {
      help();
      return 0;
    }
    switch (cmd) {
      case 'setup':
        return await setupCommand(rest, io, deps, 'setup');
      case 'update':
        return await setupCommand(rest, io, deps, 'update');
      case 'doctor':
        return await doctorCommand(rest, io, deps);
      case 'uninstall':
        return await uninstallCommand(rest, io, deps);
      default:
        throw new UsageError(`Unknown command "${cmd}". Run with --help.`);
    }
  } catch (e) {
    const message = redactSecrets((e as Error).message);
    if (e instanceof UsageError) {
      io.err(`Error: ${message}`);
      return 2;
    }
    io.err(`Error: ${message}`);
    return 1;
  }
}
