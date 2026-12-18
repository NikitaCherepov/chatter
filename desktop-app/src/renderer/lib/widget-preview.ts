import type { WidgetDraftPreview } from '../../main/widgets';
import { WIDGET_PRESETS } from '../../main/widget-shape';

export type WidgetPreviewTarget = { projectId: string; scope: string };
export type WidgetProposal = WidgetPreviewTarget & { proposal_id: string; name: string; version: string };
export const WIDGET_APPLIED_EVENT = 'chatter-widget-applied';
let target: WidgetPreviewTarget | null = null;
const listeners = new Set<() => void>();
export const getWidgetPreview = () => target;
export const subscribeWidgetPreview = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function openWidgetPreview(next: WidgetPreviewTarget | null) {
  target = next;
  for (const listener of listeners) listener();
}
export function readWidgetPreview(value: WidgetPreviewTarget): Promise<WidgetDraftPreview> {
  return window.electronAPI.localWidgets({ action: 'preview', scope: value.scope, projectId: value.projectId });
}
let captureWorkspace: (() => import('./widget-workspace').WidgetWorkspace | undefined) | undefined;
export function registerWidgetCaptureWorkspace(read: NonNullable<typeof captureWorkspace>) {
  captureWorkspace = read;
  return () => { if (captureWorkspace === read) captureWorkspace = undefined; };
}
/** A separate renderer instance; the user's preview and window are left alone. */
export async function captureWidgetPreview(value: WidgetPreviewTarget, requested: unknown, waitMs: unknown, isCurrent: () => boolean, signal?: AbortSignal) {
  if (requested !== 'all' && !WIDGET_PRESETS.some(item => item.id === requested)) throw Error('widget_invalid_capture_size');
  if (!captureWorkspace) throw Error('widget_capture_unavailable');
  if (!isCurrent() || signal?.aborted) throw Error('widget_scope_changed');
  const id = crypto.randomUUID();
  const { widgetShellState, widgetFont } = await import('./widget-shell-state');
  const css = getComputedStyle(document.documentElement);
  const palette = Object.fromEntries([...css].filter(key => key.startsWith('--')).map(key => [key, css.getPropertyValue(key)]));
  palette['--font-ui'] = widgetFont();
  const state = widgetShellState(value.scope, { id: 'capture-' + id, projectId: value.projectId, placement: 'floating', shape: 'auto', sizing: 'fixed' },
    WIDGET_PRESETS[3], palette, captureWorkspace()?.state);
  const draft = await readWidgetPreview(value);
  if (!isCurrent() || signal?.aborted) throw Error('widget_scope_changed');
  const abort = () => { void window.electronAPI.cancelWidgetCapture(id); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const result = await window.electronAPI.localWidgets({ action: 'capture', id, ...value, version: draft.version,
      screenshots: requested, waitMs: typeof waitMs === 'number' ? Math.max(0, Math.min(5000, Math.round(waitMs))) : 800, state });
    if (!isCurrent() || signal?.aborted) throw Error('widget_capture_cancelled');
    return result as { version: string; captures: Array<{ preset: string; width: number; height: number; mime_type: string; screenshot_base64: string }> };
  } finally { signal?.removeEventListener('abort', abort); }
}
export function widgetApplied(value: WidgetPreviewTarget) {
  window.dispatchEvent(new CustomEvent(WIDGET_APPLIED_EVENT, { detail: value }));
}
