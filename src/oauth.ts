// OAuth 2.1 for the hosted MCP.
//
// Apps that only connect to OAuth servers (Gemini, claude.ai connectors, ChatGPT) need it, and
// every MCP client with remote-server support handles it. There are no accounts: the sign-in is
// one "Allow" click, with an optional Premium licence key.
//
// Nothing is stored per user. Client ids, codes and tokens are sealed with AES-256-GCM under a
// key derived from one secret:
//   1. OAUTH_SECRET, if set (32+ characters);
//   2. on Netlify, a key made on first use and kept in Netlify Blobs (it survives deploys);
//   3. anywhere else (npm run serve, tests), a key that lasts until the process stops.
// Changing the secret signs every app out; each one signs in again on its next request.
//
// Standards: RFC 9728 protected resource metadata, RFC 8414 server metadata, RFC 7591 dynamic
// client registration, RFC 7636 PKCE (S256 only), RFC 8707 resource indicators, RFC 9207 `iss`.
// Gemini (developers.google.com/connected-apps/mcp/oauth) also needs the registration endpoint in
// the metadata, and refresh tokens that do not rotate: a refresh returns the same refresh token.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { consentPage, errorPage } from './pages.js';

export const SCOPE = 'mcp';
export const ACCESS_TTL = 24 * 60 * 60;
const CODE_TTL = 5 * 60;
const CONSENT_TTL = 30 * 60;
const MAX_BODY = 64 * 1024;

const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;
type AuthMethod = (typeof AUTH_METHODS)[number];
type Kind = 'client' | 'consent' | 'code' | 'access' | 'refresh';

/** A registered app: its name, its redirect URIs (as match keys) and how it authenticates. */
interface ClientClaims { n: string; r: string[]; m: AuthMethod; t: number }
/** A sign-in waiting on the consent page. */
interface ConsentClaims { c: string; r: string; s?: string; ch: string; sc: string; a: string; e: number }
/** An authorization code. */
interface CodeClaims { c: string; r: string; ch: string; sc: string; a: string; l?: string; e: number }
/** What a refresh token grants. It does not expire; a new secret ends it. */
interface GrantClaims { c: string; sc: string; a: string; l?: string; t: number }
interface AccessClaims extends GrantClaims { e: number }

// ---------- keys ----------

interface Keys { seal: Buffer; clientSecret: Buffer }
let keys: Promise<Keys> | undefined;

function oauthKeys(): Promise<Keys> {
  keys ??= loadSecret()
    .then((secret) => {
      const derive = (info: string) => Buffer.from(hkdfSync('sha256', secret, 'orionedits-oauth', info, 32));
      return { seal: derive('seal-v1'), clientSecret: derive('client-secret-v1') };
    })
    .catch((err: unknown) => {
      keys = undefined; // try again on the next request
      throw err;
    });
  return keys;
}

function onNetlify(): boolean {
  const g = globalThis as { Netlify?: unknown; netlifyBlobsContext?: unknown };
  return g.Netlify !== undefined || g.netlifyBlobsContext !== undefined || Boolean(process.env.NETLIFY_BLOBS_CONTEXT);
}

async function loadSecret(): Promise<string> {
  const fromEnv = process.env.OAUTH_SECRET?.trim();
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('OAUTH_SECRET is too short. Use at least 32 random characters.');
    return fromEnv;
  }
  if (onNetlify()) return netlifySecret();
  console.warn('[orionedits] OAUTH_SECRET is not set, so sign-ins last only until this process stops.');
  return randomBytes(32).toString('base64url');
}

/** A key made on first use and kept in Netlify Blobs, so sign-ins survive deploys. */
async function netlifySecret(): Promise<string> {
  try {
    const { getStore } = await import('@netlify/blobs');
    const store = getStore('orionedits-oauth', { consistency: 'strong' });
    const saved = await store.get('secret', { type: 'text' });
    if (saved) return saved;
    const fresh = randomBytes(32).toString('base64url');
    if ((await store.set('secret', fresh, { onlyIfNew: true })).modified) return fresh;
    const first = await store.get('secret', { type: 'text' }); // another instance saved one first
    if (first) return first;
    throw new Error('the saved key could not be read back');
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new Error(`Sign-in is not set up (${why}). In Netlify, set OAUTH_SECRET to 32+ random characters and redeploy.`);
  }
}

