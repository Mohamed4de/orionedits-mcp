import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Where the catalogue and the free packs live.
 * - Published package: <pkg>/assets (copied in by scripts/bundle-assets.mjs).
 * - Working in the repo: the repo root (catalog/ and packs/ next to src/).
 * ORIONEDITS_ASSETS overrides both.
 */
export function assetsRoot(): string {
  const candidates = [
    process.env.ORIONEDITS_ASSETS,
    resolve(HERE, '..', 'assets'),
    resolve(HERE, '..'),
  ].filter((p): p is string => Boolean(p));
  for (const dir of candidates) {
    if (existsSync(join(dir, 'catalog', 'skills.json'))) return dir;
  }
  throw new Error(
    `OrionEdits assets not found (looked in ${candidates.join(', ')}). Reinstall the package or set ORIONEDITS_ASSETS.`
  );
}

/** A writable home for skills the MCP runs itself (so npx cache wipes never lose them). */
export function orionHome(): string {
  return process.env.ORIONEDITS_HOME ?? join(homedir(), '.orionedits');
}

export type AgentId = 'claude' | 'codex' | 'opencode';

/** The skills folder each agent reads. */
export function agentSkillsDir(agent: AgentId): string {
  const home = homedir();
  switch (agent) {
    case 'claude':
      return join(home, '.claude', 'skills');
    case 'codex':
      return join(home, '.agents', 'skills');
    case 'opencode':
      return join(home, '.config', 'opencode', 'skills');
  }
}
