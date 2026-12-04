// Hosted mode: the MCP over Streamable HTTP, as one stateless web handler
// (Request in, Response out). netlify/functions/mcp.mjs serves it at /mcp.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer } from './server.js';

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers':
    'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id, x-orionedits-license',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export async function handleMcpRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (req.method !== 'POST') {
    // A person opening /mcp in a browser gets the setup page.
    if (req.method === 'GET' && (req.headers.get('accept') ?? '').includes('text/html')) {
      return Response.redirect(new URL('/', url).toString(), 302);
    }
    // Stateless server: no long-lived SSE stream (it would only run until the function times out).
    // The MCP spec allows 405 here; clients then use POST only.
    return withCors(
      new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Send MCP requests with POST.' }, id: null }), {
        status: 405,
        headers: { 'content-type': 'application/json', allow: 'POST, OPTIONS' },
      })
    );
  }

  const server = createServer({
    mode: 'hosted',
    origin: url.origin,
    licenseKey: req.headers.get('x-orionedits-license') ?? undefined,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return withCors(await transport.handleRequest(req));
  } finally {
    await server.close().catch(() => {});
  }
}
