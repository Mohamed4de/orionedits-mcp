// Pulls the skill catalogue and the free Subtle pack from a checkout of the
// OrionEdits website repo, which owns the skill list.
//
//   npm run sync -- ../orionedits        (or set ORIONEDITS_SITE)
//
// Run `npm run catalog` in the website repo first so catalog/skills.json is current.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = resolve(process.argv[2] ?? process.env.ORIONEDITS_SITE ?? join(pkg, '..', 'orionedits'));
const catalog = join(site, 'catalog', 'skills.json');
if (!existsSync(catalog)) {
  console.error(`No catalog at ${catalog}. Pass the website checkout: npm run sync -- <path>`);
  process.exit(1);
}
cpSync(catalog, join(pkg, 'catalog', 'skills.json'));
rmSync(join(pkg, 'packs', 'free'), { recursive: true, force: true });
const skip = (src) => !/[\/](node_modules|__pycache__|\.subtle)([\/]|$)/.test(src);
cpSync(join(site, 'packs', 'free'), join(pkg, 'packs', 'free'), { recursive: true, filter: skip });
console.log(`synced catalog + free packs from ${site}`);
