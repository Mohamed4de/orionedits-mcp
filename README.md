# orionedits-mcp

The OrionEdits MCP server. Free animated captions (45 styles, English + Arabic) for Claude Code, Claude Desktop, Codex and OpenCode. Premium editing skills ($99 lifetime) are listed and coming soon.

It runs two ways from the same code:

| | Hosted (default) | Local |
|---|---|---|
| Where | Netlify, at `https://orionedits-mcp.netlify.app/mcp` | Your computer, over stdio |
| Install | Nothing. Add the URL to your AI app | Clone, build, point your app at `dist/index.js` |
| Captions | The server hands Claude the exact commands; Claude runs them on your computer | The server renders them itself |
| Entry | `src/http.ts` → `netlify/functions/mcp.mjs` | `src/index.ts` |

Either way, video never leaves your computer: renders need Python 3.9+, ffmpeg and Node 18+ on your machine (the `doctor` tool checks).

## Use it (hosted)

Claude Code, on macOS, Windows or Linux:

```sh
claude mcp add --transport http --scope user orionedits https://orionedits-mcp.netlify.app/mcp
```

Claude Desktop or claude.ai: **Settings → Connectors → Add custom connector**, paste `https://orionedits-mcp.netlify.app/mcp`. (They can list skills and styles; rendering needs an agent with a shell, like Claude Code.)

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.orionedits]
url = "https://orionedits-mcp.netlify.app/mcp"
```

OpenCode, in `opencode.json`:

```json
"mcp": { "orionedits": { "type": "remote", "url": "https://orionedits-mcp.netlify.app/mcp" } }
```

Apps that only run local servers can bridge to it with `npx -y mcp-remote https://orionedits-mcp.netlify.app/mcp`.

The deployed site's home page shows all of this with copy buttons.

## Tools

| Tool | Hosted | Local |
|---|---|---|
| `list_skills` | Every skill with tier (free / premium), formats and languages | same |
| `get_skill` | SKILL.md for a free skill; premium skills return a locked, coming-soon notice | same |
| `install_skill` | Commands that download `/packs/<skill>.zip` and unzip it into `~/.claude/skills`, `~/.agents/skills` or `~/.config/opencode/skills` | Copies the skill there itself |
| `list_caption_styles` | The 45 caption styles, filterable (speech, music, behind, arabic) | same |
| `caption_video` | Three steps of commands: install the skill, check dependencies, render | Renders the video itself |
| `doctor` | Commands that run the skill's dependency check | Runs the check itself |
| `license_status` | Premium status (licence key from the `x-orionedits-license` header) | same (key from `ORIONEDITS_LICENSE_KEY`) |

Every hosted command comes in two versions, `macos_linux` and `windows_powershell`, with paths and values quoted for that shell.

## Deploy to Netlify

1. In Netlify: **Add new project → Import an existing project → GitHub** (older screens say "site" instead of "project"), and pick this repo. Since it is private, let the Netlify GitHub app access it when asked.
2. Netlify reads `netlify.toml`: build `npm run build`, publish `public/`, Node 20, and the function in `netlify/functions/` served at `/mcp`. Leave the form as it is.
3. Under **Project configuration → General → Change project name**, name it `orionedits-mcp`, so the address is `https://orionedits-mcp.netlify.app/mcp`. If you pick another name or a custom domain (say `mcp.orionedits.com`), change `MCP_URL` in the website's `lib/orion-data.ts` to match.
4. Deploy, then check it:

```sh
curl -s -X POST https://orionedits-mcp.netlify.app/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

It should list 7 tools. Every push to `main` redeploys.

Netlify's free plan is enough: each tool call is one short function run (no video passes through it), and the skill zip (about 6 MB) is a static file.

## Try the hosted mode on your computer

```sh
npm install
npm run build
npm run serve        # http://localhost:8788 (setup page) and http://localhost:8788/mcp
```

```sh
claude mcp add --transport http orionedits-dev http://localhost:8788/mcp
```

Remove it afterwards with `claude mcp remove orionedits-dev`.

## Use it locally (no Netlify)

```sh
npm install
npm run build
claude mcp add orionedits -s user -- node /full/path/to/orionedits-mcp/dist/index.js
```

## Develop

```sh
npm run build   # generates src/generated/data.ts, compiles to dist/, zips free packs into public/packs/
npm test        # local (stdio) and hosted (HTTP) tools, plus the zip contents
```

The skill list is owned by the website repo. After changing skills there, run `npm run catalog` in the website, then here:

```sh
npm run sync -- ../orionedits   # copies catalog/skills.json and packs/free from the website checkout
```

Only free packs are embedded, zipped or deployed. `packs/premium/` and `packs/cookbook/` are git-ignored. `ENABLE_COOKBOOK` must stay unset: those recipes are not licensed for distribution.
