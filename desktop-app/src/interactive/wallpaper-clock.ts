// Each extension frame has its own module instance. Outstanding computations
// may finish during a pause, but must not start another cycle via onResult.
let stopped: number | undefined;
export function deliverComputeResult(deliver: () => void) {
  if (stopped === undefined) deliver();
  else window.setTimeout(deliver, 0);
}

// Installed only in an isolated wallpaper iframe, before its module is loaded.
// Both SDK callbacks and ordinary requestAnimationFrame loops use this clock.
// Date.now() remains wall time (e.g. for an actual clock on the desktop).
export function wallpaperClock() {
  const now = performance.now.bind(performance);
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const timeout = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  let elapsed = 0;
  let next = 0;
  const pending = new Map<number, { start(): void; stop(): void }>();
  const animations = new Set<Animation>();
  const media = new Set<HTMLMediaElement>();
  const drawings = new Set<SVGSVGElement>();
  const time = () => (stopped ?? now()) - elapsed;
  performance.now = time;

  window.requestAnimationFrame = draw => {
    const id = ++next;
    let handle: number;
    const job = {
      start() {
        handle = request(timestamp => {
          pending.delete(id);
          draw(timestamp - elapsed);
        });
      },
      stop() { cancel(handle); },
    };
    pending.set(id, job);
    if (stopped === undefined) job.start();
    return id;
  };
  window.cancelAnimationFrame = id => {
    pending.get(id)?.stop();
    pending.delete(id);
  };

  // Keep the remaining delay, including the first tick of a paused interval.
  function timer(repeat: boolean, callback: TimerHandler, delay = 0, ...args: unknown[]) {
    if (typeof callback !== 'function') throw new TypeError('Expected a timer callback');
    const id = ++next;
    let due = time() + delay;
    let handle: number;
    const job = {
      start() {
        handle = timeout(() => {
          if (repeat) {
            due = time() + delay;
            job.start();
          } else pending.delete(id);
          callback.apply(window, args);
        }, Math.max(0, due - time()));
      },
      stop() { clear(handle); },
    };
    pending.set(id, job);
    if (stopped === undefined) job.start();
    return id;
  }
  window.setTimeout = timer.bind(null, false);
  window.setInterval = timer.bind(null, true);
  window.clearTimeout = window.clearInterval = id => {
    if (id !== undefined) window.cancelAnimationFrame(id);
  };

  return {
    get paused() { return stopped !== undefined; },
    setPaused(pause: boolean) {
      if (pause === (stopped !== undefined)) return;
      if (pause) {
        stopped = now();
        for (const job of pending.values()) job.stop();
        for (const animation of document.getAnimations()) {
          if (animation.playState !== 'running') continue;
          animation.pause();
          animations.add(animation);
        }
        for (const item of document.querySelectorAll<HTMLMediaElement>('video, audio')) {
          if (item.paused || item.ended) continue;
          item.pause();
          media.add(item);
        }
        for (const svg of document.querySelectorAll('svg')) {
          if (svg.ownerSVGElement || svg.animationsPaused()) continue;
          svg.pauseAnimations();
          drawings.add(svg);
        }
      } else {
        elapsed += now() - stopped!;
        stopped = undefined;
        for (const animation of animations) if (animation.playState === 'paused') animation.play();
        animations.clear();
        for (const item of media) if (item.isConnected) void item.play().catch(() => {});
        media.clear();
        for (const svg of drawings) if (svg.isConnected) svg.unpauseAnimations();
        drawings.clear();
        for (const job of pending.values()) job.start();
      }
    },
  };
}
