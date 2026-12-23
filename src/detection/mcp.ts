import { join } from 'node:path';
import { readJsonIfExists } from '../util/fs.js';

export interface McpCredentials {
  url: string;
  /** Bearer token without the "Bearer " prefix. Never log or print this. */
  token?: string;
  source: string;
}

/** Remove everything after the scheme+host+port+path so errors can show the endpoint without any credentials. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return '<invalid url>';
  }
}

export function tokenFromAuthorization(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(value.trim());
  return m?.[1] ? m[1].trim() : undefined;
}

/**
 * Read the endpoint and token that Lens Studio generated for this project (`<project>/.mcp.json`).
 * Lens Studio picks the port dynamically, so this file is the discovery mechanism.
 */
export function readProjectCredentials(projectDir: string): McpCredentials | undefined {
  const file = join(projectDir, '.mcp.json');
  let data: unknown;
  try {
    data = readJsonIfExists(file);
  } catch {
    return undefined;
  }
  const servers = (data as { mcpServers?: Record<string, { url?: unknown; headers?: Record<string, unknown> }> } | undefined)?.mcpServers;
  if (!servers) return undefined;
  const key = Object.keys(servers).find((k) => /^lens[-_]?studio$/i.test(k));
  const entry = key ? servers[key] : undefined;
  if (!entry || typeof entry.url !== 'string') return undefined;
  const auth = entry.headers?.['Authorization'] ?? entry.headers?.['authorization'];
  const token = tokenFromAuthorization(auth);
  return token ? { url: entry.url, token, source: file } : { url: entry.url, source: file };
}

export type ProbeStatus = 'ok' | 'unauthorized' | 'unreachable' | 'bad-response';

export interface ProbeResult {
  status: ProbeStatus;
  message: string;
  serverName?: string;
  serverVersion?: string;
  protocolVersion?: string;
}

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** Pull the first complete JSON-RPC message out of what has been received so far, or undefined if it is not complete yet. */
export function extractMessage(buffer: string, contentType: string): unknown {
  const looksLikeSse = /event-stream/i.test(contentType) || /^\s*(data|event|id):/.test(buffer);
  if (!looksLikeSse) {
    try {
      return JSON.parse(buffer.trim());
    } catch {
      return undefined;
    }
  }
  for (const event of buffer.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('');
    if (!data) continue;
    try {
      return JSON.parse(data);
    } catch {
      /* incomplete event, keep reading */
    }
  }
  return undefined;
}

/**
 * Streamable HTTP servers may keep an event stream open after answering, so the body is read until the first
 * complete message arrives and then cancelled instead of waiting for the connection to close.
 */
async function readFirstMessage(res: Response): Promise<unknown> {
  if (!res.body) throw new Error('empty response');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const contentType = res.headers.get('content-type') ?? '';
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      const msg = extractMessage(buffer, contentType);
      if (msg !== undefined) return msg;
      if (done) throw new Error('no complete message');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * Perform an MCP `initialize` handshake against the endpoint. This reads nothing from the Lens Studio scene
 * and changes nothing in the project. The token is only sent in the Authorization header.
 */
export async function probeMcp(url: string, token: string | undefined, opts: { timeoutMs?: number; clientVersion?: string } = {}): Promise<ProbeResult> {
  const endpoint = redactUrl(url);
  let lastError = '';
  for (const protocolVersion of PROTOCOL_VERSIONS) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion, capabilities: {}, clientInfo: { name: 'lens-studio-kiro', version: opts.clientVersion ?? '0' } },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 5000),
      });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name;
      return { status: 'unreachable', message: `Nothing answered at ${endpoint} (${cause}). Is Lens Studio running with the project open and its MCP server started?` };
    }
    if (res.status === 401 || res.status === 403) {
      return { status: 'unauthorized', message: `Lens Studio rejected the credentials (HTTP ${res.status}). The token is probably stale. Re-run setup after (re)starting Lens Studio.` };
    }
    let body: unknown;
    try {
      body = await readFirstMessage(res);
    } catch {
      return { status: 'bad-response', message: `The server at ${endpoint} answered HTTP ${res.status} but not with MCP JSON.` };
    }
    const rpc = body as { result?: { protocolVersion?: string; serverInfo?: { name?: string; version?: string } }; error?: { message?: string } };
    if (rpc.result) {
      const result: ProbeResult = { status: 'ok', message: `MCP server answered at ${endpoint}.` };
      if (rpc.result.serverInfo?.name) result.serverName = rpc.result.serverInfo.name;
      if (rpc.result.serverInfo?.version) result.serverVersion = rpc.result.serverInfo.version;
      if (rpc.result.protocolVersion) result.protocolVersion = rpc.result.protocolVersion;
      return result;
    }
    lastError = rpc.error?.message ?? 'no result';
    if (!/protocol|version/i.test(lastError)) break; // only retry when the server objected to the protocol version
  }
  return { status: 'bad-response', message: `The MCP handshake failed at ${endpoint}: ${lastError}` };
}
