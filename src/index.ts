#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { findSkill, gifUrl, loadCatalog, packDir, type CatalogSkill } from './catalog.js';
import {
  captionArgs,
  ensureRunnableSubtle,
  expectedOutputs,
  listCaptionStyles,
  runPython,
} from './captions.js';
import { isPremiumUnlocked, licenseStatus } from './license.js';
import { agentSkillsDir, type AgentId } from './paths.js';

const VERSION = '1.0.0';

const server = new McpServer(
  { name: 'orionedits', version: VERSION },
  {
    instructions:
      'OrionEdits gives you video editing skills. The Captions skill (Subtle, 45 animated styles, English and Arabic) is free: ' +
      'call caption_video to caption a clip, list_caption_styles to choose a look, and doctor if a dependency is missing. ' +
      'Premium skills are listed with list_skills; get_skill tells you whether one is unlocked. ' +
      'Always show the user a preview still (stop_after or the .preview.jpg) before a long render, and never claim a premium skill ran when it is locked.',
  }
);

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

function summary(s: CatalogSkill) {
  return {
    id: s.id,
    name: s.name,
    tier: s.tier,
    badge: s.tier === 'free' ? 'FREE' : `PREMIUM · ${loadCatalog().premiumPrice}`,
    command: s.command,
    what: s.desc,
    look: s.subline || undefined,
    formats: s.formats,
    languages: s.languages,
    preview: gifUrl(s),
  };
}

function lockedResponse(s: CatalogSkill) {
  const c = loadCatalog();
  return {
    id: s.id,
    name: s.name,
    locked: true,
    tier: 'premium',
    price: `${c.premiumPrice} lifetime`,
    status: c.premiumStatus,
    message: `${s.name} is a Premium skill. Premium (${c.premiumPrice} once, every premium skill and future updates) opens soon. Join the waitlist: ${c.waitlistUrl}`,
    waitlist: c.waitlistUrl,
    preview: gifUrl(s),
    freeAlternative: 'The free Captions skill works today: call list_caption_styles, then caption_video.',
  };
}

async function canUse(s: CatalogSkill): Promise<boolean> {
  if (s.tier === 'free') return true;
  const c = loadCatalog();
  return isPremiumUnlocked(c.premiumPrice, c.waitlistUrl);
}

function subtleDir(): string {
  const captions = findSkill('captions');
  const dir = captions && packDir(captions);
  if (!dir) throw new Error('The Captions skill is missing from this install. Reinstall orionedits-mcp.');
  return dir;
}

