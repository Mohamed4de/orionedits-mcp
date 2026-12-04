# orionedits-mcp

The OrionEdits MCP server. Free animated captions (45 styles, English + Arabic) for Claude Code, Claude Desktop, Gemini, Codex and OpenCode. Premium editing skills ($99 lifetime) are listed and coming soon.

It runs two ways from the same code:

| | Hosted (default) | Local |
|---|---|---|
| Where | Netlify, at `https://orionedits-mcp.netlify.app/mcp` | Your computer, over stdio |
| Install | Nothing. Add the URL to your AI app and press Allow once | Clone, build, point your app at `dist/index.js` |
| Captions | The server hands the agent the exact commands; the agent runs them on your computer | The server renders them itself |
| Entry | `src/http.ts` → `netlify/functions/mcp.mjs` | `src/index.ts` |

Either way, video never leaves your computer: renders need Python 3.9+, ffmpeg and Node 18+ on your machine (the `doctor` tool checks).

## Use it (hosted)

The hosted server uses OAuth, the standard sign-in for remote MCP servers (Gemini only connects to servers that use it). There is no account: the first time an app connects, your browser opens an OrionEdits page and you press **Allow**. A Premium licence key can be typed there too, once Premium opens.

**Claude Code**, on macOS, Windows or Linux:

```sh
claude mcp add --transport http --scope user orionedits https://orionedits-mcp.netlify.app/mcp
```

Then in Claude Code type `/mcp`, pick `orionedits`, choose **Authenticate**, and press Allow in the browser.

**Claude Desktop or claude.ai**: **Settings → Connectors → Add custom connector**, paste `https://orionedits-mcp.netlify.app/mcp`, press Connect, then Allow. (They can list skills and styles; rendering needs an agent with a shell, like Claude Code.)

**Gemini CLI**:

```sh
gemini mcp add --transport http --scope user orionedits https://orionedits-mcp.netlify.app/mcp
```

Then in Gemini CLI type `/mcp auth orionedits` and press Allow.

**Gemini app**: add a custom app (MCP server) with the URL above, then press Allow on the OrionEdits page. Custom apps are not on every Gemini account yet, and like Claude Desktop the app can browse skills and styles but cannot run renders.

**Codex**, in `~/.codex/config.toml`, then sign in once with `codex mcp login orionedits`:

```toml
[mcp_servers.orionedits]
url = "https://orionedits-mcp.netlify.app/mcp"
```

**OpenCode**, in `opencode.json` (it asks you to sign in the first time, or run `opencode mcp auth orionedits`):

```json
"mcp": { "orionedits": { "type": "remote", "url": "https://orionedits-mcp.netlify.app/mcp" } }
```

Apps that only run local servers can bridge to it with `npx -y mcp-remote https://orionedits-mcp.netlify.app/mcp`, which opens the browser to sign in the first time.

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
| `license_status` | Premium status. The licence key comes from the sign-in page (or an `x-orionedits-license` header) | same (key from `ORIONEDITS_LICENSE_KEY`) |

Every hosted command comes in two versions, `macos_linux` and `windows_powershell`, with paths and values quoted for that shell.

## Sign-in (OAuth 2.1)

All in `src/oauth.ts`, with the pages in `src/pages.ts`:

| Path | What it is |
|---|---|
| `/mcp` | The MCP. Without a valid token it answers `401` with `WWW-Authenticate: Bearer resource_metadata="…"`, which starts the sign-in in every MCP app |
| `/.well-known/oauth-protected-resource` (and `/mcp`) | Protected resource metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414), including the `registration_endpoint` Gemini needs |
| `/register` | Dynamic client registration (RFC 7591). Public clients (`none`) and `client_secret_post` / `client_secret_basic` |
| `/authorize` | The consent page: Allow, Cancel, and an optional licence key. PKCE S256 is required |
| `/token` | `authorization_code` and `refresh_token` grants. Access tokens last 24 hours. A refresh returns the same refresh token, which Gemini needs to keep the app linked |

Nothing is stored per user. Client ids, codes and tokens are sealed (AES-256-GCM) with a key from:

1. `OAUTH_SECRET`, if set (32+ random characters);
2. otherwise, on Netlify, a key the server makes on first use and keeps in Netlify Blobs (store `orionedits-oauth`), so sign-ins survive deploys;
3. otherwise (local runs), a key that lasts until the process stops.

Changing the key signs every app out; each one signs in again on its next request. Because nothing is stored, a code can be redeemed more than once within its 5 minutes and tokens cannot be revoked one by one. PKCE binds every code to the app that asked for it, and the tokens only open this free catalogue.

## Deploy to Netlify

1. In Netlify: **Add new project → Import an existing project → GitHub** (older screens say "site" instead of "project"), and pick this repo. Since it is private, let the Netlify GitHub app access it when asked.
2. Netlify reads `netlify.toml`: build `npm run build`, publish `public/`, Node 20, and the function in `netlify/functions/` on `/mcp` and the sign-in paths. Leave the form as it is.
3. Under **Project configuration → General → Change project name**, name it `orionedits-mcp`, so the address is `https://orionedits-mcp.netlify.app/mcp`. If you pick another name or a custom domain (say `mcp.orionedits.com`), change `MCP_URL` in the website's `lib/orion-data.ts` to match.
4. **Turn off Netlify's own visitor protection.** If the project has password or team-login protection (**Project configuration → General → Visitor access**, or **Access & security → Visitor access** on older screens), every request gets Netlify's login page instead of the MCP, and AI apps report an unsupported sign-in method. Set it to no protection, or protect only non-production deploys.
5. Optional: under **Project configuration → Environment variables**, set `OAUTH_SECRET` to 32+ random characters (for example the output of `openssl rand -base64 48`). Without it the key is made and kept in Netlify Blobs for you.
6. Deploy, then check it:

```sh
curl -si https://orionedits-mcp.netlify.app/mcp -X POST -H "content-type: application/json" -d "{}" | grep -i "^HTTP\|www-authenticate"
curl -s https://orionedits-mcp.netlify.app/.well-known/oauth-authorization-server
```

The first should show `401` and a `WWW-Authenticate: Bearer resource_metadata=…` line (a `401` without it means Netlify's visitor protection is still on). The second should print JSON with `registration_endpoint`. Every push to `main` redeploys.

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

Sign in from `/mcp` in Claude Code as above. Without `OAUTH_SECRET` the key lasts until the server stops, so apps sign in again after a restart. Remove it afterwards with `claude mcp remove orionedits-dev`.

## Use it locally (no Netlify, no sign-in)

```sh
npm install
npm run build
claude mcp add orionedits -s user -- node /full/path/to/orionedits-mcp/dist/index.js
```

## Develop

```sh
npm run build   # generates src/generated/data.ts, compiles to dist/, zips free packs into public/packs/
npm test        # local (stdio) and hosted (HTTP) tools, the whole OAuth flow, and the zip contents
```

The skill list is owned by the website repo. After changing skills there, run `npm run catalog` in the website, then here:

```sh
npm run sync -- ../orionedits   # copies catalog/skills.json and packs/free from the website checkout
```

Only free packs are embedded, zipped or deployed. `packs/premium/` and `packs/cookbook/` are git-ignored. `ENABLE_COOKBOOK` must stay unset: those recipes are not licensed for distribution.
