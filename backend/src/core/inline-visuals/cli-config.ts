import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ccgHomeDir } from '../../config/ccg-home';
import { getPluginVersion } from '../handlers/getVersion';
import { visualServerScript } from './server-script';
import { VISUAL_SERVER_NAME, VISUAL_TOOL_NAMES } from './tools';

/** What a CLI of ours is given so it can draw visuals: the server to run, and the leave to use its tools. */
export interface InlineVisualCliConfig {
  mcpServers: Record<string, unknown>;
  args: string[];
}

/**
 * The server's program on disk, in `CCG_HOME/mcp`. Named after its own content, so backends of different versions
 * (two IDEs of one user) never write over each other's, and written whole before it takes its name, so a CLI never
 * reads half of it.
 */
function writeServerScript(env: NodeJS.ProcessEnv): string {
  const script = visualServerScript(getPluginVersion());
  const hash = createHash('sha256').update(script).digest('hex').slice(0, 12);
  const folder = resolve(ccgHomeDir(env), 'mcp');
  const file = join(folder, `visualize-${hash}.mjs`);
  if (!existsSync(file)) {
    mkdirSync(folder, { recursive: true });
    const part = `${file}.${process.pid}.part`;
    writeFileSync(part, script, 'utf8');
    renameSync(part, file);
  }
  return file;
}

/**
 * Null when the setting is off, or when the program could not be written: the visuals are optional, so that failure
 * costs the user them for this CLI and never the chat itself.
 */
export function inlineVisualCliConfig(env: NodeJS.ProcessEnv, enabled: boolean): InlineVisualCliConfig | null {
  if (!enabled) return null;
  let file: string;
  try {
    file = writeServerScript(env);
  } catch (err) {
    console.error('[node-backend]', 'Starting without inline visuals, the server program was not written:', err);
    return null;
  }
  // A host that runs this backend with Electron as node needs the server to run the same way.
  const serverEnv = env.ELECTRON_RUN_AS_NODE ? { env: { ELECTRON_RUN_AS_NODE: env.ELECTRON_RUN_AS_NODE } } : {};
  return {
    mcpServers: {
      // `alwaysLoad` (documented for --mcp-config servers) puts the two tools in front of Claude from the start, as
      // Desktop does. Left to tool search, Claude calls show_widget before it has seen its arguments and the first
      // visual of a chat comes out as a failed one.
      [VISUAL_SERVER_NAME]: { command: process.execPath, args: [file], alwaysLoad: true, ...serverEnv },
    },
    // Drawing changes nothing, so it is not asked about, as Claude Desktop does not ask. A `deny` rule of the
    // user's still wins.
    args: ['--allowedTools', VISUAL_TOOL_NAMES.join(',')],
  };
}
