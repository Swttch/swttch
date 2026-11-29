import { mcpToolSessionScopeLabel } from '@/pages/ChatPage/message-renderers/ToolRenderers/Mcp/humanize';

/**
 * How a permission prompt names a tool in the lines that allow it ("Yes, allow all <name> this session", "… in this
 * project"): an MCP tool in its readable form (`mcp__demo_notes__echo_value` reads `Demo Notes [echo_value]`, a
 * JetBrains IDE tool by its action), any other tool by its own name.
 */
export function formatToolName(toolName: string): string {
  return mcpToolSessionScopeLabel(toolName);
}
