import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG, SKILL_DOCS } from './generated/data.js';
import { assetsRoot } from './paths.js';

export type Tier = 'free' | 'premium';

export interface CatalogSkill {
  id: string;
  name: string;
  tier: Tier;
  desc: string;
  subline: string;
  command: string;
  formats: string[];
  languages: string[];
  presenter: string;
  pack: string | null;
  installName: string | null;
  gif: Record<string, string>;
  video?: Record<string, string>;
  cookbook?: boolean;
}

export interface Catalog {
  $comment?: string;
  premiumPrice: string;
  premiumStatus: 'coming-soon' | 'available';
  waitlistUrl: string;
  skills: CatalogSkill[];
}

/**
 * Cookbook recipes are licensed for personal use only (not for resale or bundling),
 * so they never appear unless the owner has permission and sets ENABLE_COOKBOOK=true.
 */
export function cookbookEnabled(): boolean {
  return process.env.ENABLE_COOKBOOK === 'true';
}

let cached: Catalog | null = null;

export function loadCatalog(): Catalog {
  if (cached) return cached;
  cached = { ...CATALOG, skills: CATALOG.skills.filter((s) => !s.cookbook || cookbookEnabled()) };
  return cached;
}

export function findSkill(idOrCommand: string): CatalogSkill | undefined {
  const key = idOrCommand.trim().toLowerCase().replace(/^\//, '');
  return loadCatalog().skills.find(
    (s) =>
      s.id === key ||
      s.command.replace(/^\//, '') === key ||
      s.installName === key ||
      s.name.toLowerCase() === key
  );
}

/** SKILL.md text for a free skill bundled with this server, if any. */
export function skillDoc(skill: CatalogSkill): string | undefined {
  return SKILL_DOCS[skill.id];
}

/** Absolute folder of a skill's pack on this computer (local mode only). */
export function packDir(skill: CatalogSkill): string | null {
  if (!skill.pack) return null;
  const dir = join(assetsRoot(), skill.pack);
  return existsSync(join(dir, 'SKILL.md')) ? dir : null;
}

export const SITE_URL = 'https://orionedits.com';

export function gifUrl(skill: CatalogSkill): string | undefined {
  const first = skill.gif[skill.formats[0]];
  return first ? `${SITE_URL}${first}` : undefined;
}
