// Copies the catalogue and the FREE packs into assets/ for publishing.
// Premium and cookbook packs are never bundled.
import { cpSync, existsSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = join(pkg, 'assets');

rmSync(assets, { recursive: true, force: true });
mkdirSync(join(assets, 'catalog'), { recursive: true });
cpSync(join(pkg, 'catalog', 'skills.json'), join(assets, 'catalog', 'skills.json'));
const skip = (src) => !/[\/](node_modules|__pycache__|\.subtle|tests)([\/]|$)/.test(src);
cpSync(join(pkg, 'packs', 'free'), join(assets, 'packs', 'free'), { recursive: true, filter: skip });
if (existsSync(join(pkg, 'dist', 'index.js'))) chmodSync(join(pkg, 'dist', 'index.js'), 0o755);
console.log('bundled catalog + free packs into', assets);