// ---------- sealed values ----------

const aad = (kind: Kind) => Buffer.from(`orionedits/${kind}/v1`);

function seal(k: Keys, kind: Kind, claims: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k.seal, iv);
  cipher.setAAD(aad(kind));
  const body = Buffer.concat([cipher.update(JSON.stringify(claims), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
}

function unseal<T>(k: Keys, kind: Kind, value: string | null | undefined): T | null {
  if (!value || value.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const raw = Buffer.from(value, 'base64url');
  if (raw.length <= 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', k.seal, raw.subarray(0, 12));
    decipher.setAAD(aad(kind));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    const text = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

// ---------- small helpers ----------

const now = () => Math.floor(Date.now() / 1000);
const sha256 = (s: string) => createHash('sha256').update(s).digest('base64url');
/** Codes and tokens are bound to this fingerprint of the client id. */
const clientKey = (clientId: string) => sha256(clientId).slice(0, 22);
const secretFor = (k: Keys, clientId: string) => createHmac('sha256', k.clientSecret).update(clientId).digest('base64url');

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const mcpUrl = (origin: string) => `${origin}/mcp`;

/** The MCP URL a `resource` parameter names (RFC 8707), or null if it names another server. */
function audienceFor(resource: string | null, origin: string): string | null {
  if (resource === null || resource === '') return mcpUrl(origin);
  let u: URL;
  try {
    u = new URL(resource);
  } catch {
    return null;
  }
  const path = u.pathname.replace(/\/+$/, '');
  return u.origin === origin && !u.search && !u.hash && (path === '' || path === '/mcp') ? mcpUrl(origin) : null;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

async function readBody(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const text = await req.text();
  return text.length > MAX_BODY ? null : text;
}

/** A form body, or a JSON one for lenient clients. */
async function readParams(req: Request): Promise<URLSearchParams | null> {
  const text = await readBody(req);
  if (text === null) return null;
  if (!(req.headers.get('content-type') ?? '').includes('json')) return new URLSearchParams(text);
  try {
    const obj: unknown = JSON.parse(text);
    if (!obj || typeof obj !== 'object') return null;
    const params = new URLSearchParams();
    for (const [key, v] of Object.entries(obj)) if (typeof v === 'string' || typeof v === 'number') params.set(key, String(v));
    return params;
  } catch {
    return null;
  }
}

// ---------- redirect URIs ----------

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const BLOCKED_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ws:', 'wss:', 'ftp:']);

/** Why a redirect URI cannot be registered, or null if it can. */
function redirectUriProblem(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 2000) return 'must be a URL of at most 2000 characters';
  if (raw.includes('#')) return 'must not have a fragment';
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'is not a valid URL';
  }
  if (BLOCKED_SCHEMES.has(u.protocol)) return `cannot use ${u.protocol}`;
  if (u.protocol === 'http:' && !LOOPBACK.has(u.hostname)) return 'must use https (http is for localhost only)';
  return null;
}

/** Loopback redirects match on any port (RFC 8252); every other one must match exactly. */
function redirectKey(raw: string): string {
  let s = raw;
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) {
      u.port = '';
      s = u.href;
    }
  } catch {
    // compared as typed
  }
  return sha256(s).slice(0, 16);
}

/** Add query parameters to a redirect URI, keeping it exactly as registered. */
function withParams(uri: string, params: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, v] of Object.entries(params)) if (v !== undefined) q.set(key, v);
  const sep = !uri.includes('?') ? '?' : /[?&]$/.test(uri) ? '' : '&';
  return uri + sep + q.toString();
}

