import type { WidgetDraftPreview } from '../../main/widgets';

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
  return window.electronAPI.localWidgets({ action: 'preview', ...value });
}
export function widgetApplied(value: WidgetPreviewTarget) {
  window.dispatchEvent(new CustomEvent(WIDGET_APPLIED_EVENT, { detail: value }));
}
