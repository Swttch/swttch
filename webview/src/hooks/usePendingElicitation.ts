import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/contexts/ApiContext';
import { getBridgeClient } from '@/api/bridge/BridgeClient';
import { useClearOnSessionLeave } from '@/hooks/useClearOnSessionLeave';
import { ElicitationAction, MessageType } from '@/shared';

export interface PendingElicitation {
  controlRequestId: string;
  /** The `elicitation` request as the CLI sent it: `mcp_server_name`, `message`, `mode`, `requested_schema`, `url`, … */
  request: Record<string, unknown>;
}

/** An MCP server's input request the CLI is waiting on (#810), first come first shown. */
export function usePendingElicitation() {
  const api = useApi();
  const [requests, setRequests] = useState<PendingElicitation[]>([]);
  const settledRef = useRef<Set<string>>(new Set());

  useClearOnSessionLeave(() => setRequests([]));

  const settle = useCallback((controlRequestId: string) => {
    settledRef.current.add(controlRequestId);
    setRequests((prev) => prev.filter((r) => r.controlRequestId !== controlRequestId));
  }, []);

  useEffect(() => {
    const bridge = getBridgeClient();
    const unsubscribeEvents = bridge.subscribe(MessageType.CLI_EVENT, (message) => {
      const event = message.payload as Record<string, unknown> | undefined;
      if (!event) return;
      if (event.type === 'control_cancel_request') {
        if (typeof event.request_id === 'string') settle(event.request_id);
        return;
      }
      if (event.type === 'system' && event.subtype === 'elicitation_complete') {
        setRequests((prev) => prev.filter((r) => !(
          r.request.mcp_server_name === event.mcp_server_name && r.request.elicitation_id === event.elicitation_id
        )));
        return;
      }
      if (event.type !== 'control_request') return;
      const request = event.request as Record<string, unknown> | undefined;
      const controlRequestId = event.request_id;
      if (request?.subtype !== 'elicitation' || typeof controlRequestId !== 'string' || settledRef.current.has(controlRequestId)) return;
      // The same open request is sent again to a screen that attaches again.
      setRequests((prev) => prev.some((r) => r.controlRequestId === controlRequestId) ? prev : [...prev, { controlRequestId, request }]);
    });
    // Answered on another screen of this session.
    const unsubscribeResolved = bridge.subscribe(MessageType.PERMISSION_RESOLVED, (message) => {
      const controlRequestId = message.payload?.controlRequestId;
      if (typeof controlRequestId === 'string') settle(controlRequestId);
    });
    return () => {
      unsubscribeEvents();
      unsubscribeResolved();
    };
  }, [settle]);

  const respond = useCallback((controlRequestId: string, action: ElicitationAction, content?: Record<string, unknown>) => {
    void api.tools.respondElicitation(controlRequestId, action, content);
    settle(controlRequestId);
  }, [api.tools, settle]);

  return { pending: requests[0] ?? null, respond };
}