const redirect = (location: string, status: 302 | 303) =>
  new Response(null, { status, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });

function describeDestination(uri: string): string {
  try {
    const u = new URL(uri);
    if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) return `this computer (${u.host})`;
    if (u.protocol === 'https:') return u.hostname;
    return `the ${u.protocol.slice(0, -1)} app`;
  } catch {
    return 'the app';
  }
}

// ---------- discovery ----------

/** RFC 9728. `resource` is the origin for the root document and the MCP URL for /mcp. */
export function protectedResourceMetadata(origin: string, resource: string) {
  return {
    resource,
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'OrionEdits',
    resource_documentation: `${origin}/`,
  };
}

/** RFC 8414. Gemini reads this and needs registration_endpoint and response type "code". */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/authorize`,
    token_endpoint: `${origin}/token`,
    registration_endpoint: `${origin}/register`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: [...AUTH_METHODS],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${origin}/`,
  };
}

// ---------- registration (RFC 7591) ----------

const registrationError = (error: string, description: string) => json(400, { error, error_description: description });

export async function register(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'invalid_request', error_description: 'Use POST.' }, { allow: 'POST, OPTIONS' });
  let meta: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse((await readBody(req)) ?? '');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    meta = parsed as Record<string, unknown>;
  } catch {
    return registrationError('invalid_client_metadata', 'Send the client metadata as a JSON object.');
  }

  const uris = meta.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 20) {
    return registrationError('invalid_redirect_uri', 'redirect_uris must list 1 to 20 URLs.');
  }
  for (const uri of uris) {
    const problem = redirectUriProblem(uri);
    if (problem) return registrationError('invalid_redirect_uri', `${String(uri).slice(0, 200)} ${problem}.`);
  }
  const requested = meta.token_endpoint_auth_method;
  if (requested !== undefined && !AUTH_METHODS.includes(requested as AuthMethod)) {
    return registrationError('invalid_client_metadata', `token_endpoint_auth_method must be one of: ${AUTH_METHODS.join(', ')}.`);
  }
  if (meta.grant_types !== undefined && !(Array.isArray(meta.grant_types) && meta.grant_types.includes('authorization_code'))) {
    return registrationError('invalid_client_metadata', 'grant_types must include authorization_code.');
  }
  if (meta.response_types !== undefined && !(Array.isArray(meta.response_types) && meta.response_types.includes('code'))) {
    return registrationError('invalid_client_metadata', 'response_types must include code.');
  }

  // RFC 7591: an app that names no method gets client_secret_basic.
  const method = (requested as AuthMethod | undefined) ?? 'client_secret_basic';
  const name = typeof meta.client_name === 'string' ? meta.client_name.trim().slice(0, 80) : '';
  const issuedAt = now();
  const k = await oauthKeys();
  const clientId = seal(k, 'client', { n: name, r: (uris as string[]).map(redirectKey), m: method, t: issuedAt } satisfies ClientClaims);

  const body: Record<string, unknown> = {
    client_id: clientId,
    client_id_issued_at: issuedAt,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: method,
  };
  if (name) body.client_name = name;
  if (typeof meta.scope === 'string') body.scope = meta.scope;
  if (method !== 'none') {
    body.client_secret = secretFor(k, clientId);
    body.client_secret_expires_at = 0;
  }
  return json(201, body);
}

// ---------- authorization ----------

