# orionedits-mcp

The OrionEdits MCP server. Free animated captions (45 styles, English + Arabic) for Claude Code, Claude Desktop, Codex and OpenCode. Premium editing skills ($99 lifetime) are listed and coming soon.

## Install

Claude Code (macOS / Linux):

```sh
claude mcp add orionedits -s user -- npx -y orionedits-mcp
```

Claude Code (Windows):

```powershell
claude mcp add orionedits -s user -- cmd /c npx -y orionedits-mcp
```

Claude Desktop, inside `"mcpServers"` in `claude_desktop_config.json`:

```json
"orionedits": { "command": "npx", "args": ["-y", "orionedits-mcp"] }
```

Needs Node 18+. `caption_video` also needs Python 3.9+ and ffmpeg; run the `doctor` tool to check.

## Tools

| Tool | What it does |
|---|---|
| `list_skills` | Every skill with tier (free / premium), formats and languages |
| `get_skill` | Full instructions for a free skill; premium skills return a locked, coming-soon notice |
| `install_skill` | Copies a free skill into `~/.claude/skills`, `~/.agents/skills` or `~/.config/opencode/skills` |
| `list_caption_styles` | The 45 caption styles, filterable (speech, music, behind, arabic) |
| `caption_video` | Captions a video file with a chosen style |
| `doctor` | Checks Python, ffmpeg and Node, and says what is missing |
| `license_status` | Premium status |

## Test it from source (before it is on npm)

```sh
git clone <this repo> orionedits-mcp
cd orionedits-mcp
npm install
npm run build
```

Then point Claude Code at the built server (use the full path to your clone):

```sh
claude mcp add orionedits -s user -- node /full/path/to/orionedits-mcp/dist/index.js
```

On Windows, for example:

```powershell
claude mcp add orionedits -s user -- node C:/path/to/orionedits-mcp/dist/index.js
```

Open a new Claude Code chat and ask: "List the OrionEdits skills", then "Run the OrionEdits doctor".
Remove it again with `claude mcp remove orionedits -s user`.

## Develop

```sh
npm install
npm run build   # compiles src/ and bundles catalog/ + packs/free into assets/
npm test        # starts the server over stdio and checks every tool
```

The skill list is owned by the website repo. After changing skills there, run `npm run catalog` in the website, then here:

```sh
npm run sync -- ../orionedits   # copies catalog/skills.json and packs/free from the website checkout
```

`ORIONEDITS_ASSETS` overrides where the catalog and packs are read from. `ENABLE_COOKBOOK` must stay unset: those recipes are not licensed for distribution.

## Publish

```sh
npm login
npm publish     # ships dist/ and assets/ only (see "files" in package.json)
```
