// One instance per effect iframe. Measure synchronous SDK frame callbacks only.
let target: MessagePort | undefined;
let pending: number | undefined;
let since = 0, count = 0, total = 0, peak = 0, workerPeak = 0;
export function measureEffects(port?: MessagePort) {
  if (pending !== undefined) window.clearTimeout(pending);
  pending = undefined;
  target = port;
  since = performance.now();
  count = total = peak = workerPeak = 0;
}
export function frameStart() { return target ? performance.now() : undefined; }
export function frameEnd(start?: number) {
  if (start === undefined || !target) return;
  const now = performance.now(), cost = now - start;
  count++;
  total += cost;
  peak = Math.max(peak, cost);
  flush(now);
}
export function workerDone(duration: number) {
  if (!target) return;
  workerPeak = Math.max(workerPeak, duration);
  // A button-triggered job may be the only event in a controller with no frame loop.
  const now = performance.now();
  if (now - since >= 1000) flush(now);
  else if (pending === undefined) pending = window.setTimeout(() => {
    pending = undefined;
    flush(performance.now(), true);
  }, 1000 - (now - since));
}
function flush(now: number, due = false) {
  if (!target || (!due && now - since < 1000)) return;
  target.postMessage({ metrics: { hz: Math.round(count * 1000 / (now - since)),
    avg: count ? total / count : 0, peak, workerPeak } });
  measureEffects(target);
}
