import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_SERVER_NAME, TOKEN_ENV } from '../platform.js';
import { readJsonFile, writeFileAtomic } from '../util/fs.js';

export interface McpServerEntry {
  url?: string;
  command?: string;
  headers?: Record<string, string>;
  [key: string]: unknown;
}

export interface McpConfigFile {
  mcpServers: Record<string, McpServerEntry>;
  [key: string]: unknown;
}

export const AUTH_HEADER_VALUE = `Bearer \${${TOKEN_ENV}}`;

export function mcpConfigPath(projectDir: string): string {
  return join(projectDir, '.kiro', 'settings', 'mcp.json');
}

/** Build the server entry. The token is referenced by variable name, never embedded. */
export function buildServerEntry(url: string): McpServerEntry {
  return { url, headers: { Authorization: AUTH_HEADER_VALUE } };
}

export function readMcpConfig(path: string): McpConfigFile | undefined {
  if (!existsSync(path)) return undefined;
  const data = readJsonFile(path);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${path} is not a JSON object.`);
  const cfg = data as McpConfigFile;
  if (cfg.mcpServers === undefined) cfg.mcpServers = {};
  if (typeof cfg.mcpServers !== 'object' || cfg.mcpServers === null) throw new Error(`${path}: "mcpServers" must be an object.`);
  return cfg;
}

/** True when a server entry carries a literal credential instead of an ${ENV} reference. */
export function hasHardcodedSecret(entry: McpServerEntry | undefined): boolean {
  const auth = entry?.headers?.['Authorization'] ?? entry?.headers?.['authorization'];
  if (typeof auth !== 'string') return false;
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return !!m?.[1] && !/^\$\{[A-Z0-9_]+\}$/.test(m[1]);
}

export type McpChange = 'create' | 'add' | 'update' | 'unchanged';

export interface McpPlan {
  change: McpChange;
  next: McpConfigFile;
  /** True if an existing lens-studio entry will be replaced and it contained a literal token. */
  replacesHardcodedSecret: boolean;
  /** True if the existing entry launched a local command (stdio). The command settings are dropped in favour of the URL. */
  replacesLocalCommand: boolean;
  /** Keys of the existing entry that are kept as they were (for example autoApprove or disabled). */
  preservedKeys: string[];
}

const TRANSPORT_KEYS = ['command', 'args', 'env', 'cwd', 'type'];

/**
 * Build the lens-studio entry from the existing one: URL and Authorization header are set by this tool,
 * everything else the user configured (autoApprove, disabled, timeouts, extra headers) is preserved.
 */
function mergeEntry(current: McpServerEntry | undefined, url: string): { entry: McpServerEntry; replacesLocalCommand: boolean; preservedKeys: string[] } {
  if (!current) return { entry: buildServerEntry(url), replacesLocalCommand: false, preservedKeys: [] };
  const replacesLocalCommand = typeof current.command === 'string';
  const kept: McpServerEntry = {};
  const preservedKeys: string[] = [];
  for (const [k, v] of Object.entries(current)) {
    if (k === 'url' || k === 'headers') continue;
    if (replacesLocalCommand && TRANSPORT_KEYS.includes(k)) continue;
    kept[k] = v;
    preservedKeys.push(k);
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(current.headers ?? {})) {
    if (k.toLowerCase() !== 'authorization' && typeof v === 'string') headers[k] = v;
  }
  headers['Authorization'] = AUTH_HEADER_VALUE;
  return { entry: { ...kept, url, headers }, replacesLocalCommand, preservedKeys };
}

/** Compute the new mcp.json content. Other servers and unknown top-level keys are preserved. */
export function planMcpConfig(existing: McpConfigFile | undefined, url: string): McpPlan {
  if (!existing) {
    return { change: 'create', next: { mcpServers: { [MCP_SERVER_NAME]: buildServerEntry(url) } }, replacesHardcodedSecret: false, replacesLocalCommand: false, preservedKeys: [] };
  }
  const current = existing.mcpServers[MCP_SERVER_NAME];
  const { entry, replacesLocalCommand, preservedKeys } = mergeEntry(current, url);
  const same = current !== undefined && JSON.stringify(current) === JSON.stringify(entry);
  const next: McpConfigFile = { ...existing, mcpServers: { ...existing.mcpServers, [MCP_SERVER_NAME]: entry } };
  return {
    change: same ? 'unchanged' : current ? 'update' : 'add',
    next,
    replacesHardcodedSecret: hasHardcodedSecret(current),
    replacesLocalCommand,
    preservedKeys,
  };
}

export function writeMcpConfig(path: string, cfg: McpConfigFile): void {
  writeFileAtomic(path, JSON.stringify(cfg, null, 2) + '\n');
}

/** Remove only the lens-studio server. Returns what happened so the caller can delete a file we created and emptied. */
export function removeServer(path: string): 'removed' | 'file-now-empty' | 'absent' {
  const cfg = readMcpConfig(path);
  if (!cfg || !(MCP_SERVER_NAME in cfg.mcpServers)) return 'absent';
  delete cfg.mcpServers[MCP_SERVER_NAME];
  const otherKeys = Object.keys(cfg).filter((k) => k !== 'mcpServers');
  if (Object.keys(cfg.mcpServers).length === 0 && otherKeys.length === 0) return 'file-now-empty';
  writeMcpConfig(path, cfg);
  return 'removed';
}

const BEGIN = '# >>> lens-studio-kiro (managed block, safe to delete) >>>';
const END = '# <<< lens-studio-kiro <<<';

export const GITIGNORE_LINES = ['.kiro/settings/mcp.json', '.kiro/**/*.bak-*', '.gitignore.bak-*', '.kiro/lens-studio-kiro.json'];

export function gitignoreBlock(): string {
  return [BEGIN, ...GITIGNORE_LINES, END, ''].join('\n');
}

/** Insert or refresh the managed block, leaving everything else (including Lens Studio's managed block) untouched. */
export function applyGitignore(path: string, beforeWrite?: (path: string) => void): 'created' | 'updated' | 'unchanged' {
  const had = existsSync(path);
  const text = had ? readFileSync(path, 'utf8') : '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = gitignoreBlock().split('\n').join(eol);
  const re = new RegExp(`${escapeRe(BEGIN)}[\\s\\S]*?${escapeRe(END)}\\r?\\n?`);
  let next: string;
  if (re.test(text)) next = text.replace(re, block);
  else next = text + (text && !/\r?\n$/.test(text) ? eol : '') + block;
  if (next === text) return 'unchanged';
  if (had) beforeWrite?.(path);
  writeFileAtomic(path, next);
  return had ? 'updated' : 'created';
}

export function removeGitignoreBlock(path: string): boolean {
  if (!existsSync(path)) return false;
  const text = readFileSync(path, 'utf8');
  const re = new RegExp(`\\r?\\n?${escapeRe(BEGIN)}[\\s\\S]*?${escapeRe(END)}\\r?\\n?`);
  if (!re.test(text)) return false;
  writeFileAtomic(path, text.replace(re, ''));
  return true;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
