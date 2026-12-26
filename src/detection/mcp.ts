import { join } from 'node:path';
import { redactSecrets } from '../config/token.js';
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

export type ProbeStatus = 'ok' | 'unauthorized' | 'unreachable' | 'timeout' | 'closed' | 'http-error' | 'bad-response' | 'unsupported-protocol';

export interface ProbeResult {
  status: ProbeStatus;
  message: string;
  serverName?: string;
  serverVersion?: string;
  protocolVersion?: string;
  /** Number of `initialize` requests sent. Always 1, or 2 after an explicit unsupported-version error. Never concurrent. */
  attempts?: number;
}

/** Protocol versions this probe understands, newest first. The first entry is offered in the initialize request. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const MAX_RESPONSE_BYTES = 1024 * 1024;
export const DEFAULT_PROBE_TIMEOUT_MS = 8000;

function parseSse(buffer: string): unknown[] {
  const messages: unknown[] = [];
  for (const event of buffer.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('');
    if (!data) continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      /* incomplete or non-JSON event: ignore, keep reading */
    }
  }
  return messages;
}

function parseMessages(buffer: string, contentType: string): unknown[] {
  const looksLikeSse = /event-stream/i.test(contentType) || /^\s*(data|event|id|retry):/.test(buffer);
  if (looksLikeSse) return parseSse(buffer);
  try {
    const v: unknown = JSON.parse(buffer.trim());
    return Array.isArray(v) ? v : [v];
  } catch {
    return [];
  }
}

/** First complete JSON-RPC message found so far, or undefined if none is complete yet. */
export function extractMessage(buffer: string, contentType: string): unknown {
  return parseMessages(buffer, contentType)[0];
}

/** The JSON-RPC response with the given id, or undefined if it has not fully arrived. Other messages are ignored. */
export function extractResponse(buffer: string, contentType: string, id: number): unknown {
  return parseMessages(buffer, contentType).find((m) => typeof m === 'object' && m !== null && (m as { id?: unknown }).id === id);
}

