import { VISUAL_MODULES } from './guide';

/**
 * The `visualize` MCP server given to the CLIs this backend starts, so Claude can draw in its reply as it can in
 * Claude Desktop, whose own sessions have a server of this name. The chat draws a call from its arguments (the
 * webview's InlineVisual), so the server only describes the two tools and answers them.
 */
export const VISUAL_SERVER_NAME = 'visualize';
export const VISUAL_TOOL_NAMES = ['mcp__visualize__show_widget', 'mcp__visualize__read_me'] as const;

export const VISUAL_TOOLS = [
  {
    name: 'show_widget',
    description:
      'Draw a diagram, chart, mock-up or small interactive page inside your reply, where the reader sees it between ' +
      'your paragraphs. Use it when a picture says it better than text. Call read_me once before the first ' +
      'show_widget of a conversation, without telling the reader about that call.',
    inputSchema: {
      type: 'object',
      properties: {
        loading_messages: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 4,
          description:
            'One to four short status lines shown while the visual is being drawn, about five words each, in the ' +
            "reader's language. Keep them plain for serious subjects.",
        },
        title: {
          type: 'string',
          description: 'A short snake_case name that tells this visual apart from others; also its file name.',
        },
        widget_code: {
          type: 'string',
          description:
            'The SVG (starting with <svg) or the HTML fragment to draw, following read_me. No DOCTYPE, <html>, ' +
            '<head> or <body>. Colour with the CSS variables read_me lists.',
        },
      },
      // The order the arguments are asked for is the order they are written in: the waiting lines first, the code last.
      required: ['loading_messages', 'title', 'widget_code'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'read_me',
    description:
      'The rules for show_widget: how the code is drawn, which CSS variables and classes exist, and what the code ' +
      'may load. Read it silently before drawing.',
    inputSchema: {
      type: 'object',
      properties: {
        modules: {
          type: 'array',
          items: { type: 'string', enum: [...VISUAL_MODULES] },
          description: 'The kinds of visual you are about to draw.',
        },
      },
    },
    annotations: { readOnlyHint: true },
  },
];
