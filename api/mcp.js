// MCP endpoint (Streamable HTTP, JSON responses): POST JSON-RPC messages to /api/mcp.
// GET /api/mcp returns a short status so you can check the deployment in a browser.
import { handlePayload, SERVER_INFO, PROTOCOL_VERSION, TOOLS } from '../lib/mcp.js';
import { isConnected } from '../lib/actions.js';

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!raw) for await (const chunk of req) raw += chunk;
  return JSON.parse(raw);
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'GET') {
    return res.status(200).json({
      server: SERVER_INFO,
      protocolVersion: PROTOCOL_VERSION,
      transport: 'POST JSON-RPC 2.0 to this URL',
      tools: TOOLS.map(t => ({ name: t.name, needs_approval: !t.annotations.readOnlyHint })),
      google_connected: isConnected(),
      gemini_key_set: Boolean(process.env.GEMINI_API_KEY),
    });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  let payload;
  try { payload = await readBody(req); } catch {
    return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const out = await handlePayload(payload);
  if (out === null) return res.status(202).end();
  return res.status(200).json(out);
}
