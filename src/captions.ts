import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { orionHome } from './paths.js';

export interface CaptionStyle {
  name: string;
  label: string;
  description: string;
  group: 'music' | 'speech';
  behind: boolean;
  arabic: boolean;
  variants: string[];
}

/** Styles drawn with Arabic-first lettering; every style can still carry Arabic text with a partner font. */
const ARABIC_STYLES = new Set(['souk', 'zellige', 'naskh', 'ruqaa', 'neon', 'subtitle']);

export function listCaptionStyles(subtleDir: string): CaptionStyle[] {
  const dir = join(subtleDir, 'styles');
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const s = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      return {
        name: s.name ?? basename(f, '.json'),
        label: s.label ?? s.name,
        description: s.description ?? '',
        group: s.group === 'music' ? 'music' : 'speech',
        behind: Boolean(s.behind?.enabled),
        arabic: ARABIC_STYLES.has(s.name) || Boolean(s.arabic),
        variants: Object.keys(s.variants ?? {}),
      } satisfies CaptionStyle;
    });
}

/** Copies the bundled Subtle skill to ~/.orionedits/skills/subtle once, so renders run from a stable, writable folder. */
export function ensureRunnableSubtle(bundled: string): string {
  const target = join(orionHome(), 'skills', 'subtle');
  const stamp = (p: string) => (existsSync(p) ? statSync(join(p, 'SKILL.md')).mtimeMs : 0);
  if (!existsSync(join(target, 'SKILL.md')) || stamp(bundled) > stamp(target)) {
    cpSync(bundled, target, { recursive: true, force: true });
  }
  return target;
}

export function pythonCommand(): string {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  return candidates[0];
}

export interface RunResult {
  code: number;
  output: string;
}

export function runPython(cwd: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(pythonCommand(), args, { cwd, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-12000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => {
      child.kill();
      output += `\n[orionedits] stopped after ${Math.round(timeoutMs / 60000)} min`;
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolvePromise({ code: 127, output: `${output}\n${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, output });
    });
  });
}

export interface CaptionRequest {
  input: string;
  style?: string;
  lang?: string;
  aspect?: string;
  emphasisWords?: string;
  out?: string;
  stopAfter?: 'transcribe' | 'group';
  model?: string;
}

export function captionArgs(req: CaptionRequest): string[] {
  const args = [join('scripts', 'subtle.py'), resolve(req.input)];
  if (req.style) args.push('--style', req.style);
  if (req.lang) args.push('--lang', req.lang);
  if (req.aspect) args.push('--aspect', req.aspect);
  if (req.emphasisWords) args.push('--emphasis-words', req.emphasisWords);
  if (req.out) args.push('--out', resolve(req.out));
  if (req.stopAfter) args.push('--stop-after', req.stopAfter);
  if (req.model) args.push('--model', req.model);
  return args;
}

/** The files subtle.py writes next to the input video. */
export function expectedOutputs(input: string, out?: string) {
  const abs = resolve(input);
  const stem = join(dirname(abs), basename(abs, extname(abs)));
  return {
    video: out ? resolve(out) : `${stem}.captioned.mp4`,
    srt: `${stem}.srt`,
    captions: `${stem}.captions.json`,
    preview: `${stem}.preview.jpg`,
  };
}