server.registerTool(
  'list_skills',
  {
    title: 'List OrionEdits skills',
    description:
      'List every OrionEdits video skill with its tier (FREE or PREMIUM), command, formats (short 9:16 / long 16:9), languages and a preview GIF link.',
    inputSchema: {
      tier: z.enum(['all', 'free', 'premium']).default('all').describe('Filter by tier'),
      format: z.enum(['all', 'short', 'long']).default('all').describe('Shorts 9:16 or long-form 16:9'),
      lang: z.enum(['all', 'en', 'ar', 'fr']).default('all').describe('Language the skill supports'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ tier, format, lang }) => {
    const c = loadCatalog();
    const skills = c.skills.filter(
      (s) =>
        (tier === 'all' || s.tier === tier) &&
        (format === 'all' || s.formats.includes(format)) &&
        (lang === 'all' || s.languages.includes(lang))
    );
    return text({
      premium: { price: `${c.premiumPrice} lifetime`, status: c.premiumStatus, waitlist: c.waitlistUrl },
      count: skills.length,
      skills: skills.map(summary),
    });
  }
);

server.registerTool(
  'get_skill',
  {
    title: 'Get a skill',
    description:
      'Get the full instructions (SKILL.md) for one skill by id, name or command (e.g. "captions", "/subtle", "billboard"). Premium skills return a locked notice until Premium is active.',
    inputSchema: { id: z.string().min(1).describe('Skill id, name or slash command') },
    annotations: { readOnlyHint: true },
  },
  async ({ id }) => {
    const s = findSkill(id);
    if (!s) return { ...text(`No skill called "${id}". Call list_skills to see them all.`), isError: true };
    if (!(await canUse(s))) return text(lockedResponse(s));
    const dir = packDir(s);
    if (!dir) return text({ ...summary(s), message: 'This skill ships with the next Premium release.' });
    return text({
      ...summary(s),
      folder: dir,
      instructions: readFileSync(join(dir, 'SKILL.md'), 'utf8'),
    });
  }
);

server.registerTool(
  'install_skill',
  {
    title: 'Install a skill into an agent',
    description:
      "Copy an unlocked skill into an AI agent's skills folder so it also works as a slash command: Claude Code (~/.claude/skills), Codex (~/.agents/skills) or OpenCode (~/.config/opencode/skills). Ask the user before overwriting an existing copy.",
    inputSchema: {
      id: z.string().min(1).describe('Skill id, e.g. "captions"'),
      agent: z.enum(['claude', 'codex', 'opencode']).default('claude'),
      overwrite: z.boolean().default(false).describe('Replace an existing copy'),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  async ({ id, agent, overwrite }) => {
    const s = findSkill(id);
    if (!s) return { ...text(`No skill called "${id}".`), isError: true };
    if (!(await canUse(s))) return text(lockedResponse(s));
    const src = packDir(s);
    if (!src || !s.installName) return { ...text(`${s.name} has no installable files in this release.`), isError: true };
    const destRoot = agentSkillsDir(agent as AgentId);
    const dest = join(destRoot, s.installName);
    if (existsSync(dest) && !overwrite) {
      return text({ installed: false, reason: 'already-installed', path: dest, hint: 'Call again with overwrite: true to replace it.' });
    }
    mkdirSync(destRoot, { recursive: true });
    cpSync(src, dest, { recursive: true, force: true });
    return text({
      installed: true,
      path: dest,
      use: `Start a new ${agent} session and type ${s.command}, or describe the edit ("add Arabic karaoke captions to my clip").`,
    });
  }
);

server.registerTool(
  'list_caption_styles',
  {
    title: 'List caption styles',
    description:
      'List the 45 free caption styles of the Captions skill, with a one-line look, whether the text goes behind the speaker, Arabic-first styles and colour variants (use "name:variant").',
    inputSchema: {
      filter: z
        .enum(['all', 'speech', 'music', 'behind', 'arabic'])
        .default('all')
        .describe('speech = talking videos, music = lyric styles on the beat, behind = text behind the speaker, arabic = Arabic-first lettering'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ filter }) => {
    const styles = listCaptionStyles(subtleDir()).filter(
      (s) =>
        filter === 'all' ||
        (filter === 'behind' ? s.behind : filter === 'arabic' ? s.arabic : s.group === filter)
    );
    return text({ count: styles.length, default: 'glide', styles });
  }
);

server.registerTool(
  'caption_video',
  {
    title: 'Caption a video (free)',
    description:
      'Transcribe a local video or song and render animated captions in a chosen style, all on this computer. Writes <name>.captioned.mp4, <name>.srt, <name>.captions.json and <name>.preview.jpg next to the input. Use stop_after "transcribe" first on long clips to check the words.',
    inputSchema: {
      input: z.string().min(1).describe('Absolute path to a local video or audio file'),
      style: z.string().default('glide').describe('Style name from list_caption_styles, or name:variant'),
      lang: z.string().optional().describe('Spoken language code (en, ar, es, hi...). Default: detect'),
      aspect: z.enum(['source', '9:16', '16:9', '1:1', '4:5']).optional().describe('Centre-crop before captioning'),
      emphasis_words: z.string().optional().describe('Words to highlight for sure, comma-separated'),
      out: z.string().optional().describe('Output video path'),
      stop_after: z.enum(['transcribe', 'group']).optional().describe('Stop early to review words or pages'),
      model: z.string().optional().describe('Whisper model, e.g. "small" on a slow computer'),
    },
    annotations: { destructiveHint: false, openWorldHint: false },
  },
  async (args) => {
    if (!existsSync(args.input)) return { ...text(`File not found: ${args.input}`), isError: true };
    const dir = ensureRunnableSubtle(subtleDir());
    const result = await runPython(
      dir,
      captionArgs({
        input: args.input,
        style: args.style,
        lang: args.lang,
        aspect: args.aspect === 'source' ? undefined : args.aspect,
        emphasisWords: args.emphasis_words,
        out: args.out,
        stopAfter: args.stop_after,
        model: args.model,
      }),
      45 * 60 * 1000
    );
    const outputs = expectedOutputs(args.input, args.out);
    const produced = Object.fromEntries(Object.entries(outputs).filter(([, p]) => existsSync(p)));
    if (result.code !== 0) {
      return {
        ...text({
          ok: false,
          log: result.output.slice(-4000),
          hint: 'Run the doctor tool to see which dependency is missing.',
        }),
        isError: true,
      };
    }
    return text({ ok: true, style: args.style, files: produced, log: result.output.slice(-1500) });
  }
);

server.registerTool(
  'doctor',
  {
    title: 'Check dependencies',
    description:
      'Check what the Captions skill needs on this computer (ffmpeg, Python, Node 18+, numpy/pillow, Whisper) and how to install anything missing. Installs nothing.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    const dir = ensureRunnableSubtle(subtleDir());
    const r = await runPython(dir, [join('scripts', 'doctor.py')], 60_000);
    return text({ ok: r.code === 0, report: r.output.trim() || 'Python was not found. Install Python 3.9+ and try again.' });
  }
);

server.registerTool(
  'license_status',
  {
    title: 'Premium status',
    description: 'Say whether Premium is active on this computer, and how to get it.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    const c = loadCatalog();
    const status = await licenseStatus(c.premiumPrice, c.waitlistUrl);
    const free = c.skills.filter((s) => s.tier === 'free').map((s) => s.name);
    const premium = c.skills.filter((s) => s.tier === 'premium').length;
    return text({ ...status, freeSkills: free, premiumSkills: premium, price: `${c.premiumPrice} lifetime` });
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
