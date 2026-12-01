import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inlineVisualCliConfig } from '../cli-config';
import { VISUAL_GUIDE_CORE } from '../guide';
import { VISUAL_TOOL_NAMES } from '../tools';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-visuals-'));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

interface Server {
  command: string;
  args: string[];
}

function server(): Server {
  const config = inlineVisualCliConfig({ CCG_HOME: home }, true);
  return config!.mcpServers.visualize as Server;
}

/** Runs the program as the CLI would and answers each message with the line it writes back. */
async function talk(messages: Array<Record<string, unknown>>): Promise<Array<Record<string, any>>> {
  const { command, args } = server();
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const answers: Array<Record<string, any>> = [];
  const expected = messages.filter((message) => message.id !== undefined).length;
  await new Promise<void>((done, failed) => {
    child.on('error', failed);
    createInterface({ input: child.stdout }).on('line', (line) => {
      answers.push(JSON.parse(line));
      if (answers.length === expected) done();
    });
    for (const message of messages) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  });
  const exited = new Promise<number | null>((done) => child.on('exit', done));
  child.stdin.end();
  expect(await exited).toBe(0);
  return answers;
}

describe('inlineVisualCliConfig', () => {
  it('gives nothing when the setting is off, and writes no file', () => {
    expect(inlineVisualCliConfig({ CCG_HOME: home }, false)).toBeNull();
    expect(readdirSync(home)).toEqual([]);
  });

  it('writes the server program once and allows its two tools', () => {
    const first = inlineVisualCliConfig({ CCG_HOME: home }, true)!;
    inlineVisualCliConfig({ CCG_HOME: home }, true);
    expect(readdirSync(join(home, 'mcp'))).toEqual([expect.stringMatching(/^visualize-[0-9a-f]{12}\.mjs$/)]);
    expect(first.args).toEqual(['--allowedTools', VISUAL_TOOL_NAMES.join(',')]);
  });

  it('runs under the node that runs the backend, as node when the host is Electron', () => {
    expect(server()).toMatchObject({ command: process.execPath, alwaysLoad: true });
    const electron = inlineVisualCliConfig({ CCG_HOME: home, ELECTRON_RUN_AS_NODE: '1' }, true)!;
    expect(electron.mcpServers.visualize).toMatchObject({ env: { ELECTRON_RUN_AS_NODE: '1' } });
  });
});

describe('the visualize server program', () => {
  it('speaks MCP over stdio: it starts, lists its two tools and answers them', async () => {
    const answers = await talk([
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name: 'read_me', arguments: { modules: ['diagram'] } } },
      { id: 4, method: 'tools/call', params: { name: 'show_widget', arguments: { widget_code: '<p>hi</p>' } } },
      { id: 5, method: 'tools/call', params: { name: 'show_widget', arguments: { widget_code: '  ' } } },
      { id: 6, method: 'resources/list' },
    ]);
    const [init, list, guide, drawn, empty, unknown] = answers;
    expect(init.result).toMatchObject({ protocolVersion: '2025-11-25', serverInfo: { name: 'visualize' } });
    expect(list.result.tools.map((tool: { name: string }) => `mcp__visualize__${tool.name}`)).toEqual([...VISUAL_TOOL_NAMES]);
    const text: string = guide.result.content[0].text;
    expect(text.startsWith(VISUAL_GUIDE_CORE)).toBe(true);
    expect(text).toContain('## Diagrams (SVG)');
    expect(text).not.toContain('## Charts');
    expect(drawn.result.isError).toBeUndefined();
    expect(empty.result.isError).toBe(true);
    expect(unknown.error.code).toBe(-32601);
  });
});
