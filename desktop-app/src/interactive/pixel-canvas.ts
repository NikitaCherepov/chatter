import { useRef } from 'react';
import type { Scene } from '../renderer/lib/native-effect-scene';

type Draw = (scene: Scene, dt: number) => void;

function createBatch(canvas: HTMLCanvasElement, x: number, y: number, width: number, height: number) {
  canvas.width = width;
  canvas.height = height;
  Object.assign(canvas.style, { position: 'absolute', left: x + 'px', top: y + 'px', pointerEvents: 'none' });
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  const pixels = new Uint32Array(image.data.buffer);
  // Public colours use 0xRRGGBB. ImageData is RGBA on little-endian desktops.
  function rgba(rgb: number) {
    return 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | ((rgb >>> 16) & 255);
  }
  let fresh = false;
  function rect(px: number, py: number, w: number, h: number, rgb: number) {
    const left = Math.round(px) - x, top = Math.round(py) - y;
    const end = Math.min(width, left + w), bottom = Math.min(height, top + h);
    if (left >= width || top >= height || end <= 0 || bottom <= 0) return;
    if (fresh) { pixels.fill(0); fresh = false; }
    const color = rgba(rgb);
    for (let row = Math.max(0, top); row < bottom; row++) {
      const offset = row * width;
      for (let col = Math.max(0, left); col < end; col++) pixels[offset + col] = color;
    }
  }
  const api = { x, y, width, height, rect,
    dot(px: number, py: number, rgb: number, size = 1) { rect(px, py, size, size, rgb); },
    clear: (rgb: number) => { pixels.fill(rgba(rgb)); fresh = false; },
  };
  return { canvas, api, draw(fn: (batch: typeof api) => void) {
    fresh = true;
    fn(api);
    if (fresh) pixels.fill(0);
    ctx.putImageData(image, 0, 0);
  } };
}

export function pixelCanvasHook(useFrame: (draw: Draw) => void) {
  return function usePixelCanvas(draw: (batch: ReturnType<typeof createBatch>['api'], scene: Scene, dt: number) => void) {
    const ref = useRef<HTMLCanvasElement>(null);
    const cached = useRef<ReturnType<typeof createBatch> | null>(null);
    useFrame((scene, dt) => {
      const canvas = ref.current;
      if (!canvas) return;
      const { x = 0, y = 0 } = scene.viewport ?? {};
      const { width, height } = scene.viewport ?? scene;
      if (width < 1 || height < 1) return;
      const prev = cached.current?.api;
      if (!cached.current || canvas !== cached.current.canvas || !prev || x !== prev.x || y !== prev.y || width !== prev.width || height !== prev.height) {
        cached.current = createBatch(canvas, x, y, width, height);
      }
      cached.current.draw(batch => draw(batch, scene, dt));
    });
    return ref;
  };
}
