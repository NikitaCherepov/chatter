import { useContext, useEffect, useRef } from 'react';
import { WidgetWorkspaceContext } from '../lib/widget-workspace-context';
import { registerWidgetCaptureWorkspace } from '../lib/widget-preview';
import { captureDesktopRequestScope } from '../lib/api';
import { readRuntimeRequest } from '../lib/widget-workspace';
import { canReadAppearanceRequest, canRunAppearanceAction, parseAppearanceBridgeRequest, parseAppearanceShellAction, type AppearanceBridgeRequest } from '../../main/appearance-shell-types';

/** The hidden instance uses the same workspace controllers and permissions as a visible widget. */
export function WidgetCaptureController() {
  const bridge = useContext(WidgetWorkspaceContext);
  const current = useRef(bridge); current.current = bridge;
  const pending = useRef(new Map<string, { id: string; request: AppearanceBridgeRequest; abort: AbortController }>());
  useEffect(() => registerWidgetCaptureWorkspace(() => current.current), []);
  useEffect(() => {
    const ownsScope = captureDesktopRequestScope();
    const workspaceScope = bridge?.state.scopeId;
    const stop = window.electronAPI.onWidgetCaptureWorkspace(payload => {
      const key = payload.id + ':' + payload.value?.requestId;
      if (payload.channel === 'dispose') {
        for (const [key, job] of pending.current) if (job.id === payload.id) { job.abort.abort(); pending.current.delete(key); }
        return;
      }
      if (payload.channel === 'cancel') {
        pending.current.get(payload.id + ':' + payload.value)?.abort.abort(); return;
      }
      const reply = (result?: unknown, error?: string, progress?: unknown) => window.electronAPI.widgetCaptureReply({
        id: payload.id, requestId: payload.value?.requestId, result, error, progress,
      });
      if (!ownsScope() || workspaceScope !== current.current?.state.scopeId) { void reply(undefined, 'widget_scope_changed'); return; }
      if (payload.channel === 'action') {
        const action = parseAppearanceShellAction(payload.value);
        if (action && payload.state && canRunAppearanceAction(payload.state, action)) current.current?.onAction(action);
        return;
      }
      const request = parseAppearanceBridgeRequest(payload.value);
      if (!request || !payload.state || !canReadAppearanceRequest(payload.state, request)) { void reply(undefined, 'widget_capture_request_invalid'); return; }
      const abort = new AbortController();
      const owner = current.current;
      pending.current.set(key, { id: payload.id, request, abort });
      const context = { signal: abort.signal, onProgress: (progress: any) => { if (ownsScope() && !abort.signal.aborted) void reply(undefined, undefined, progress); } };
      void (async () => {
        try {
          let result;
          if (owner) result = await owner.onRequest(request, context);
          else if (request.method === 'ai' || request.method === 'service') result = await readRuntimeRequest(request, context, payload.state!.activeChatId, 'widget');
          else throw Error('workspace_unavailable');
          if (ownsScope() && !abort.signal.aborted) await reply(result);
        } catch (error) { await reply(undefined, error instanceof Error ? error.message : String(error)); }
        finally {
          pending.current.delete(key);
          if (!abort.signal.aborted) owner?.onRequestComplete?.(request);
          else if (request.method === 'settings') owner?.onCancelRequest?.(request.requestId);
        }
      })();
    });
    return () => {
      stop();
      void window.electronAPI.cancelWidgetCapture();
      for (const job of pending.current.values()) job.abort.abort();
      pending.current.clear();
    };
  }, [bridge?.state.scopeId]);
  return null;
}
