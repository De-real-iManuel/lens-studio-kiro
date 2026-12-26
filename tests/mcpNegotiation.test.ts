import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { MAX_RESPONSE_BYTES, SUPPORTED_PROTOCOL_VERSIONS, probeMcp } from '../src/detection/mcp.js';
import { SECRET } from './helpers.js';

interface Seen {
  method: string;
  rpc?: { method?: string; id?: number; params?: { protocolVersion?: string } };
  headers: IncomingMessage['headers'];
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen, all: Seen[]) => void): Promise<{ url: string; seen: Seen[]; maxInFlight: () => number }> {
  const seen: Seen[] = [];
  let inFlight = 0;
  let max = 0;
  const server = createServer((req, res) => {
    inFlight++;
    max = Math.max(max, inFlight);
    res.on('close', () => inFlight--);
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let rpc: Seen['rpc'];
      try {
        rpc = body ? (JSON.parse(body) as Seen['rpc']) : undefined;
      } catch {
        rpc = undefined;
      }
      const entry: Seen = { method: req.method ?? '', headers: req.headers, ...(rpc ? { rpc } : {}) };
      seen.push(entry);
      handler(req, res, entry, seen);
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, seen, maxInFlight: () => max };
}

const initOk = (version = '2025-06-18', id = 1) => ({ jsonrpc: '2.0', id, result: { protocolVersion: version, serverInfo: { name: 'Mock Lens Studio', version: '1.0' } } });
const initializeCount = (seen: Seen[]) => seen.filter((s) => s.rpc?.method === 'initialize').length;
const json = (res: ServerResponse, body: unknown, status = 200, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

describe('MCP initialization lifecycle', () => {
  it('sends one initialize offering the newest version, then the initialized notification with the negotiated version header', async () => {
    const s = await serve((_q, res, e) => {
      if (e.rpc?.method === 'initialize') json(res, initOk('2025-06-18', e.rpc.id));
      else {
        res.statusCode = 202;
        res.end();
      }
    });
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'ok');
    assert.equal(r.attempts, 1);
    assert.equal(r.protocolVersion, '2025-06-18');
    assert.equal(initializeCount(s.seen), 1);
    assert.equal(s.seen[0]?.rpc?.params?.protocolVersion, SUPPORTED_PROTOCOL_VERSIONS[0]);
    assert.equal(s.seen[1]?.rpc?.method, 'notifications/initialized');
    assert.equal(s.seen[1]?.rpc?.id, undefined);
    assert.equal(s.seen[1]?.headers['mcp-protocol-version'], '2025-06-18');
    assert.equal(s.seen.length, 2);
  });

  it('ends a session the server opened: sends its id on later requests and a DELETE, and tolerates 405', async () => {
    const s = await serve((req, res, e) => {
      if (req.method === 'DELETE') {
        res.statusCode = 405;
        res.end();
      } else if (e.rpc?.method === 'initialize') json(res, initOk('2025-11-25', e.rpc.id), 200, { 'MCP-Session-Id': 'sess-123' });
      else {
        res.statusCode = 202;
        res.end();
      }
    });
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'ok');
    assert.equal(s.seen[1]?.headers['mcp-session-id'], 'sess-123');
    assert.equal(s.seen[2]?.method, 'DELETE');
    assert.equal(s.seen[2]?.headers['mcp-session-id'], 'sess-123');
  });

  it('still reports success if the initialized notification is rejected', async () => {
    const s = await serve((_q, res, e) => (e.rpc?.method === 'initialize' ? json(res, initOk('2025-06-18', e.rpc.id)) : json(res, {}, 400)));
    assert.equal((await probeMcp(s.url, SECRET)).status, 'ok');
  });

  it('accepts an event-stream answer that starts with unrelated notifications and keeps the stream open', async () => {
    const s = await serve((_q, res, e) => {
      if (e.rpc?.method !== 'initialize') {
        res.statusCode = 202;
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('id: 1\ndata:\n\n');
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: {} })}\n\n`);
      res.write(`data: ${JSON.stringify(initOk('2025-06-18', e.rpc.id))}\n\n`);
    });
    const r = await probeMcp(s.url, SECRET, { timeoutMs: 3000 });
    assert.equal(r.status, 'ok');
  });
});

describe('MCP version negotiation is bounded and sequential', () => {
  it('retries exactly once, never concurrently, after an explicit unsupported-version error, using the highest common version', async () => {
    const s = await serve((_q, res, e) => {
      if (e.rpc?.method !== 'initialize') {
        res.statusCode = 202;
        res.end();
      } else if (e.rpc.params?.protocolVersion === '2024-11-05') json(res, initOk('2024-11-05', e.rpc.id));
      else json(res, { jsonrpc: '2.0', id: e.rpc.id, error: { code: -32602, message: 'Unsupported protocol version', data: { supported: ['2024-11-05', '2025-03-26'], requested: e.rpc.params?.protocolVersion } } });
    });
    const r = await probeMcp(s.url, SECRET);
    // server lists 2025-03-26 and 2024-11-05; the highest we both know is 2025-03-26, which it then rejects again
    assert.equal(initializeCount(s.seen), 2);
    assert.equal(s.seen.filter((x) => x.rpc?.method === 'initialize')[1]?.rpc?.params?.protocolVersion, '2025-03-26');
    assert.equal(s.maxInFlight(), 1);
    assert.equal(r.attempts, 2);
    assert.notEqual(r.status, 'ok');
  });

  it('succeeds on the single retry when the server accepts the second offer', async () => {
    const s = await serve((_q, res, e) => {
      if (e.rpc?.method !== 'initialize') {
        res.statusCode = 202;
        res.end();
      } else if (e.rpc.params?.protocolVersion === '2025-03-26') json(res, initOk('2025-03-26', e.rpc.id));
      else json(res, { jsonrpc: '2.0', id: e.rpc.id, error: { code: -32602, message: 'Unsupported protocol version', data: { supported: ['2025-03-26'] } } });
    });
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'ok');
    assert.equal(r.attempts, 2);
    assert.equal(r.protocolVersion, '2025-03-26');
    assert.equal(s.maxInFlight(), 1);
  });

  it('does not retry when the server supports no version this tool knows', async () => {
    const s = await serve((_q, res, e) => json(res, { jsonrpc: '2.0', id: e.rpc?.id, error: { code: -32602, message: 'Unsupported protocol version', data: { supported: ['1999-01-01'] } } }));
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'unsupported-protocol');
    assert.equal(initializeCount(s.seen), 1);
  });

  it('does not retry on other JSON-RPC errors, even ones that mention a version', async () => {
    const s = await serve((_q, res, e) => json(res, { jsonrpc: '2.0', id: e.rpc?.id, error: { code: -32000, message: 'protocol version problem, try again' } }));
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'bad-response');
    assert.equal(initializeCount(s.seen), 1);
  });

  it('stops, without sending initialized, when the server picks a version this tool does not support', async () => {
    const s = await serve((_q, res, e) => json(res, initOk('1999-01-01', e.rpc?.id)));
    const r = await probeMcp(s.url, SECRET);
    assert.equal(r.status, 'unsupported-protocol');
    assert.equal(s.seen.length, 1);
  });
});

describe('MCP failure handling', () => {
  it('does not retry after an HTTP error', async () => {
    for (const status of [400, 404, 500, 503]) {
      const s = await serve((_q, res) => {
        res.statusCode = status;
        res.end('boom');
      });
      const r = await probeMcp(s.url, SECRET);
      assert.equal(r.status, 'http-error', String(status));
      assert.match(r.message, new RegExp(String(status)));
      assert.equal(s.seen.length, 1);
    }
  });

  it('times out when the server never answers, within the bound, with a single request', async () => {
    const s = await serve(() => undefined);
    const started = Date.now();
    const r = await probeMcp(s.url, SECRET, { timeoutMs: 400 });
    assert.equal(r.status, 'timeout');
    assert.ok(Date.now() - started < 3000);
    assert.equal(s.seen.length, 1);
  });

  it('times out when headers arrive but the body stalls', async () => {
    const s = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': keepalive\n\n');
    });
    const r = await probeMcp(s.url, SECRET, { timeoutMs: 400 });
    assert.equal(r.status, 'timeout');
    assert.equal(s.seen.length, 1);
  });

  it('reports a connection closed before any response, with a single request', async () => {
    const s = await serve((req) => req.socket.destroy());
    const r = await probeMcp(s.url, SECRET, { timeoutMs: 3000 });
    assert.ok(['closed', 'unreachable'].includes(r.status), r.status);
    assert.notEqual(r.status, 'ok');
    assert.equal(s.seen.length, 1);
  });

  it('reports an empty response and a stream that ends without a response', async () => {
    const empty = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end();
    });
    assert.equal((await probeMcp(empty.url, SECRET)).status, 'closed');
    const partial = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end('event: message\n');
    });
    assert.equal((await probeMcp(partial.url, SECRET)).status, 'bad-response');
  });

  it('reports malformed JSON, JSON that is not an MCP response, and oversized bodies', async () => {
    const bad = await serve((_q, res) => {
      res.setHeader('content-type', 'application/json');
      res.end('{"jsonrpc": "2.0", "id": 1, "result": ');
    });
    assert.equal((await probeMcp(bad.url, SECRET)).status, 'bad-response');
    const wrong = await serve((_q, res) => json(res, { hello: 'world' }));
    assert.equal((await probeMcp(wrong.url, SECRET)).status, 'bad-response');
    const noResult = await serve((_q, res, e) => json(res, { jsonrpc: '2.0', id: e.rpc?.id }));
    assert.equal((await probeMcp(noResult.url, SECRET)).status, 'bad-response');
    const huge = await serve((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`: ${'x'.repeat(MAX_RESPONSE_BYTES + 10)}\n\n`);
    });
    const r = await probeMcp(huge.url, SECRET, { timeoutMs: 4000 });
    assert.equal(r.status, 'bad-response');
    assert.match(r.message, /larger than 1 MiB/);
  });

  it('distinguishes missing credentials from rejected credentials', async () => {
    const s = await serve((req, res) => {
      const auth = req.headers['authorization'];
      if (auth !== `Bearer ${SECRET}`) {
        res.statusCode = 401;
        res.end();
      } else json(res, initOk());
    });
    const missing = await probeMcp(s.url, undefined);
    assert.equal(missing.status, 'unauthorized');
    assert.match(missing.message, /none was available/);
    const wrong = await probeMcp(s.url, 'wrong-token-value');
    assert.equal(wrong.status, 'unauthorized');
    assert.match(wrong.message, /rejected the credentials/);
    assert.ok(!wrong.message.includes('wrong-token-value'));
    assert.equal((await probeMcp(s.url, SECRET)).status, 'ok');
  });

  it('never returns the token, even when the server echoes it back', async () => {
    const echo = await serve((_q, res, e) => json(res, { jsonrpc: '2.0', id: e.rpc?.id, error: { code: -32000, message: `bad Authorization: Bearer ${SECRET} (${SECRET})` } }));
    const r = await probeMcp(echo.url, SECRET);
    assert.ok(!JSON.stringify(r).includes(SECRET));
    const refused = await serve(() => undefined);
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise((resolve) => s.close(resolve));
    }
    const u = await probeMcp(`${refused.url}?token=${SECRET}`, SECRET, { timeoutMs: 1500 });
    assert.ok(!JSON.stringify(u).includes(SECRET));
  });

  it('sanitizes server-provided text', async () => {
    const s = await serve((_q, res, e) => json(res, { jsonrpc: '2.0', id: e.rpc?.id, error: { code: -1, message: `line1\nline2\u001b[31m${'x'.repeat(500)}` } }));
    const r = await probeMcp(s.url, SECRET);
    assert.ok(!/[\u0000-\u001f]/.test(r.message));
    assert.ok(r.message.length < 300);
  });
});
