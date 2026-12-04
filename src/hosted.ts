/**
 * The hosted server (Netlify) cannot see the user's computer, so the tools that act on it
 * return exact commands instead. Claude runs them with its own shell tool, on the user's
 * computer, after telling the user what they do.
 */
import type { AgentId } from './paths.js';

export interface ShellCommands {
  macos_linux: string;
  windows_powershell: string;
}

interface Dir {
  posix: string;
  windows: string;
}

const AGENT_SKILL_DIRS: Record<AgentId, Dir> = {
  claude: { posix: '~/.claude/skills', windows: '$HOME\\.claude\\skills' },
  codex: { posix: '~/.agents/skills', windows: '$HOME\\.agents\\skills' },
  opencode: { posix: '~/.config/opencode/skills', windows: '$HOME\\.config\\opencode\\skills' },
};

/** Where caption_video keeps its own copy of the Captions skill (same place the local server uses). */
export const RUN_DIR: Dir = { posix: '~/.orionedits/skills', windows: '$HOME\\.orionedits\\skills' };

export function agentDir(agent: AgentId): Dir {
  return AGENT_SKILL_DIRS[agent];
}

/** POSIX single-quoting: safe for any text, including $ and spaces. */
function qPosix(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** PowerShell single-quoting: no variable expansion inside. */
function qPs(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * Download the skill's zip from this server and unzip it into `dir`.
 * Each zip holds one folder named `name`, so it lands at <dir>/<name>.
 */
export function installCommands(zipUrl: string, dir: Dir, name: string, overwrite: boolean): ShellCommands {
  const posixTarget = `${dir.posix}/${name}`;
  const psTarget = `${dir.windows}\\${name}`;
  const posixFetch =
    `mkdir -p ${dir.posix} && curl -fsSL ${qPosix(zipUrl)} -o /tmp/${name}.zip && ` +
    `(unzip -oq /tmp/${name}.zip -d ${dir.posix} || python3 -m zipfile -e /tmp/${name}.zip ${dir.posix}) && ` +
    `rm -f /tmp/${name}.zip && echo "installed: ${posixTarget}"`;
  const psFetch =
    `$ProgressPreference = 'SilentlyContinue'; New-Item -ItemType Directory -Force "${dir.windows}" | Out-Null; ` +
    `Invoke-WebRequest ${qPs(zipUrl)} -OutFile "$env:TEMP\\${name}.zip"; ` +
    `Expand-Archive -Force "$env:TEMP\\${name}.zip" "${dir.windows}"; Remove-Item "$env:TEMP\\${name}.zip"; "installed: ${psTarget}"`;
  if (overwrite) {
    return {
      macos_linux: `rm -rf ${posixTarget} && ${posixFetch}`,
      windows_powershell: `Remove-Item -Recurse -Force "${psTarget}" -ErrorAction SilentlyContinue; ${psFetch}`,
    };
  }
  return {
    macos_linux: `if [ -e ${posixTarget}/SKILL.md ]; then echo "already installed: ${posixTarget}"; else ${posixFetch}; fi`,
    windows_powershell: `if (Test-Path "${psTarget}\\SKILL.md") { "already installed: ${psTarget}" } else { ${psFetch} }`,
  };
}

export function doctorCommands(skillDir: Dir): ShellCommands {
  return {
    macos_linux: `cd ${skillDir.posix} && bash scripts/doctor.sh`,
    windows_powershell: `Set-Location "${skillDir.windows}"; python scripts/doctor.py`,
  };
}

/** subtle.py, run from the skill folder, with every value quoted for its shell. */
export function captionCommands(skillDir: Dir, input: string, flags: string[]): ShellCommands {
  const quote = (q: (s: string) => string) => flags.map((f) => (f.startsWith('--') ? f : q(f))).join(' ');
  return {
    macos_linux: `cd ${skillDir.posix} && python3 scripts/subtle.py ${qPosix(input)} ${quote(qPosix)}`.trim(),
    windows_powershell: `Set-Location "${skillDir.windows}"; python scripts/subtle.py ${qPs(input)} ${quote(qPs)}`.trim(),
  };
}

/** The files subtle.py writes next to the input, worked out without touching the disk. */
export function expectedOutputNames(input: string, out?: string) {
  const sep = Math.max(input.lastIndexOf('/'), input.lastIndexOf('\\'));
  const dot = input.lastIndexOf('.');
  const stem = dot > sep ? input.slice(0, dot) : input;
  return {
    video: out ?? `${stem}.captioned.mp4`,
    srt: `${stem}.srt`,
    captions: `${stem}.captions.json`,
    preview: `${stem}.preview.jpg`,
  };
}