class ProbeFailure extends Error {
  constructor(
    readonly status: ProbeStatus,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Streamable HTTP servers may keep an event stream open after answering, so the body is read only until the
 * response for this request id arrives, then the stream is cancelled. The caller's signal bounds the total time.
 */
async function readResponse(res: Response, id: number): Promise<unknown> {
  if (!res.body) throw new ProbeFailure('bad-response', 'The server answered with an empty body.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const contentType = res.headers.get('content-type') ?? '';
  let buffer = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        bytes += value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES) throw new ProbeFailure('bad-response', 'The server response was larger than 1 MiB.');
        buffer += decoder.decode(value, { stream: true });
      }
      const msg = extractResponse(buffer, contentType, id);
      if (msg !== undefined) return msg;
      if (done) {
        throw buffer.trim() === ''
          ? new ProbeFailure('closed', 'The server closed the connection without sending a response.')
          : new ProbeFailure('bad-response', 'The server answered, but not with a MCP JSON-RPC response.');
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function sanitizeServerText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return clean ? clean.slice(0, 80) : undefined;
}

function fetchFailure(e: unknown, endpoint: string, signal: AbortSignal): ProbeFailure {
  if (signal.aborted || (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError') {
    return new ProbeFailure('timeout', `No complete answer from ${endpoint} in time. Lens Studio may be busy or blocked by a dialog.`);
  }
  const code = (e as { cause?: { code?: string } }).cause?.code;
  if (code === 'UND_ERR_SOCKET' || code === 'ECONNRESET') {
    return new ProbeFailure('closed', `The connection to ${endpoint} was closed before an answer arrived (${code}).`);
  }
  return new ProbeFailure('unreachable', `Nothing answered at ${endpoint} (${code ?? (e as Error).name}). Is Lens Studio running with the project open and its MCP server started?`);
}

function unsupportedList(error: unknown): string[] | undefined {
  const e = error as { code?: unknown; data?: { supported?: unknown } } | undefined;
  if (e?.code !== -32602 || !Array.isArray(e.data?.supported)) return undefined;
  const list = (e.data?.supported as unknown[]).filter((s): s is string => typeof s === 'string');
  return list.length > 0 ? list : undefined;
}

/**
 * Check that an endpoint speaks MCP by performing the initialization handshake from the MCP lifecycle spec:
 * one `initialize` request offering the newest version this tool supports, then the `notifications/initialized`
 * notification, then (if the server opened a session) an HTTP DELETE to end it.
 *
 * This contacts the endpoint. It reads nothing from the Lens Studio scene and changes nothing in the project.
 * The token is only ever sent in the Authorization header and is removed from every message returned.
 *
 * Retry policy: none for network errors, timeouts or HTTP errors, because an ambiguous failure may have reached the
 * server. The single exception is an explicit JSON-RPC "unsupported protocol version" error (-32602) that lists the
 * versions the server supports: the highest version both sides know is then offered once, sequentially.
 * At most two `initialize` requests are ever sent, never concurrently.
 */
export async function probeMcp(url: string, token: string | undefined, opts: { timeoutMs?: number; clientVersion?: string } = {}): Promise<ProbeResult> {
  const endpoint = redactUrl(url);
  const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  const clean = (m: string): string => redactSecrets(m, [token]);
  let attempts = 0;

  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const post = (body: unknown, extra: Record<string, string> = {}): Promise<Response> =>
    fetch(url, { method: 'POST', headers: { ...baseHeaders, ...extra }, body: JSON.stringify(body), signal });

  try {
    let requested: string = SUPPORTED_PROTOCOL_VERSIONS[0];
    for (let round = 0; round < 2; round++) {
      attempts++;
      const id = attempts;
      let res: Response;
      try {
        res = await post({
          jsonrpc: '2.0',
          id,
          method: 'initialize',
          params: { protocolVersion: requested, capabilities: {}, clientInfo: { name: 'lens-studio-kiro', version: opts.clientVersion ?? '0' } },
        });
      } catch (e) {
        throw fetchFailure(e, endpoint, signal);
      }

      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel().catch(() => undefined);
        throw new ProbeFailure(
          'unauthorized',
          token
            ? `Lens Studio rejected the credentials (HTTP ${res.status}). The token is probably stale. Re-run setup after (re)starting Lens Studio.`
            : `Lens Studio requires a bearer token (HTTP ${res.status}) and none was available. Start the project's MCP server so Lens Studio writes .mcp.json, or provide the token with --token-stdin.`,
        );
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new ProbeFailure('http-error', `The server at ${endpoint} answered HTTP ${res.status}.`);
      }

      let msg: unknown;
      const sessionId = res.headers.get('mcp-session-id') ?? undefined;
      try {
        msg = await readResponse(res, id);
      } catch (e) {
        if (e instanceof ProbeFailure) throw e;
        throw fetchFailure(e, endpoint, signal);
      }
      const rpc = msg as { result?: { protocolVersion?: unknown; serverInfo?: { name?: unknown; version?: unknown } }; error?: { code?: unknown; message?: unknown; data?: unknown } };

      if (rpc.error) {
        const supported = unsupportedList(rpc.error);
        if (supported && round === 0) {
          const common = SUPPORTED_PROTOCOL_VERSIONS.find((v) => supported.includes(v));
          if (common && common !== requested) {
            requested = common;
            continue; // the single sequential retry
          }
        }
        if (supported) {
          throw new ProbeFailure('unsupported-protocol', `The server supports protocol versions this tool does not understand: ${supported.slice(0, 5).map((s) => sanitizeServerText(s) ?? '?').join(', ')}.`);
        }
        throw new ProbeFailure('bad-response', `The MCP handshake failed at ${endpoint}: ${sanitizeServerText(rpc.error.message) ?? `error ${String(rpc.error.code)}`}`);
      }
      if (!rpc.result) throw new ProbeFailure('bad-response', 'The MCP response contained neither a result nor an error.');

      const negotiated = rpc.result.protocolVersion;
      if (typeof negotiated !== 'string' || !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(negotiated)) {
        throw new ProbeFailure('unsupported-protocol', `The server chose protocol version ${sanitizeServerText(negotiated) ?? '(none)'}, which this tool does not support.`);
      }

      const result: ProbeResult = { status: 'ok', message: `MCP server answered at ${endpoint}.`, protocolVersion: negotiated, attempts };
      const name = sanitizeServerText(rpc.result.serverInfo?.name);
      const version = sanitizeServerText(rpc.result.serverInfo?.version);
      if (name) result.serverName = name;
      if (version) result.serverVersion = version;

      // Complete the lifecycle, then end any session. Failures here do not change the verdict.
      const follow: Record<string, string> = { 'MCP-Protocol-Version': negotiated, ...(sessionId ? { 'MCP-Session-Id': sessionId } : {}) };
      try {
        const ack = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, follow);
        await ack.body?.cancel().catch(() => undefined);
        if (sessionId) {
          const del = await fetch(url, { method: 'DELETE', headers: { ...baseHeaders, ...follow }, signal });
          await del.body?.cancel().catch(() => undefined);
        }
      } catch {
        /* the handshake itself succeeded */
      }
      return result;
    }
    throw new ProbeFailure('bad-response', 'The MCP handshake did not complete.');
  } catch (e) {
    if (e instanceof ProbeFailure) return { status: e.status, message: clean(e.message), attempts };
    return { status: 'unreachable', message: clean(`Unexpected error while contacting ${endpoint}: ${(e as Error).name}`), attempts };
  }
}
