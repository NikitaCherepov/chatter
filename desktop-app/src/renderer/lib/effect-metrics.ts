import { getShowFps, subscribeAppSettings } from './app-settings';

const samples = new Map<MessagePort, { time: number; line: string; peak: number }>();
export function observeEffect(port: MessagePort) {
  let enabled: boolean | undefined;
  function refresh() {
    const next = getShowFps();
    if (enabled === next) return;
    if (enabled || next) port.postMessage({ measureEffects: next });
    enabled = next;
    if (!next) samples.delete(port);
  }
  refresh();
  const off = subscribeAppSettings(refresh);
  return () => { off(); samples.delete(port); };
}
export function recordEffect(port: MessagePort, label: string, value: Record<string, number>) {
  const { hz, avg, peak, workerPeak } = value;
  if (!getShowFps() || ![hz, avg, peak, workerPeak].every(Number.isFinite)) return;
  samples.set(port, { time: performance.now(), peak,
    line: label + ' · ' + hz + ' SDK fps · μ ' + avg.toFixed(1) + ' ms · max ' + peak.toFixed(1) + ' ms' +
      (workerPeak ? ' · Worker max ' + workerPeak.toFixed(1) + ' ms' : '') });
}
export function effectSummary() {
  const now = performance.now();
  return [...samples.values()].filter(item => now - item.time < 2500)
    .sort((a, b) => b.peak - a.peak).map(item => item.line).join('\n');
}
