// The hosted OrionEdits MCP: Streamable HTTP at https://<site>/mcp.
// `npm run build` compiles src/ into dist/ before Netlify bundles this function.
import { handleMcpRequest } from '../../dist/http.js';

export default (req) => handleMcpRequest(req);

export const config = { path: '/mcp' };
