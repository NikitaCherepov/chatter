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
export function wallpaperClock(requestTick: () => void) {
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

  const frames = new Map<number, FrameRequestCallback>();
  const css = new Map<CSSAnimation, number>();
  let limited = false, requested = false;
  let nativeFrame: number | undefined;

  function schedule() {
    if (stopped !== undefined || requested || !(frames.size || css.size)) return;
    requested = true;
    if (limited) requestTick();
    else nativeFrame = request(draw);
  }

  function draw(timestamp: number) {
    requested = false;
    nativeFrame = undefined;
    if (stopped !== undefined) return;
    const t = timestamp - elapsed;
    for (const [animation, start] of css) {
      if (animation.playState !== 'paused') { css.delete(animation); continue; }
      const position = (t - start) * animation.playbackRate;
      animation.currentTime = position;
      if (animation.playbackRate > 0 && position >= Number(animation.effect?.getComputedTiming().endTime)) {
        css.delete(animation);
        animation.finish();
      }
    }
    // Callbacks registered by a draw belong to the next tick.
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      frames.delete(id);
      try { callback?.(t); } catch (error) { window.reportError(error); }
    }
    schedule();
  }

  function stopFrame() {
    if (nativeFrame !== undefined) cancel(nativeFrame);
    nativeFrame = undefined;
    requested = false;
  }

  // CSS keyframes run outside requestAnimationFrame. Sample their existing
  // timeline on the same ticks, leaving media and author-paused effects alone.
  function trackAnimations() {
    if (!limited || stopped !== undefined) return;
    const t = time();
    for (const animation of document.getAnimations()) {
      if (!(animation instanceof CSSAnimation) || css.has(animation) ||
          animation.playState !== 'running' || animation.playbackRate <= 0 ||
          typeof animation.currentTime !== 'number') continue;
      css.set(animation, t - animation.currentTime / animation.playbackRate);
      animation.pause();
    }
    schedule();
  }
  // Many keyframes can start together. Discover them once per batch.
  let scan = 0;
  document.addEventListener('animationstart', () => {
    if (limited && !scan) scan = request(() => {
      scan = 0;
      trackAnimations();
    });
  }, true);

  window.requestAnimationFrame = callback => {
    const id = ++next;
    frames.set(id, callback);
    schedule();
    return id;
  };
  window.cancelAnimationFrame = id => { frames.delete(id); };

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
  // This iframe has DOM timers even when the host also loads Node typings.
  const browser: Window = window;
  browser.setTimeout = timer.bind(null, false);
  browser.setInterval = timer.bind(null, true);
  browser.clearTimeout = browser.clearInterval = id => {
    if (id === undefined) return;
    pending.get(id)?.stop();
    pending.delete(id);
  };

  return {
    setFps(fps: number) {
      stopFrame();
      limited = fps > 0;
      if (limited) trackAnimations();
      else {
        for (const animation of css.keys()) {
          if (animation.playState !== 'paused') continue;
          if (stopped !== undefined) animations.add(animation);
          else animation.play();
        }
        css.clear();
      }
      schedule();
    },
    tick() { if (limited && requested) draw(now()); },
    get paused() { return stopped !== undefined; },
    setPaused(pause: boolean) {
      if (pause === (stopped !== undefined)) return;
      if (pause) {
        stopped = now();
        stopFrame();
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
        trackAnimations();
        schedule();
        for (const item of media) if (item.isConnected) void item.play().catch(() => {});
        media.clear();
        for (const svg of drawings) if (svg.isConnected) svg.unpauseAnimations();
        drawings.clear();
        for (const job of pending.values()) job.start();
      }
    },
  };
}
