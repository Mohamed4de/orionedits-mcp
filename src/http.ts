// Hosted mode: the MCP over Streamable HTTP and its OAuth sign-in, as one stateless web handler
// (Request in, Response out). netlify/functions/mcp.mjs serves it on every path in ROUTES.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer } from './server.js';
import {
  authorizationServerMetadata,
  authorize,
  checkBearer,
  mcpUrl,
  protectedResourceMetadata,
  register,
  token,
} from './oauth.js';
import { errorPage } from './pages.js';

/** Every path this handler serves. netlify/functions/mcp.mjs lists the same ones (a test checks). */
export const ROUTES = [
  '/mcp',
  '/authorize',
  '/token',
  '/register',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp',
];

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers':
    'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id, x-orionedits-license',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version, www-authenticate',
  'access-control-max-age': '86400',
};

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function metadata(req: Request, body: unknown): Response {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'invalid_request' }, { allow: 'GET, OPTIONS' });
  return json(200, body, { 'cache-control': 'public, max-age=300' });
}

export async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  const origin = url.origin;
  try {
    if (path === '/authorize') return await authorize(req, origin); // a page in the browser, not an API
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    switch (path) {
      case '/mcp':
        return withCors(await mcp(req, url));
      case '/register':
        return withCors(await register(req));
      case '/token':
        return withCors(await token(req, origin));
      case '/.well-known/oauth-protected-resource':
        return withCors(metadata(req, protectedResourceMetadata(origin, origin)));
      case '/.well-known/oauth-protected-resource/mcp':
        return withCors(metadata(req, protectedResourceMetadata(origin, mcpUrl(origin))));
      case '/.well-known/oauth-authorization-server':
      case '/.well-known/oauth-authorization-server/mcp':
        return withCors(metadata(req, authorizationServerMetadata(origin)));
      default:
        return withCors(json(404, { error: 'not_found' }));
    }
  } catch (err) {
    console.error('[orionedits]', err);
    const message = err instanceof Error ? err.message : String(err);
    if (path === '/authorize') return errorPage(500, 'Sign-in is not available', message);
    return withCors(json(500, { error: 'server_error', error_description: message }));
  }
}

/** The earlier name, kept for anything that still imports it. */
export const handleMcpRequest = handleRequest;

async function mcp(req: Request, url: URL): Promise<Response> {
  // A person opening /mcp in a browser gets the setup page.
  if (req.method === 'GET' && (req.headers.get('accept') ?? '').includes('text/html')) {
    return Response.redirect(new URL('/', url).toString(), 302);
  }

  const auth = await checkBearer(req, url.origin);
  if (!auth.ok) return auth.response;

  if (req.method !== 'POST') {
    // Stateless server: no long-lived SSE stream (it would only run until the function times out).
    // The MCP spec allows 405 here; clients then use POST only.
    return json(405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Send MCP requests with POST.' }, id: null }, {
      allow: 'POST, OPTIONS',
    });
  }

  const server = createServer({
    mode: 'hosted',
    origin: url.origin,
    licenseKey: auth.licenseKey ?? req.headers.get('x-orionedits-license') ?? undefined,
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } finally {
    await server.close().catch(() => {});
  }
}
