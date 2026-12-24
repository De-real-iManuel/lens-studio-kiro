import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyGitignore, mcpConfigPath, planMcpConfig, readMcpConfig, writeMcpConfig, type McpPlan } from '../config/kiroConfig.js';
import { readManifest, writeManifest, type InstallManifest, type ManagedFile } from '../config/manifest.js';
import { redactSecrets } from '../config/token.js';
import type { PersistOptions, TokenStore } from '../config/tokenStore.js';
import { MCP_SERVER_NAME } from '../platform.js';
import { loadPin, pluginRoot } from '../upstream.js';
import { backupFile, packageRoot, sha256, writeFileAtomic } from '../util/fs.js';
import { AGENTS, AGENT_FILE_MARKER, renderAgent } from './agents.js';
import { buildPower, packageVersion } from './power.js';

export type FileStatus = 'create' | 'update' | 'unchanged' | 'replace-user-file';

export interface PlannedFile {
  /** Relative to the project folder, forward slashes. */
  rel: string;
  content: string;
  status: FileStatus;
}

export interface InstallPlan {
  projectDir: string;
  url: string;
  mcpPath: string;
  mcp: McpPlan;
  files: PlannedFile[];
  gitignorePath: string;
  persistToken: boolean;
  buildPower: boolean;
  withHook: boolean;
  tokenOptions: PersistOptions;
}

export interface PlanInput {
  projectDir: string;
  url: string;
  withHook: boolean;
  persistToken: boolean;
  buildPower: boolean;
  tokenOptions?: PersistOptions;
  env?: NodeJS.ProcessEnv;
}

function classify(abs: string, content: string): FileStatus {
  if (!existsSync(abs)) return 'create';
  const current = readFileSync(abs, 'utf8');
  if (current === content) return 'unchanged';
  return current.includes(AGENT_FILE_MARKER) || /lens-studio-kiro/.test(current) ? 'update' : 'replace-user-file';
}

/** Work out everything setup would change, without touching the filesystem. */
export function planInstall(input: PlanInput): InstallPlan {
  const env = input.env ?? process.env;
  const mcpPath = mcpConfigPath(input.projectDir);
  const mcp = planMcpConfig(readMcpConfig(mcpPath), input.url);

  const files: PlannedFile[] = [];
  for (const spec of AGENTS) {
    const rel = `.kiro/agents/${spec.name}.md`;
    const content = renderAgent(spec, env);
    files.push({ rel, content, status: classify(join(input.projectDir, rel), content) });
  }
  if (input.withHook) {
    const dir = join(packageRoot(), 'templates', 'hooks');
    for (const [src, rel] of [
      ['lens-studio-liveness.mjs', '.kiro/hooks/lens-studio-liveness.mjs'],
      ['lens-studio-liveness.json', '.kiro/hooks/lens-studio-liveness.json'],
    ] as const) {
      const content = readFileSync(join(dir, src), 'utf8');
      files.push({ rel, content, status: classify(join(input.projectDir, rel), content) });
    }
  }
  return {
    projectDir: input.projectDir,
    url: input.url,
    mcpPath,
    mcp,
    files,
    gitignorePath: join(input.projectDir, '.gitignore'),
    persistToken: input.persistToken,
    buildPower: input.buildPower,
    withHook: input.withHook,
    tokenOptions: input.tokenOptions ?? {},
  };
}

export function describePlan(plan: InstallPlan, tokenDescription?: string): string[] {
  const lines: string[] = [];
  const mcpRel = '.kiro/settings/mcp.json';
  const verb: Record<string, string> = { create: 'create', add: 'add the lens-studio server to', update: 'update the lens-studio server in', unchanged: 'keep (already correct)' };
  lines.push(`${verb[plan.mcp.change]} ${mcpRel} (token referenced as \${LENS_STUDIO_MCP_TOKEN}, not stored)`);
  if (plan.mcp.replacesHardcodedSecret) lines.push('  ! the existing lens-studio entry contains a literal token; it will be replaced (a backup is kept)');
  if (plan.mcp.replacesLocalCommand) lines.push('  ! the existing lens-studio entry starts a local command; it will be switched to the HTTP endpoint (a backup is kept)');
  if (plan.mcp.preservedKeys.length > 0) lines.push(`  your other settings on that entry are kept: ${plan.mcp.preservedKeys.join(', ')}`);
  for (const f of plan.files) {
    const v = f.status === 'create' ? 'create' : f.status === 'update' ? 'update (backup kept)' : f.status === 'unchanged' ? 'keep (already current)' : 'REPLACE a file you own (backup kept)';
    lines.push(`${v} ${f.rel}`);
  }
  lines.push('add or refresh a managed block in .gitignore (mcp.json, backups, install manifest; backup kept if it changes)');
  lines.push('write .kiro/lens-studio-kiro.json (list of managed files)');
  if (plan.persistToken) lines.push(tokenDescription ?? 'store the bearer token for Kiro');
  if (plan.buildPower) lines.push('build the Kiro Power in the per-user state directory (outside the project; skipped if already up to date)');
  return lines;
}

export interface ApplyInput {
  plan: InstallPlan;
  checkout: string;
  token?: string;
  tokenStore: TokenStore;
  env?: NodeJS.ProcessEnv;
}

