import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { loadNamedLibraries, themeLibrary } from './theme-libraries';
import type { Scene, EffectEvent } from '../renderer/lib/native-effect-scene';

// Runs only in the opaque-origin effect frame. The parent owns the scene.
const observers = new Set<() => void>();
const frames = new Set<(scene: Scene, dt: number) => void>();
let scene: Scene;
const subscribe = (notify: () => void) => {
  observers.add(notify);
  return () => { observers.delete(notify); };
};
function useScene() {
  return React.useSyncExternalStore(subscribe, () => scene);
}
function useAnchors(kind?: string) {
  const anchors = React.useSyncExternalStore(subscribe, () => scene.anchors);
  return React.useMemo(() => kind ? anchors.filter(a => a.kind === kind) : anchors, [anchors, kind]);
}
function useCursor() {
  return React.useSyncExternalStore(subscribe, () => scene.cursor);
}
function useFrame(draw: (scene: Scene, dt: number) => void) {
  const ref = React.useRef(draw);
  ref.current = draw;
  React.useEffect(() => {
    const run: typeof draw = (state, dt) => ref.current(state, dt);
    frames.add(run);
    requestFrame();
    return () => { frames.delete(run); };
  }, []);
}
const listeners = new Set<(event: EffectEvent) => void>();
type Signal<K extends EffectEvent['kind']> = Extract<EffectEvent, { kind: K }>;
function useSignal<K extends EffectEvent['kind']>(kind: K, handler: (event: Signal<K>) => void) {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => {
    const receive = (event: EffectEvent) => {
      if (event.kind === kind) ref.current(event as Signal<K>);
    };
    listeners.add(receive);
    return () => { listeners.delete(receive); };
  }, [kind]);
}
const usePointer = (handler: (event: Signal<'pointer'>) => void) => useSignal('pointer', handler);
const useScroll = (handler: (event: Signal<'scroll'>) => void) => useSignal('scroll', handler);
const useMessageEvents = (handler: (event: Signal<'message'>) => void) => useSignal('message', handler);

// Keep only active entrances. Share the frame clock and follow the bubble during scroll.
function useArrival(draw: (event: Signal<'message'> & { progress: number }) => void) {
  const ref = React.useRef(draw);
  ref.current = draw;
  const active = React.useRef(new Set<() => void>());
  React.useEffect(() => () => {
    for (const tick of active.current) frames.delete(tick);
    active.current.clear();
  }, []);
  useMessageEvents(event => {
    // The first text is a signal for live decorations, not a second arrival timeline.
    if (event.type === 'streamStart') return;
    const start = performance.now() + event.delay;
    const tick = () => {
      const elapsed = performance.now() - start;
      if (elapsed < 0 && !scene.reducedMotion && scene.visible) return;
      const progress = scene.reducedMotion || !scene.visible ? 1 : Math.min(1, elapsed / Math.max(1, event.duration));
      if (progress === 1) {
        frames.delete(tick);
        active.current.delete(tick);
      }
      const anchor = scene.anchors.find(a => a.id === event.anchor.id) ?? event.anchor;
      ref.current({ ...event, anchor, progress });
    };
    active.current.add(tick);
    frames.add(tick);
    requestFrame();
  });
}

let frame = 0, last = 0;
function requestFrame() {
  if (!frame && scene.visible && frames.size) frame = requestAnimationFrame(now => {
    frame = 0;
    for (const draw of frames) draw(scene, last ? Math.min((now - last) / 1000, .05) : 0);
    last = now;
    if (!scene.reducedMotion) requestFrame();
  });
}

window.addEventListener('message', async event => {
  if (event.source !== parent || !event.ports[0]) return;
  const port = event.ports[0];
  const report = (error: unknown) => port.postMessage(String(error).slice(0, 500));
  window.addEventListener('error', e => report(e.error || e.message));
  window.addEventListener('unhandledrejection', e => report(e.reason));
  const { code, layer, initial, images, libraries = [] } = event.data;
  const assets = Object.fromEntries(Object.entries(images as Record<string, Blob>).map(([k, v]) => [k, URL.createObjectURL(v)]));
  Object.assign(window, { React, useScene, useAnchors, useCursor, useFrame, usePointer, useScroll, useMessageEvents, useArrival, getScene: () => scene,
    asset: (file: string) => assets[file] });
  scene = initial;
  port.onmessage = ({ data }) => {
    if (data.event) {
      for (const receive of listeners) receive(data.event);
      return;
    }
    scene = { ...scene, ...data };
    if (!scene.visible) {
      cancelAnimationFrame(frame);
      frame = last = 0;
    }
    for (const notify of observers) notify();
    requestFrame();
  };
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    if (libraries.length) {
      await loadNamedLibraries(libraries);
      Object.assign(window, { __effectLibraries: Object.fromEntries(libraries.map((name: string) => {
        const module = themeLibrary(name);
        return [name, name === 'gsap' ? { ...module, __esModule: true, default: module.gsap } : module];
      })) });
    }
    const mod = await import(/* @vite-ignore */ url);
    const Effect = mod[layer] ?? mod.default;
    // The iframe load event precedes library imports and the first React commit.
    function SettingsDecoration() {
      React.useLayoutEffect(() => { port.postMessage({ ready: true }); }, []);
      return <Effect />;
    }
    createRoot(document.getElementById('root')!, { onUncaughtError: report }).render(
      layer === 'SettingsOverlay' ? <SettingsDecoration /> : <Effect />
    );
  } catch (error) {
    report(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}, { once: true });
