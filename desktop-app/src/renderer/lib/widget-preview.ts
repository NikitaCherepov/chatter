import type { WidgetDraftPreview } from '../../main/widgets';
import { WIDGET_PRESETS } from '../../main/widget-shape';

export type WidgetCapture = { preset: string; width: number; height: number; screenshot_base64: string; mime_type: 'image/png' };
export type WidgetCaptureJob = {
  presets: string[]; waitMs: number; isCurrent: () => boolean;
  signal?: AbortSignal;
  resolve: (result: { version: string; captures: WidgetCapture[] }) => void;
  reject: (error: Error) => void;
};

export type WidgetPreviewTarget = { projectId: string; scope: string };
export type WidgetProposal = WidgetPreviewTarget & { proposal_id: string; name: string; version: string };
export const WIDGET_APPLIED_EVENT = 'chatter-widget-applied';
let target: (WidgetPreviewTarget & { capture?: WidgetCaptureJob }) | null = null;
const listeners = new Set<() => void>();
export const getWidgetPreview = () => target;
export const subscribeWidgetPreview = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function openWidgetPreview(next: WidgetPreviewTarget | null) {
  if (target?.capture && next !== target) target.capture.reject(Error('widget_capture_cancelled'));
  target = next;
  for (const listener of listeners) listener();
}
export function readWidgetPreview(value: WidgetPreviewTarget): Promise<WidgetDraftPreview> {
  return window.electronAPI.localWidgets({ action: 'preview', scope: value.scope, projectId: value.projectId });
}
/** Use the real user preview and its disposable SDK storage; never apply the draft. */
export async function captureWidgetPreview(value: WidgetPreviewTarget, requested: unknown, waitMs: unknown, isCurrent: () => boolean, signal?: AbortSignal) {
  const presets = requested === 'all' ? WIDGET_PRESETS.map(item => item.id) : [requested];
  if (!presets.length || presets.some(id => !WIDGET_PRESETS.some(item => item.id === id))) throw Error('widget_invalid_capture_size');
  if (target) throw Error('widget_preview_busy');
  if (!isCurrent() || signal?.aborted) throw Error('widget_scope_changed');
  let job!: WidgetCaptureJob;
  let timer: ReturnType<typeof setTimeout>;
  const abort = () => job.reject(Error('widget_capture_cancelled'));
  try {
    return await new Promise<{ version: string; captures: WidgetCapture[] }>((resolve, reject) => {
      job = { presets: presets as string[], waitMs: typeof waitMs === 'number' ? Math.max(0, Math.min(5000, waitMs)) : 800, isCurrent, signal, resolve, reject };
      timer = setTimeout(() => reject(Error('widget_capture_timeout')), 40000);
      signal?.addEventListener('abort', abort, { once: true });
      target = { ...value, capture: job };
      for (const listener of listeners) listener();
    });
  } finally {
    clearTimeout(timer!);
    signal?.removeEventListener('abort', abort);
    if (getWidgetPreview()?.capture === job) {
      target = null;
      for (const listener of listeners) listener();
    }
  }
}
export function widgetApplied(value: WidgetPreviewTarget) {
  window.dispatchEvent(new CustomEvent(WIDGET_APPLIED_EVENT, { detail: value }));
}