export async function authorize(req: Request, origin: string): Promise<Response> {
  if (req.method === 'POST') return decide(req, origin);
  if (req.method !== 'GET') return errorPage(405, 'Not available', 'Open this page from the app you are connecting.');

  const k = await oauthKeys();
  const p = new URL(req.url).searchParams;
  const clientId = p.get('client_id') ?? '';
  const client = unseal<ClientClaims>(k, 'client', clientId);
  if (!client) {
    return errorPage(400, 'This app is not registered', 'Its sign-in details are unknown or out of date. Remove OrionEdits from the app, add it again, and connect.');
  }
  const redirectUri = p.get('redirect_uri') ?? '';
  if (!redirectUri || !client.r.includes(redirectKey(redirectUri))) {
    return errorPage(400, 'Unknown return address', 'The app asked to come back to an address it did not register. Remove OrionEdits from the app and add it again.');
  }

  // From here on, problems go back to the app (RFC 6749 4.1.2.1).
  const state = p.get('state') ?? undefined;
  const fail = (error: string, description: string) =>
    redirect(withParams(redirectUri, { error, error_description: description, state, iss: origin }), 302);
  if (p.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');
  const challenge = p.get('code_challenge') ?? '';
  if (p.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9._~-]{43,128}$/.test(challenge)) {
    return fail('invalid_request', 'PKCE is required: send code_challenge with code_challenge_method=S256.');
  }
  const audience = audienceFor(p.get('resource'), origin);
  if (!audience) return fail('invalid_target', `This server's resource is ${mcpUrl(origin)}.`);
  const scope = (p.get('scope') ?? '').trim().slice(0, 500) || SCOPE;

  const consent = seal(k, 'consent', {
    c: clientKey(clientId),
    r: redirectUri,
    s: state,
    ch: challenge,
    sc: scope,
    a: audience,
    e: now() + CONSENT_TTL,
  } satisfies ConsentClaims);
  return consentPage({ appName: client.n, destination: describeDestination(redirectUri), request: consent });
}

/** The consent form posts here: Allow sends a code back to the app, Cancel sends access_denied. */
async function decide(req: Request, origin: string): Promise<Response> {
  const k = await oauthKeys();
  const form = await readParams(req);
  const c = unseal<ConsentClaims>(k, 'consent', form?.get('request'));
  if (!form || !c || c.e < now()) {
    return errorPage(400, 'This sign-in page expired', 'Go back to the app and connect OrionEdits again.');
  }
  if (form.get('decision') !== 'allow') {
    return redirect(withParams(c.r, { error: 'access_denied', error_description: 'Access was not allowed.', state: c.s, iss: origin }), 303);
  }
  const license = (form.get('license') ?? '').trim();
  const code = seal(k, 'code', {
    c: c.c,
    r: c.r,
    ch: c.ch,
    sc: c.sc,
    a: c.a,
    l: /^[\w.-]{4,200}$/.test(license) ? license : undefined,
    e: now() + CODE_TTL,
  } satisfies CodeClaims);
  return redirect(withParams(c.r, { code, state: c.s, iss: origin }), 303);
}

// ---------- tokens ----------

function tokenError(status: 400 | 401, error: string, description: string, basic = false): Response {
  return json(status, { error, error_description: description }, basic ? { 'www-authenticate': 'Basic realm="OrionEdits"' } : {});
}

function basicCredentials(header: string | null): { id: string; secret: string } | null {
  const m = header?.match(/^Basic\s+([A-Za-z0-9+/=]+)\s*$/i);
  if (!m) return null;
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  if (i < 0) return null;
  const formDecode = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
  try {
    return { id: formDecode(decoded.slice(0, i)), secret: formDecode(decoded.slice(i + 1)) };
  } catch {
    return null;
  }
}

function issue(k: Keys, grant: GrantClaims, refreshToken: string): Response {
  const t = now();
  const access = seal(k, 'access', { ...grant, t, e: t + ACCESS_TTL } satisfies AccessClaims);
  return json(
    200,
    { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refreshToken, scope: grant.sc },
    { pragma: 'no-cache' }
  );
}

