import type { Particles } from './appearance-effects';

export function sample(range: Particles['size'], low: number, high: number) {
  if (typeof range === 'number') return range;
  const [a, b] = range ?? [low, high];
  return a + Math.random() * (b - a);
}

// Rasterize each particle once per layer. In particular, never recreate glow gradients per frame.
export function sprite(spec: Particles, artwork?: Record<string, string>) {
  const url = spec.image && artwork?.[spec.image];
  if (url) {
    const image = new Image();
    image.src = url;
    return image;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const kind = spec.kind ?? 'snow';
  ctx.fillStyle = spec.color ?? (kind === 'petals' ? '#ffaac4' : kind === 'sparks' ? '#ffb24c' : '#ffffff');
  if (kind === 'petals') {
    ctx.beginPath();
    ctx.moveTo(12, 57);
    ctx.bezierCurveTo(0, 29, 21, 4, 43, 4);
    ctx.lineTo(42, 15);
    ctx.lineTo(54, 9);
    ctx.bezierCurveTo(64, 34, 43, 59, 12, 57);
    ctx.fill();
    ctx.fillStyle = '#ffffff52';
    ctx.beginPath();
    ctx.moveTo(12, 57);
    ctx.quadraticCurveTo(32, 41, 42, 15);
    ctx.quadraticCurveTo(51, 37, 12, 57);
    ctx.fill();
  } else if (kind === 'fireflies') {
    const glow = ctx.createRadialGradient(32,32,1,32,32,32);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(.16, spec.color ?? '#ffed81');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0,0,64,64);
  } else if (kind === 'rain') ctx.fillRect(30,0,4,64);
  else if (kind === 'sparks') ctx.fillRect(18,3,28,58);
  else {
    ctx.beginPath();
    ctx.arc(32,32,28,0,Math.PI*2);
    ctx.fill();
  }
  return canvas;
}

export function paint(ctx: CanvasRenderingContext2D, image: HTMLImageElement | HTMLCanvasElement,
  x: number, y: number, size: number, angle: number, opacity: number, tilt = 1) {
  if (!image.width || !image.height) return;
  const ratio = image.width / image.height;
  const w = size * Math.min(1, ratio) * tilt, h = size * Math.min(1, 1 / ratio);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = opacity;
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
}
