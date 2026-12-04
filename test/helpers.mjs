// Shared helpers for the hosted tests: drive the handler in-process, the way an app and a
// browser would, without a server or network.
import { createHash, randomBytes } from 'node:crypto';
import { handleRequest } from '../dist/http.js';

process.env.OAUTH_SECRET ??= 'orionedits-test-secret-0123456789abcdef';

export const ORIGIN = 'https://orionedits-mcp.example';
export const MCP = `${ORIGIN}/mcp`;
export const REDIRECT = 'http://localhost:4321/callback';

export const call = (url, init) => handleRequest(new Request(url, init));
export const fetchHandler = (url, init) => handleRequest(new Request(url, init));

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export async function register(meta = {}, origin = ORIGIN) {
  const res = await call(`${origin}/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Test app', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', ...meta }),
  });
  return { res, body: await res.json() };
}

export function authorizeUrl(client, { redirectUri = client.redirect_uris[0], challenge, state = 'st-123', resource, origin = ORIGIN, extra = {} } = {}) {
  const params = {
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'mcp',
    ...(resource === undefined ? { resource: `${origin}/mcp` } : resource === null ? {} : { resource }),
    ...extra,
  };
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined));
  return `${origin}/authorize?${q}`;
}

/** Open the consent page like a browser, then press Allow (or Cancel). */
export async function consent(url, { decision = 'allow', license, origin = ORIGIN } = {}) {
  const page = await call(url);
  const html = await page.text();
  const request = html.match(/name="request" value="([^"]+)"/)?.[1];
  if (!request) return { page, html };
  const form = new URLSearchParams({ request, decision });
  if (license) form.set('license', license);
  const res = await call(`${origin}/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const location = res.headers.get('location');
  return { page, html, res, location: location ? new URL(location) : undefined };
}

export async function tokenRequest(params, { headers = {}, origin = ORIGIN } = {}) {
  const res = await call(`${origin}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(params),
  });
  return { res, body: await res.json() };
}

/** The whole sign-in, as an MCP app does it. Returns the client and the token response. */
export async function signIn({ license, origin = ORIGIN } = {}) {
  const { body: client } = await register({}, origin);
  const { verifier, challenge } = pkce();
  const { location } = await consent(authorizeUrl(client, { challenge, origin }), { license, origin });
  const { body } = await tokenRequest(
    {
      grant_type: 'authorization_code',
      code: location.searchParams.get('code'),
      code_verifier: verifier,
      client_id: client.client_id,
      redirect_uri: client.redirect_uris[0],
      resource: `${origin}/mcp`,
    },
    { origin }
  );
  return { client, ...body };
}
