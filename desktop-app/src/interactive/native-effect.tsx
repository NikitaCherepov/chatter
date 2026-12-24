import * as React from 'react';
import { createRoot } from 'react-dom/client';
import type { Scene } from '../renderer/lib/native-effect-scene';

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
  const { code, layer, initial, images } = event.data;
  const assets = Object.fromEntries(Object.entries(images as Record<string, Blob>).map(([k, v]) => [k, URL.createObjectURL(v)]));
  Object.assign(window, { React, useScene, useAnchors, useCursor, useFrame, getScene: () => scene,
    asset: (file: string) => assets[file] });
  scene = initial;
  port.onmessage = ({ data }) => {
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
    const mod = await import(/* @vite-ignore */ url);
    const Effect = mod[layer] ?? mod.default;
    createRoot(document.getElementById('root')!, { onUncaughtError: report }).render(<Effect />);
  } catch (error) {
    report(error);
  } finally {
    URL.revokeObjectURL(url);
  }
}, { once: true });
