import { VISUAL_GUIDE_CORE, VISUAL_GUIDE_SECTIONS, VISUAL_MODULES } from './guide';
import { VISUAL_SERVER_NAME, VISUAL_TOOLS } from './tools';

/**
 * The `visualize` server as a program the CLI runs itself, over stdio: newline-separated JSON-RPC, which is all MCP's
 * stdio transport is. It has no dependencies, so the text below is the whole program, and the backend writes it to a
 * file where it keeps its other MCP files instead of shipping one more bundle beside itself.
 *
 * Stdio rather than this backend's own HTTP server: a user behind a proxy has HTTP_PROXY set, and the CLI then
 * sends even a loopback MCP address to the proxy, where the server fails to connect.
 */
const PROGRAM = `
import { createInterface } from 'node:readline';

function guide(modules) {
  const asked = Array.isArray(modules) ? modules : [];
  return [DATA.core, ...DATA.modules.filter((name) => asked.includes(name)).map((name) => DATA.sections[name])].join('\\n');
}

function callTool(name, args) {
  const text = (value, isError) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) });
  if (name === 'show_widget') {
    if (typeof args.widget_code !== 'string' || args.widget_code.trim() === '') return text('widget_code is empty: nothing was drawn.', true);
    return text('The visual is drawn and the reader can see it. Do not repeat its content in text.');
  }
  if (name === 'read_me') return text(guide(args.modules));
  return text('Unknown tool: ' + name, true);
}

function resultFor(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: DATA.name, version: DATA.version },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: DATA.tools };
    case 'tools/call':
      return callTool(params.name, params.arguments || {});
    default:
      return undefined;
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\\n');
    return;
  }
  // A notification has no id and takes no answer.
  if (!message || message.id === undefined || typeof message.method !== 'string') return;
  const result = resultFor(message.method, message.params || {});
  const answer = result === undefined
    ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }
    : { jsonrpc: '2.0', id: message.id, result };
  process.stdout.write(JSON.stringify(answer) + '\\n');
});
// The CLI closes the pipe when it is done with the server.
lines.on('close', () => process.exit(0));
`;

export function visualServerScript(version: string): string {
  const data = {
    name: VISUAL_SERVER_NAME,
    version,
    tools: VISUAL_TOOLS,
    core: VISUAL_GUIDE_CORE,
    modules: VISUAL_MODULES,
    sections: VISUAL_GUIDE_SECTIONS,
  };
  return `// Written by Swttch: the visualize MCP server the chat's CLI runs.\nconst DATA = ${JSON.stringify(data)};\n${PROGRAM}`;
}