export async function token(req: Request, origin: string): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'invalid_request', error_description: 'Use POST.' }, { allow: 'POST, OPTIONS' });
  const k = await oauthKeys();
  const p = await readParams(req);
  if (!p) return tokenError(400, 'invalid_request', 'Send the token request as a form.');

  const basic = basicCredentials(req.headers.get('authorization'));
  if (basic && p.get('client_id') && p.get('client_id') !== basic.id) {
    return tokenError(400, 'invalid_request', 'client_id does not match the Authorization header.');
  }
  const clientId = basic?.id ?? p.get('client_id') ?? '';
  if (!unseal<ClientClaims>(k, 'client', clientId)) {
    return tokenError(401, 'invalid_client', 'Unknown client. Register again.', Boolean(basic));
  }
  // A secret that is sent must be right. One that is missing is let through: every client
  // registers itself, so the secret proves little, and PKCE already binds the code to the app.
  const secret = basic?.secret ?? p.get('client_secret');
  if (secret && !sameText(secret, secretFor(k, clientId))) {
    return tokenError(401, 'invalid_client', 'Wrong client secret.', Boolean(basic));
  }
  const cid = clientKey(clientId);
  const audience = mcpUrl(origin);
  const resource = p.get('resource');
  if (resource !== null && audienceFor(resource, origin) !== audience) {
    return tokenError(400, 'invalid_target', `This server's resource is ${audience}.`);
  }

  const grantType = p.get('grant_type');
  if (grantType === 'authorization_code') {
    const code = unseal<CodeClaims>(k, 'code', p.get('code'));
    if (!code || code.e < now()) return tokenError(400, 'invalid_grant', 'The authorization code is invalid or expired.');
    if (code.c !== cid) return tokenError(400, 'invalid_grant', 'The authorization code was issued to another client.');
    if (code.a !== audience) return tokenError(400, 'invalid_grant', 'The authorization code was issued for another server.');
    const redirectUri = p.get('redirect_uri');
    if (redirectUri !== null && redirectUri !== code.r) return tokenError(400, 'invalid_grant', 'redirect_uri does not match the sign-in request.');
    const verifier = p.get('code_verifier') ?? '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return tokenError(400, 'invalid_request', 'code_verifier is required (PKCE).');
    if (sha256(verifier) !== code.ch) return tokenError(400, 'invalid_grant', 'The PKCE code_verifier does not match.');
    const grant: GrantClaims = { c: cid, sc: code.sc, a: code.a, l: code.l, t: now() };
    return issue(k, grant, seal(k, 'refresh', grant));
  }

  if (grantType === 'refresh_token') {
    const refreshToken = p.get('refresh_token') ?? '';
    const grant = unseal<GrantClaims>(k, 'refresh', refreshToken);
    if (!grant || grant.c !== cid) return tokenError(400, 'invalid_grant', 'The refresh token is invalid or belongs to another client.');
    if (grant.a !== audience) return tokenError(400, 'invalid_grant', 'The refresh token was issued for another server.');
    // The same refresh token comes back: Gemini's persistent linking needs it unchanged.
    return issue(k, grant, refreshToken);
  }

  return tokenError(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

// ---------- the protected resource ----------

export type BearerCheck = { ok: true; licenseKey?: string } | { ok: false; response: Response };

/** Check the access token on an /mcp request. Without a valid one: 401 with the OAuth challenge. */
export async function checkBearer(req: Request, origin: string): Promise<BearerCheck> {
  const challenge = (error = '') =>
    `Bearer ${error}resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`;
  const m = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(\S+)\s*$/i);
  if (!m) {
    return {
      ok: false,
      response: json(
        401,
        { error: 'unauthorized', error_description: 'Sign in to use OrionEdits. MCP apps do this for you: approve it once in the browser.' },
        { 'www-authenticate': challenge() }
      ),
    };
  }
  const t = unseal<AccessClaims>(await oauthKeys(), 'access', m[1]);
  const problem = !t
    ? 'The access token is not valid.'
    : t.e < now()
      ? 'The access token expired.'
      : t.a !== mcpUrl(origin)
        ? 'The access token was issued for another server.'
        : '';
  if (problem || !t) {
    return {
      ok: false,
      response: json(401, { error: 'invalid_token', error_description: problem }, {
        'www-authenticate': challenge(`error="invalid_token", error_description="${problem}", `),
      }),
    };
  }
  return { ok: true, licenseKey: t.l };
}
