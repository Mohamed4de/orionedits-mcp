// The hosted (Netlify) mode, driven through the real MCP HTTP client after an OAuth sign-in.
// fetch is pointed straight at the handler, so no server or network is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ORIGIN, call, fetchHandler, signIn } from './helpers.mjs';
import netlifyFunction, { config } from '../netlify/functions/mcp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const json = (r) => JSON.parse(r.content[0].text);

let accessToken;
async function connect(headers = {}) {
  accessToken ??= (await signIn()).access_token;
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    fetch: fetchHandler,
    requestInit: { headers: { authorization: `Bearer ${accessToken}`, ...headers } },
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

test('hosted: same 7 tools, catalogue and styles as local', async () => {
  const c = await connect();
  const tools = (await c.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ['caption_video', 'doctor', 'get_skill', 'install_skill', 'license_status', 'list_caption_styles', 'list_skills']);
  const all = json(await c.callTool({ name: 'list_skills', arguments: {} }));
  assert.ok(all.count >= 30);
  assert.equal(all.skills.filter((s) => s.tier === 'free').length, 1);
  assert.ok(!all.skills.some((s) => s.id === 'bigwords'), 'cookbook hidden');
  const styles = json(await c.callTool({ name: 'list_caption_styles', arguments: { filter: 'arabic' } }));
  assert.ok(styles.styles.some((s) => s.name === 'naskh'));
  const cap = json(await c.callTool({ name: 'get_skill', arguments: { id: '/subtle' } }));
  assert.match(cap.instructions, /name: subtle/);
  assert.equal(json(await c.callTool({ name: 'get_skill', arguments: { id: 'billboard' } })).locked, true);
  assert.match(c.getInstructions() ?? '', /cannot see or change the user's files/);
  await c.close();
});

test('hosted: install_skill returns download commands from this host, premium stays locked', async () => {
  const c = await connect();
  const r = json(await c.callTool({ name: 'install_skill', arguments: { id: 'captions', agent: 'claude' } }));
  assert.equal(r.download, `${ORIGIN}/packs/subtle.zip`);
  assert.match(r.commands.macos_linux, /curl -fsSL 'https:\/\/orionedits-mcp\.example\/packs\/subtle\.zip'/);
  assert.match(r.commands.macos_linux, /~\/\.claude\/skills\/subtle\/SKILL\.md/);
  assert.match(r.commands.windows_powershell, /Expand-Archive -Force .*\$HOME\\\.claude\\skills/);
  const over = json(await c.callTool({ name: 'install_skill', arguments: { id: 'captions', agent: 'codex', overwrite: true } }));
  assert.match(over.commands.macos_linux, /^rm -rf ~\/\.agents\/skills\/subtle && /);
  assert.equal(json(await c.callTool({ name: 'install_skill', arguments: { id: 'wine' } })).locked, true);
  await c.close();
});

test('hosted: caption_video quotes the path and flags for each shell', async () => {
  const c = await connect();
  const r = json(
    await c.callTool({
      name: 'caption_video',
      arguments: { input: "C:\\Users\\me\\My Clips\\take 1's.mov", style: 'ticket:yellow', emphasis_words: 'gold, $5,000' },
    })
  );
  assert.equal(r.steps.length, 3);
  const render = r.steps[2];
  assert.match(render.windows_powershell, /python scripts\/subtle\.py 'C:\\Users\\me\\My Clips\\take 1''s\.mov' --style 'ticket:yellow' --emphasis-words 'gold, \$5,000'/);
  assert.match(render.macos_linux, /python3 scripts\/subtle\.py 'C:\\Users\\me\\My Clips\\take 1'\\''s\.mov'/);
  assert.equal(r.outputs.video, "C:\\Users\\me\\My Clips\\take 1's.captioned.mp4");
  assert.equal(r.outputs.preview, "C:\\Users\\me\\My Clips\\take 1's.preview.jpg");
  const doc = json(await c.callTool({ name: 'doctor', arguments: {} }));
  assert.match(doc.steps[1].macos_linux, /bash scripts\/doctor\.sh$/);
  await c.close();
});

test('hosted: licence header is read, premium still coming soon', async () => {
  const c = await connect({ 'x-orionedits-license': 'TEST-KEY' });
  const s = json(await c.callTool({ name: 'license_status', arguments: {} }));
  assert.equal(s.premium, false);
  assert.equal(s.status, 'coming-soon');
  assert.equal(s.keyReceived, true);
  await c.close();
});

test('hosted: browsers get the setup page, GET streams are refused, CORS preflight works', async () => {
  const page = await call(`${ORIGIN}/mcp`, { headers: { accept: 'text/html' } });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), `${ORIGIN}/`);
  accessToken ??= (await signIn()).access_token;
  const sse = await call(`${ORIGIN}/mcp`, { headers: { accept: 'text/event-stream', authorization: `Bearer ${accessToken}` } });
  assert.equal(sse.status, 405);
  const pre = await call(`${ORIGIN}/mcp`, { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers') ?? '', /mcp-protocol-version/);
  assert.match(pre.headers.get('access-control-expose-headers') ?? '', /www-authenticate/);
});

test('netlify function serves the handler at /mcp', async () => {
  assert.ok(config.path.includes('/mcp'));
  const res = await netlifyFunction(new Request(`${ORIGIN}/mcp`, { method: 'OPTIONS' }));
  assert.equal(res.status, 204);
});

test('subtle.zip unzips to one subtle/ folder with SKILL.md and no test or editor files', () => {
  const files = Object.keys(unzipSync(readFileSync(join(here, '..', 'public', 'packs', 'subtle.zip'))));
  assert.ok(files.includes('subtle/SKILL.md'));
  assert.ok(files.includes('subtle/scripts/subtle.py'));
  assert.ok(files.every((f) => f.startsWith('subtle/')));
  assert.ok(!files.some((f) => /\/(tests|\.claude|node_modules|__pycache__)\//.test(f)));
});
