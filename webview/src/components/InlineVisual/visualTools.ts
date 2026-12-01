/**
 * The `visualize` tools: Claude draws a picture, a diagram or a small interactive page in the middle of its reply.
 * Claude Desktop gives its own sessions a server of this name, and the plugin gives its sessions one of the same
 * name (backend/src/core/inline-visuals), so a call reads the same whichever of the two wrote it.
 */
export const SHOW_WIDGET_TOOL = 'mcp__visualize__show_widget';
export const VISUAL_READ_ME_TOOL = 'mcp__visualize__read_me';

/** One visual as its call says it. `code` is partial while the call is still being written. */
export interface VisualInput {
  title: string;
  code: string;
  loadingMessages: string[];
}

export function visualInputOf(input: Record<string, unknown> | undefined): VisualInput {
  const title = typeof input?.title === 'string' ? input.title : '';
  const code = typeof input?.widget_code === 'string' ? input.widget_code : '';
  const messages = Array.isArray(input?.loading_messages) ? input.loading_messages : [];
  return {
    title,
    code,
    loadingMessages: messages.filter((message): message is string => typeof message === 'string' && message !== ''),
  };
}
