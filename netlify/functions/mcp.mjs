// The hosted OrionEdits MCP: Streamable HTTP at https://<site>/mcp, plus its OAuth sign-in
// (discovery documents, /register, /authorize, /token).
// `npm run build` compiles src/ into dist/ before Netlify bundles this function.
// Netlify reads `config` without running the file, so the paths stay written out here;
// test/oauth.test.mjs checks they match ROUTES in src/http.ts.
import { handleRequest } from '../../dist/http.js';

export default (req) => handleRequest(req);

export const config = {
  path: [
    '/mcp',
    '/authorize',
    '/token',
    '/register',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/mcp',
  ],
};
