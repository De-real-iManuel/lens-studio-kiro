import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, it } from 'node:test';
import { extractMessage, probeMcp } from '../src/detection/mcp.js';
import { SECRET } from './helpers.js';

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => handler(req, res, body));
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

const result = (id = 1) => ({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'Lens Studio', version: '5.26' } } });

describe('MCP handshake probe', () => {
  it('succeeds against a JSON server and sends the bearer token only in the header', async () => {
    let seenAuth = '';
    let seenBody = '';
    const url = await serve((req, res, body) => {
      seenAuth = String(req.headers['authorization']);
      seenBody = body;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result()));
    });
    const r = await probeMcp(url, SECRET);
    assert.equal(r.status, 'ok');
    assert.equal(r.serverName, 'Lens Studio');
    assert.equal(seenAuth, `Bearer ${SECRET}`);
    assert.ok(!seenBody.includes(SECRET));
    assert.equal(JSON.parse(seenBody).method, 'initialize');
  });

  it('does not hang when the server keeps an event stream open after answering', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`event: message\ndata: ${JSON.stringify(result())}\n\n`); // never ends the response
    });
    const started = Date.now();
    const r = await probeMcp(url, SECRET, { timeoutMs: 3000 });
    assert.equal(r.status, 'ok');
    assert.ok(Date.now() - started < 2500);
  });

  it('reports rejected credentials without echoing the token', async () => {
    const url = await serve((_q, res) => {
      res.statusCode = 401;
      res.end('nope');
    });
    const r = await probeMcp(url, SECRET);
    assert.equal(r.status, 'unauthorized');
    assert.ok(!JSON.stringify(r).includes(SECRET));
  });

  it('reports an unreachable endpoint with a clear message', async () => {
    const url = await serve((_q, res) => res.end());
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise((r) => s.close(r));
    }
    const r = await probeMcp(url, SECRET, { timeoutMs: 1500 });
    assert.equal(r.status, 'unreachable');
    assert.match(r.message, /Lens Studio/);
    assert.ok(!r.message.includes(SECRET));
  });

  it('reports a non-MCP answer', async () => {
    const url = await serve((_q, res) => res.end('<html>hi</html>'));
    assert.equal((await probeMcp(url, SECRET)).status, 'bad-response');
  });

  it('retries with an older protocol version when the server objects', async () => {
    const versions: string[] = [];
    const url = await serve((_q, res, body) => {
      const v = JSON.parse(body).params.protocolVersion as string;
      versions.push(v);
      res.setHeader('content-type', 'application/json');
      if (v === '2024-11-05') res.end(JSON.stringify(result()));
      else res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: `Unsupported protocol version ${v}` } }));
    });
    const r = await probeMcp(url, SECRET);
    assert.equal(r.status, 'ok');
    assert.deepEqual(versions, ['2025-06-18', '2025-03-26', '2024-11-05']);
  });
});

describe('message extraction', () => {
  it('handles plain JSON, partial JSON and SSE', () => {
    assert.deepEqual(extractMessage('{"a":1}', 'application/json'), { a: 1 });
    assert.equal(extractMessage('{"a":', 'application/json'), undefined);
    assert.deepEqual(extractMessage('event: message\ndata: {"a":2}\n\n', 'text/event-stream'), { a: 2 });
    assert.equal(extractMessage('data: {"a":', 'text/event-stream'), undefined);
  });
});
