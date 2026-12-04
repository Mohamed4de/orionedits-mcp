// OAuth 2.1 sign-in for the hosted MCP: discovery, registration, consent, tokens, and the
// official MCP SDK client doing the whole flow by itself. All in-process, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { ROUTES } from '../dist/http.js';
import { config } from '../netlify/functions/mcp.mjs';
import { MCP, ORIGIN, REDIRECT, authorizeUrl, call, consent, fetchHandler, pkce, register, signIn, tokenRequest } from './helpers.mjs';

const GEMINI_REDIRECTS = [
  'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-orionedits',
  'https://oauth-redirect-sandbox.googleusercontent.com/r/user_bound_custom-mcp-orionedits',
  'https://oauth-redirect-test.googleusercontent.com/r/user_bound_custom-mcp-orionedits',
  'https://oauth-redirect.googleusercontent.com/a/user_bound_custom-mcp-orionedits',
  'https://oauth-redirect-sandbox.googleusercontent.com/a/user_bound_custom-mcp-orionedits',
  'https://oauth-redirect-test.googleusercontent.com/a/user_bound_custom-mcp-orionedits',
];

const initialize = (token, origin = ORIGIN) =>
  call(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    }),
  });

/** Run fn with the clock moved forward. */
async function later(seconds, fn) {
  const real = Date.now;
  Date.now = () => real() + seconds * 1000;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test('without a token /mcp answers 401 with the OAuth challenge Gemini follows', async () => {
  const res = await initialize();
  assert.equal(res.status, 401);
  const challenge = res.headers.get('www-authenticate') ?? '';
  assert.match(challenge, /^Bearer /);
  assert.ok(challenge.includes(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`));
  assert.ok(!challenge.includes('error='), 'no error code when no credentials were sent (RFC 6750)');
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal((await res.json()).error, 'unauthorized');
});

test('discovery: protected resource and authorization server metadata', async () => {
  const prm = await call(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
  assert.equal(prm.status, 200);
  const r = await prm.json();
  assert.equal(r.resource, MCP);
  assert.deepEqual(r.authorization_servers, [ORIGIN]);
  const root = await (await call(`${ORIGIN}/.well-known/oauth-protected-resource`)).json();
  assert.equal(root.resource, ORIGIN);

  for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp']) {
    const res = await call(`${ORIGIN}${path}`);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const m = await res.json();
    assert.equal(m.issuer, ORIGIN);
    assert.equal(m.authorization_endpoint, `${ORIGIN}/authorize`);
    assert.equal(m.token_endpoint, `${ORIGIN}/token`);
    assert.equal(m.registration_endpoint, `${ORIGIN}/register`, 'Gemini needs DCR');
    assert.deepEqual(m.response_types_supported, ['code']);
    assert.deepEqual(m.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(m.grant_types_supported, ['authorization_code', 'refresh_token']);
  }
  assert.equal((await call(`${ORIGIN}/.well-known/oauth-authorization-server`, { method: 'OPTIONS' })).status, 204);
});

test('registration: Gemini-style confidential client, public client, and bad redirect URIs', async () => {
  const gemini = await register({ client_name: 'Gemini', redirect_uris: GEMINI_REDIRECTS, token_endpoint_auth_method: 'client_secret_post' });
  assert.equal(gemini.res.status, 201);
  assert.ok(gemini.body.client_id.length < 600, `client_id stays short (${gemini.body.client_id.length})`);
  assert.ok(gemini.body.client_secret);
  assert.equal(gemini.body.client_secret_expires_at, 0);
  assert.deepEqual(gemini.body.redirect_uris, GEMINI_REDIRECTS);
  assert.equal(gemini.body.token_endpoint_auth_method, 'client_secret_post');

  const pub = await register();
  assert.equal(pub.res.status, 201);
  assert.equal(pub.body.client_secret, undefined);
  assert.equal(pub.body.token_endpoint_auth_method, 'none');

  const unnamed = await register({ token_endpoint_auth_method: undefined });
  assert.equal(unnamed.body.token_endpoint_auth_method, 'client_secret_basic', 'RFC 7591 default');
  assert.ok(unnamed.body.client_secret);

  for (const redirect_uris of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://a.example/cb#x'], [], 'https://a.example']) {
    const bad = await register({ redirect_uris });
    assert.equal(bad.res.status, 400, JSON.stringify(redirect_uris));
    assert.equal(bad.body.error, 'invalid_redirect_uri');
  }
  const custom = await register({ redirect_uris: ['cursor://anysphere.cursor-retrieval/oauth/callback', 'http://127.0.0.1/cb'] });
  assert.equal(custom.res.status, 201);
  const notJson = await call(`${ORIGIN}/register`, { method: 'POST', body: 'x' });
  assert.equal(notJson.status, 400);
});

test('consent page: escaped app name, return address, no CSP form-action, unknown apps refused', async () => {
  const { body: client } = await register({ client_name: '<b>Sneaky</b>' });
  const { challenge } = pkce();
  const page = await call(authorizeUrl(client, { challenge }));
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('&lt;b&gt;Sneaky&lt;/b&gt;'));
  assert.ok(!html.includes('<b>Sneaky</b>'));
  assert.ok(html.includes('this computer (localhost:4321)'));
  assert.match(html, /<button class="allow"[^>]*value="allow"/);
  const csp = page.headers.get('content-security-policy') ?? '';
  assert.match(csp, /frame-ancestors 'none'/);
  assert.ok(!csp.includes('form-action'), 'form-action would block the redirect chain through Google');
  assert.equal(page.headers.get('cache-control'), 'no-store');

  const unknown = await call(authorizeUrl({ client_id: 'nope', redirect_uris: [REDIRECT] }, { challenge }));
  assert.equal(unknown.status, 400);
  assert.equal(unknown.headers.get('location'), null);
  const wrongReturn = await call(authorizeUrl(client, { challenge, redirectUri: 'https://evil.example/cb' }));
  assert.equal(wrongReturn.status, 400);
  assert.equal(wrongReturn.headers.get('location'), null, 'never redirect to an unregistered address');

  // Loopback redirects match on any port (RFC 8252).
  const otherPort = await call(authorizeUrl(client, { challenge, redirectUri: 'http://localhost:9999/callback' }));
  assert.equal(otherPort.status, 200);
});

test('authorize sends request errors back to the app with state', async () => {
  const { body: client } = await register();
  const { challenge } = pkce();
  const cases = [
    [authorizeUrl(client, { challenge: undefined }), 'invalid_request'],
    [authorizeUrl(client, { challenge, extra: { code_challenge_method: 'plain' } }), 'invalid_request'],
    [authorizeUrl(client, { challenge, extra: { response_type: 'token' } }), 'unsupported_response_type'],
    [authorizeUrl(client, { challenge, resource: 'https://other.example/mcp' }), 'invalid_target'],
  ];
  for (const [url, error] of cases) {
    const res = await call(url);
    assert.equal(res.status, 302, url);
    const loc = new URL(res.headers.get('location'));
    assert.equal(`${loc.origin}${loc.pathname}`, REDIRECT);
    assert.equal(loc.searchParams.get('error'), error);
    assert.equal(loc.searchParams.get('state'), 'st-123');
    assert.equal(loc.searchParams.get('iss'), ORIGIN);
  }
  // A resource of the bare origin (from the root metadata document) is fine.
  assert.equal((await call(authorizeUrl(client, { challenge, resource: ORIGIN }))).status, 200);
  assert.equal((await call(authorizeUrl(client, { challenge, resource: null }))).status, 200);
});

test('Allow returns a code with the long state and iss; Cancel returns access_denied', async () => {
  const { body: client } = await register({ redirect_uris: [...GEMINI_REDIRECTS, 'https://app.example/cb?keep=1'] });
  const { challenge } = pkce();
  const state = 'S'.repeat(1400);
  const allow = await consent(authorizeUrl(client, { challenge, state }));
  assert.equal(allow.res.status, 303);
  assert.ok(allow.location.href.startsWith(`${GEMINI_REDIRECTS[0]}?code=`));
  assert.equal(allow.location.searchParams.get('state'), state);
  assert.equal(allow.location.searchParams.get('iss'), ORIGIN);

  const kept = await consent(authorizeUrl(client, { challenge, redirectUri: 'https://app.example/cb?keep=1' }));
  assert.match(kept.location.href, /^https:\/\/app\.example\/cb\?keep=1&code=/);

  const cancel = await consent(authorizeUrl(client, { challenge }), { decision: 'deny' });
  assert.equal(cancel.location.searchParams.get('error'), 'access_denied');
  assert.equal(cancel.location.searchParams.get('code'), null);

  // A consent page left open for more than 30 minutes no longer works.
  const page = await (await call(authorizeUrl(client, { challenge }))).text();
  const request = page.match(/name="request" value="([^"]+)"/)[1];
  const late = await later(31 * 60, () =>
    call(`${ORIGIN}/authorize`, { method: 'POST', body: new URLSearchParams({ request, decision: 'allow' }) })
  );
  assert.equal(late.status, 400);
});

test('token endpoint checks PKCE, client, redirect URI, secret and expiry', async () => {
  const { body: client } = await register();
  const { body: other } = await register();
  const fresh = async () => {
    const { verifier, challenge } = pkce();
    const { location } = await consent(authorizeUrl(client, { challenge }));
    return { verifier, code: location.searchParams.get('code') };
  };
  const base = (c) => ({ grant_type: 'authorization_code', code: c.code, code_verifier: c.verifier, client_id: client.client_id, redirect_uri: REDIRECT });

  let c = await fresh();
  let r = await tokenRequest({ ...base(c), code_verifier: pkce().verifier });
  assert.equal(r.res.status, 400);
  assert.equal(r.body.error, 'invalid_grant');
  r = await tokenRequest({ ...base(c), client_id: other.client_id });
  assert.equal(r.body.error, 'invalid_grant');
  r = await tokenRequest({ ...base(c), redirect_uri: 'http://localhost:4321/other' });
  assert.equal(r.body.error, 'invalid_grant');
  r = await tokenRequest({ ...base(c), code_verifier: '' });
  assert.equal(r.body.error, 'invalid_request');
  r = await tokenRequest({ ...base(c), client_id: 'not-a-client' });
  assert.equal(r.res.status, 401);
  assert.equal(r.body.error, 'invalid_client');
  r = await tokenRequest({ ...base(c), resource: 'https://other.example/mcp' });
  assert.equal(r.body.error, 'invalid_target');
  r = await later(6 * 60, () => tokenRequest(base(c)));
  assert.equal(r.body.error, 'invalid_grant', 'codes last 5 minutes');
  r = await tokenRequest({ ...base(c), grant_type: 'password' });
  assert.equal(r.body.error, 'unsupported_grant_type');

  r = await tokenRequest({ ...base(c), resource: MCP });
  assert.equal(r.res.status, 200);
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  assert.equal(r.body.token_type, 'Bearer');
  assert.equal(r.body.expires_in, 86400);
  assert.equal(r.body.scope, 'mcp');
  assert.ok(r.body.access_token && r.body.refresh_token);

  // Confidential clients: Basic auth or client_secret_post; a wrong secret is refused.
  const { body: conf } = await register({ token_endpoint_auth_method: 'client_secret_basic' });
  const confCode = async () => {
    const { verifier, challenge } = pkce();
    const { location } = await consent(authorizeUrl(conf, { challenge }));
    return { grant_type: 'authorization_code', code: location.searchParams.get('code'), code_verifier: verifier, redirect_uri: REDIRECT };
  };
  const basic = (secret) => ({ authorization: `Basic ${Buffer.from(`${conf.client_id}:${secret}`).toString('base64')}` });
  r = await tokenRequest(await confCode(), { headers: basic('wrong') });
  assert.equal(r.res.status, 401);
  assert.match(r.res.headers.get('www-authenticate') ?? '', /^Basic/);
  r = await tokenRequest(await confCode(), { headers: basic(conf.client_secret) });
  assert.equal(r.res.status, 200);
  r = await tokenRequest({ ...(await confCode()), client_id: conf.client_id, client_secret: conf.client_secret });
  assert.equal(r.res.status, 200);
  r = await tokenRequest({ ...(await confCode()), client_id: conf.client_id, client_secret: 'wrong' });
  assert.equal(r.res.status, 401);
});

test('refresh keeps the same refresh token (Gemini persistent linking) and the new access token works', async () => {
  const first = await signIn();
  const refresh = (rt = first.refresh_token, client = first.client) =>
    tokenRequest({ grant_type: 'refresh_token', refresh_token: rt, client_id: client.client_id });
  const a = await later(2, () => refresh());
  assert.equal(a.res.status, 200);
  assert.equal(a.body.refresh_token, first.refresh_token);
  assert.notEqual(a.body.access_token, first.access_token);
  const b = await refresh(a.body.refresh_token);
  assert.equal(b.body.refresh_token, first.refresh_token);
  assert.equal((await initialize(b.body.access_token)).status, 200);

  const { body: stranger } = await register();
  assert.equal((await refresh(first.refresh_token, stranger)).body.error, 'invalid_grant');
  assert.equal((await refresh(first.access_token)).body.error, 'invalid_grant', 'an access token is not a refresh token');
});

test('/mcp accepts only valid, unexpired tokens issued for this server', async () => {
  const { access_token, refresh_token } = await signIn();
  assert.equal((await initialize(access_token)).status, 200);

  const tampered = access_token.slice(0, 20) + (access_token[20] === 'A' ? 'B' : 'A') + access_token.slice(21);
  const bad = await initialize(tampered);
  assert.equal(bad.status, 401);
  assert.match(bad.headers.get('www-authenticate') ?? '', /error="invalid_token"/);
  assert.equal((await initialize(refresh_token)).status, 401, 'a refresh token is not an access token');

  const expired = await later(25 * 60 * 60, () => initialize(access_token));
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get('www-authenticate') ?? '', /expired/);

  const elsewhere = await signIn({ origin: 'https://another-host.example' });
  assert.equal((await initialize(elsewhere.access_token)).status, 401, 'audience is checked');
  assert.equal((await initialize(elsewhere.access_token, 'https://another-host.example')).status, 200);
});

test('a licence key typed at sign-in reaches the tools', async () => {
  const connectWith = async (token) => {
    const client = new Client({ name: 'lic', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(MCP), { fetch: fetchHandler, requestInit: { headers: { authorization: `Bearer ${token}` } } })
    );
    const status = JSON.parse((await client.callTool({ name: 'license_status', arguments: {} })).content[0].text);
    await client.close();
    return status;
  };
  const withKey = await connectWith((await signIn({ license: 'ABCD-1234-EFGH-5678' })).access_token);
  assert.equal(withKey.keyReceived, true);
  assert.equal(withKey.status, 'coming-soon');
  const withoutKey = await connectWith((await signIn()).access_token);
  assert.equal(withoutKey.keyReceived, false);
});

test('the official MCP SDK client signs in by itself: discovery, registration, consent, token', async () => {
  const saved = {};
  let code;
  const provider = {
    get redirectUrl() {
      return REDIRECT;
    },
    get clientMetadata() {
      return { client_name: 'SDK client', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
    },
    state: () => 'sdk-state',
    clientInformation: () => saved.client,
    saveClientInformation: (info) => void (saved.client = info),
    tokens: () => saved.tokens,
    saveTokens: (t) => void (saved.tokens = t),
    saveCodeVerifier: (v) => void (saved.verifier = v),
    codeVerifier: () => saved.verifier,
    async redirectToAuthorization(url) {
      // The browser: open the consent page and press Allow.
      assert.equal(url.searchParams.get('resource'), MCP);
      const { location } = await consent(url.toString());
      assert.equal(location.searchParams.get('state'), 'sdk-state');
      code = location.searchParams.get('code');
    },
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(MCP), { authProvider: provider, fetch: fetchHandler });

  const first = transport();
  await assert.rejects(new Client({ name: 'sdk', version: '1.0.0' }).connect(first), UnauthorizedError);
  assert.ok(saved.client?.client_id, 'registered itself');
  assert.ok(code, 'got a code from the consent page');
  await first.finishAuth(code);
  assert.ok(saved.tokens?.access_token && saved.tokens.refresh_token);

  const client = new Client({ name: 'sdk', version: '1.0.0' });
  await client.connect(transport());
  assert.equal((await client.listTools()).tools.length, 7);
  await client.close();
});

test('netlify function routes match the handler routes', () => {
  assert.deepEqual([...config.path].sort(), [...ROUTES].sort());
});