export interface ApplyResult {
  backups: string[];
  powerPath?: string;
  powerRebuilt?: boolean;
  tokenNote?: string;
  tokenStored: boolean;
  warnings: string[];
  manifest: InstallManifest;
}

/** Thrown when setup stops part-way. The message says what state the project is in and how to recover. */
export class InstallError extends Error {
  constructor(
    message: string,
    readonly backups: string[],
  ) {
    super(message);
    this.name = 'InstallError';
  }
}

export function applyInstall(input: ApplyInput): ApplyResult {
  const { plan } = input;
  const backups: string[] = [];
  const warnings: string[] = [];
  const keep = (p: string) => {
    const b = backupFile(p);
    if (b) backups.push(b);
  };

  const pin = loadPin();
  const previous = readManifest(plan.projectDir);
  const existedBefore = existsSync(plan.mcpPath);
  const managed: ManagedFile[] = plan.files.map((f) => ({ path: f.rel, sha256: sha256(f.content) }));
  const manifest: InstallManifest = {
    tool: 'lens-studio-kiro',
    version: packageVersion(),
    installedAt: new Date().toISOString(),
    status: 'installing',
    upstream: { repository: pin.repository, commit: pin.commit, pluginVersion: pin.pluginVersion },
    mcp: { server: MCP_SERVER_NAME, url: plan.url, createdFile: previous?.mcp.createdFile ?? !existedBefore },
    gitignoreManaged: true,
    files: managed,
  };

  // Record intent first. If anything below stops part-way, doctor sees an "installing" manifest, uninstall knows
  // exactly which files to consider, and re-running setup repairs it.
  writeManifest(plan.projectDir, manifest);

  let step = 'preparing';
  try {
    step = 'writing the MCP configuration';
    if (plan.mcp.change !== 'unchanged') {
      keep(plan.mcpPath);
      writeMcpConfig(plan.mcpPath, plan.mcp.next);
    }

    step = 'writing agent files';
    for (const f of plan.files) {
      const abs = join(plan.projectDir, ...f.rel.split('/'));
      if (f.status === 'unchanged') continue;
      if (f.status === 'update' || f.status === 'replace-user-file') keep(abs);
      writeFileAtomic(abs, f.content);
    }

    step = 'updating .gitignore';
    applyGitignore(plan.gitignorePath, keep);
  } catch (e) {
    throw new InstallError(
      `Setup stopped while ${step}: ${redactSecrets((e as Error).message, [input.token])}. ` +
        `The project is partly configured; ${backups.length ? `backups of changed files: ${backups.join(', ')}. ` : ''}` +
        'Fix the cause and run setup again (it repairs a partial install), or run uninstall to remove what was written.',
      backups,
    );
  }

  let tokenStored = false;
  let tokenNote: string | undefined;
  if (plan.persistToken && input.token) {
    try {
      const r = input.tokenStore.persist(input.token, plan.tokenOptions);
      tokenStored = r.ok;
      tokenNote = r.note;
      if (!r.ok) warnings.push('The bearer token could not be stored. Kiro will not be able to authenticate until it is.');
    } catch (e) {
      warnings.push(`The bearer token could not be stored: ${redactSecrets((e as Error).message, [input.token])}`);
    }
  }

  let powerPath: string | undefined;
  let powerRebuilt: boolean | undefined;
  if (plan.buildPower) {
    try {
      const b = buildPower(input.checkout, input.env ?? process.env);
      powerPath = b.path;
      powerRebuilt = b.rebuilt;
    } catch (e) {
      warnings.push(`The Kiro Power could not be built (optional): ${(e as Error).message}`);
    }
  }

  const done: InstallManifest = { ...manifest, status: 'complete', installedAt: new Date().toISOString() };
  writeManifest(plan.projectDir, done);
  const result: ApplyResult = { backups, tokenStored, warnings, manifest: done };
  if (powerPath) result.powerPath = powerPath;
  if (powerRebuilt !== undefined) result.powerRebuilt = powerRebuilt;
  if (tokenNote) result.tokenNote = tokenNote;
  return result;
}

export interface VerifyItem {
  name: string;
  ok: boolean;
  detail?: string;
}

/** Re-read what was written and check it, so success is reported from the files, not from the write calls. */
export function verifyInstall(plan: InstallPlan, checkout: string): VerifyItem[] {
  const items: VerifyItem[] = [];
  try {
    const cfg = readMcpConfig(plan.mcpPath);
    const entry = cfg?.mcpServers[MCP_SERVER_NAME];
    items.push({
      name: 'MCP config contains the lens-studio server with a token reference',
      ok: !!entry && entry.url === plan.url && entry.headers?.['Authorization'] === 'Bearer ${LENS_STUDIO_MCP_TOKEN}',
    });
  } catch (e) {
    items.push({ name: 'MCP config is valid JSON', ok: false, detail: (e as Error).message });
  }
  for (const f of plan.files) {
    const abs = join(plan.projectDir, ...f.rel.split('/'));
    items.push({ name: `${f.rel} written`, ok: existsSync(abs) && readFileSync(abs, 'utf8') === f.content });
  }
  const skills = join(pluginRoot(checkout), 'skills');
  items.push({ name: 'CLAD skills present in the upstream cache', ok: existsSync(skills) });
  return items;
}
