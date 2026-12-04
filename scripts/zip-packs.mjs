// Zips every free pack into public/packs/<installName>.zip for the hosted server.
// install_skill and caption_video (hosted) hand Claude a download command for these.
// Each zip holds one top-level folder named after the skill, so it unzips straight
// into a skills directory.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(join(pkg, 'catalog', 'skills.json'), 'utf8'));
const outDir = join(pkg, 'public', 'packs');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const SKIP = /(^|[\/])(node_modules|__pycache__|\.subtle|\.claude|tests|out)([\/]|$)/;

function collect(root, dir, files) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const rel = relative(root, abs).replace(/\\/g, '/');
    if (SKIP.test(rel)) continue;
    if (statSync(abs).isDirectory()) collect(root, abs, files);
    else files.push([rel, abs]);
  }
}

for (const s of catalog.skills) {
  if (s.tier !== 'free' || s.cookbook || !s.pack?.startsWith('packs/free/') || !s.installName) continue;
  const root = join(pkg, s.pack);
  const files = [];
  collect(root, root, files);
  const tree = {};
  for (const [rel, abs] of files) tree[`${s.installName}/${rel}`] = [readFileSync(abs), { level: rel.endsWith('.ttf') || rel.endsWith('.otf') ? 6 : 9 }];
  const zip = zipSync(tree);
  writeFileSync(join(outDir, `${s.installName}.zip`), zip);
  console.log(`packs/${s.installName}.zip: ${files.length} files, ${(zip.length / 1e6).toFixed(1)} MB`);
}
