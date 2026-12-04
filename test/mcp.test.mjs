import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const here = dirname(fileURLToPath(import.meta.url));
const home = mkdtempSync(join(tmpdir(), 'orion-home-'));

async function connect(env = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(here, '..', 'dist', 'index.js')],
    env: { ...process.env, HOME: home, USERPROFILE: home, ORIONEDITS_HOME: join(home, '.orionedits'), ...env },
  });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}
const json = (r) => JSON.parse(r.content[0].text);

test('lists tools and skills with tiers', async () => {
  const c = await connect();
  const tools = (await c.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(tools, ['caption_video', 'doctor', 'get_skill', 'install_skill', 'license_status', 'list_caption_styles', 'list_skills']);
  const all = json(await c.callTool({ name: 'list_skills', arguments: {} }));
  assert.ok(all.count >= 30);
  assert.equal(all.skills.filter((s) => s.tier === 'free').length, 1);
  assert.ok(!all.skills.some((s) => ['bigwords', 'gridmat'].includes(s.id)), 'cookbook hidden by default');
  const free = json(await c.callTool({ name: 'list_skills', arguments: { tier: 'free' } }));
  assert.equal(free.skills[0].id, 'captions');
  await c.close();
});

test('premium skills are locked, free skill returns instructions', async () => {
  const c = await connect();
  const locked = json(await c.callTool({ name: 'get_skill', arguments: { id: 'billboard' } }));
  assert.equal(locked.locked, true);
  assert.match(locked.price, /\$99/);
  const dek = json(await c.callTool({ name: 'get_skill', arguments: { id: 'dekosophy' } }));
  assert.equal(dek.locked, true);
  const cap = json(await c.callTool({ name: 'get_skill', arguments: { id: '/subtle' } }));
  assert.equal(cap.tier, 'free');
  assert.match(cap.instructions, /name: subtle/);
  await c.close();
});

test('caption styles: 45 total, arabic and behind filters', async () => {
  const c = await connect();
  const all = json(await c.callTool({ name: 'list_caption_styles', arguments: {} }));
  assert.equal(all.count, 45);
  const ar = json(await c.callTool({ name: 'list_caption_styles', arguments: { filter: 'arabic' } }));
  assert.ok(ar.styles.some((s) => s.name === 'naskh'));
  await c.close();
});

test('install_skill copies captions, refuses premium', async () => {
  const c = await connect();
  const ok = json(await c.callTool({ name: 'install_skill', arguments: { id: 'captions', agent: 'claude' } }));
  assert.equal(ok.installed, true);
  assert.ok(existsSync(join(home, '.claude', 'skills', 'subtle', 'SKILL.md')));
  const again = json(await c.callTool({ name: 'install_skill', arguments: { id: 'captions', agent: 'claude' } }));
  assert.equal(again.reason, 'already-installed');
  const no = json(await c.callTool({ name: 'install_skill', arguments: { id: 'wine', agent: 'claude' } }));
  assert.equal(no.locked, true);
  await c.close();
});

test('cookbook appears only with ENABLE_COOKBOOK=true', async () => {
  const c = await connect({ ENABLE_COOKBOOK: 'true' });
  const all = json(await c.callTool({ name: 'list_skills', arguments: {} }));
  assert.ok(all.skills.some((s) => s.id === 'bigwords'));
  await c.close();
});
