#!/usr/bin/env node
// Local mode: runs on the user's computer over stdio and does the work itself
// (installs skills, renders captions). The hosted mode lives in http.ts.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const server = createServer({ mode: 'local', licenseKey: process.env.ORIONEDITS_LICENSE_KEY });
await server.connect(new StdioServerTransport());
