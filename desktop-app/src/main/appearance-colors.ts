import { modeBackground } from './appearance-schema';
import type { AppearanceProfile, Palette, AppearanceMaterial } from './appearance-schema';
import { appearanceFontFamily, compileAppearanceStyles, gradientColors } from './appearance-styles';
import { isAppearanceAssetURL } from './appearance-project';

const rgb = (hex: string) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
export const mixColor = (a: string, b: string, amount: number) =>
  '#' +
  rgb(a)
    .map((channel, i) =>
      Math.round(channel + (rgb(b)[i] - channel) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
const luminance = (hex: string) =>
  rgb(hex).reduce((sum, channel, i) => {
    const s = channel / 255;
    return (
      sum + (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]
    );
  }, 0);
export const contrastRatio = (a: string, b: string) => {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const minimumContrast = (text: string, backgrounds: string[]) =>
  Math.min(...backgrounds.map((bg) => contrastRatio(text, bg)));
const bestInk = (backgrounds: string[]) =>
  minimumContrast('#ffffff', backgrounds) > minimumContrast('#000000', backgrounds)
    ? '#ffffff'
    : '#000000';
// Preserve the requested hue wherever possible; correct only the contrast needed for reading.
const readable = (text: string, backgrounds: string[], ratio = 4.6) => {
  if (minimumContrast(text, backgrounds) >= ratio) return text;
  const ink = bestInk(backgrounds);
  if (minimumContrast(ink, backgrounds) < ratio) return ink;
  let low = 0,
    high = 1;
  for (let step = 0; step < 10; step++) {
    const middle = (low + high) / 2;
    if (minimumContrast(mixColor(text, ink, middle), backgrounds) >= ratio) high = middle;
    else low = middle;
  }
  return mixColor(text, ink, high);
};
const gradientSamples = (start: string, end: string) =>
  Array.from({ length: 33 }, (_, i) => mixColor(start, end, i / 32));

// Resolve the color formats accepted by styles.css without loading the wallpaper.
function paintColor(value: string) {
  const hex = value === 'white' ? '#fff' : value === 'black' ? '#000' : value;
  if (hex.startsWith('#')) {
    const full = hex.length <= 5 ? hex.slice(1).split('').map(c => c + c).join('') : hex.slice(1);
    return { color: '#' + full.slice(0, 6), alpha: parseInt(full.slice(6) || 'ff', 16) / 255 };
  }
  const match = /^(rgb|hsl)a?\((.*)\)$/.exec(value);
  if (!match) return;
  const args = match[2].trim().split(/[,\s/]+/);
  if (args.length < 3 || args.length > 4 || args.some(v => !Number.isFinite(parseFloat(v)))) return;
  const fraction = (v: string, max: number) => Math.min(1, Math.max(0, parseFloat(v) / (v.endsWith('%') ? 100 : max)));
  let channels = args.slice(0, 3).map(v => fraction(v, 255));
  if (match[1] === 'hsl') {
    const hue = ((parseFloat(args[0]) % 360) + 360) % 360;
    const light = fraction(args[2], 100);
    const amplitude = fraction(args[1], 100) * Math.min(light, 1 - light);
    channels = [0, 8, 4].map(n => {
      const k = (n + hue / 30) % 12;
      return light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    });
  }
  const color = '#' + channels.map(n => Math.round(n * 255).toString(16).padStart(2, '0')).join('');
  return { color, alpha: fraction(args[3] ?? '1', 1) };
}

// Premultiplied gradient channels stay within the bounds of their stops.
// Composite every stop over both extremes, including transparent stops.
function paintBounds(value: string, under: string[]) {
  const stops = gradientColors(value);
  const colors = (stops.length ? stops : [value]).flatMap(stop => {
    const paint = paintColor(stop);
    return paint ? under.map(bg => mixColor(bg, paint.color, paint.alpha)) : under;
  }).map(rgb);
  return [Math.min, Math.max].map(bound =>
    '#' + [0, 1, 2].map(i => bound(...colors.map(c => c[i])).toString(16).padStart(2, '0')).join(''));
}

export function paletteTokens(
  palette: Palette,
  backdrops: string[] = [palette.background],
): Record<string, string> {
  const bg = palette.background,
    dark = luminance(bg) < 0.25;
  const ink = bestInk([bg]);
  const surface = (amount: number) => {
    const lifted = mixColor(bg, '#ffffff', amount);
    // Near mid-grey, lifting every surface can make neither black nor white
    // readable throughout the UI. Keep surfaces on the same side of the ink.
    return contrastRatio(ink, lifted) >= Math.min(4.6, contrastRatio(ink, bg))
      ? lifted
      : mixColor(bg, '#000000', amount);
  };
  const primary = surface(dark ? 0.06 : 0.85);
  const input = surface(0.035),
    bubble = surface(0.045),
    hover = surface(0.08);
  const surfaces = [...backdrops, bg, primary, input, bubble, hover];
  const text = readable(palette.text, surfaces);
  const shade = (amount: number) => readable(mixColor(text, bg, amount), surfaces);
  const syntax = dark
    ? ['#c5a5e8', '#c3d59d', '#e7b78e', '#94a3b5', '#e6d19b', '#9ed6ce', '#9dc4e4', '#b8b8df']
    : ['#a626a4', '#116329', '#0550ae', '#57606a', '#6639ba', '#953800', '#0550ae', '#6e5300'];
  const tokens: Record<string, string> = {
    '--bg-primary': primary,
    '--bg-secondary': bg,
    '--bg-input': input,
    '--bg-bubble': bubble,
    '--bg-modal-hover': hover,
    '--text-primary': text,
    '--text-body': text,
    '--text-secondary': shade(0.12),
    '--text-muted': shade(0.3),
    '--text-hint': shade(0.44),
    '--border-light': mixColor(bg, text, 0.17),
    '--border-medium': mixColor(bg, text, 0.3),
    '--border-input': mixColor(bg, text, 0.3),
    '--accent': palette.accent,
    '--accent-contrast': bestInk([palette.accent]),
    '--accent-icon': readable(mixColor(palette.accent, text, 0.1), surfaces),
    '--accent-icon-light': readable(mixColor(palette.accent, bg, 0.2), surfaces),
    '--accent-icon-placeholder': shade(0.35),
    '--scrollbar-thumb': mixColor(bg, text, 0.28),
    '--scrollbar-hover': mixColor(bg, text, 0.42),
    '--shadow-card': dark
      ? '0 1px 3px #0005, 0 8px 24px #0004'
      : '0 1px 3px #080f1d1a, 0 8px 24px #080f1d14',
    '--shadow-fab': dark ? '0 2px 8px #0008' : '0 2px 8px #080f1d4d',
    '--shadow-modal': dark ? '0 8px 32px #0007' : '0 8px 32px #080f1d2e',
    '--color-scheme': dark ? 'dark' : 'light',
    '--selection-bg': mixColor(bg, palette.accent, 0.3),
    '--overlay-bg': dark ? 'rgba(0,0,0,.58)' : 'rgba(0,0,0,.3)',
  };
  tokens['--selection-text'] = readable(text, [tokens['--selection-bg']]);
  for (const [name, token] of Object.entries({
    bg: '--bg-bubble',
    hover: '--bg-modal-hover',
    accent: '--accent',
    ink: '--accent-icon',
    contrast: '--accent-contrast',
  }))
    tokens['--appearance-control-' + name] = tokens[token];
  for (const [name, color] of Object.entries({
    success: dark ? '#4ade80' : '#15803d',
    error: dark ? '#f87171' : '#b91c1c',
    info: dark ? '#60a5fa' : '#2563eb',
    warning: dark ? '#facc15' : '#85530a',
  })) {
    tokens['--color-' + name] = readable(color, surfaces);
    tokens['--color-' + name + '-contrast'] = bestInk([tokens['--color-' + name]]);
  }
  ['keyword', 'string', 'number', 'comment', 'function', 'type', 'name', 'meta'].forEach(
    (name, i) => {
      tokens['--syntax-' + name] = readable(syntax[i], surfaces);
    },
  );
  return tokens;
}

export function appearanceColors(
  profile: AppearanceProfile,
  mode: 'light' | 'dark',
  resolveImage = (url: string) => url,
  scope?: string,
  resolveAsset = (url: string) => url,
) {
  const styles = profile.styles ? compileAppearanceStyles(profile.styles, mode, scope, profile.fonts,
    path => profile.artwork?.[path] && resolveAsset(profile.artwork[path])) : undefined;
  const fontFamily = (name: string) => JSON.stringify(appearanceFontFamily(name, profile.fonts));
  const faces = Object.entries(profile.fonts ?? {}).map(([name, url]) => {
    if (!isAppearanceAssetURL(url)) return '';
    return '@font-face{font-family:' + fontFamily(name) + ';src:url(' + JSON.stringify(resolveAsset(url)) + ');font-display:swap}\n';
  }).join('');
  const p = profile[mode],
    b = modeBackground(profile, mode),
    shell = paletteTokens(p);
  const panel = p.surface ? paletteTokens({ ...p, background: p.surface }) : shell;
  if (p.surface) panel['--bg-primary'] = p.surface;
  let background = 'none',
    samples = [p.chat ?? p.background];
  if (b.type === 'gradient') samples = gradientSamples(b.color, b.color2);
  if (b.type === 'image' || b.type === 'video') {
    let overlay = styles?.overlay;
    if (overlay) {
      samples = paintBounds(overlay, ['#000000', '#ffffff']);
    } else {
      const tint = luminance(p.background) < 0.25 ? '#000000' : '#ffffff';
      const opacity = Math.max(b.dim, tint === '#000000' ? 0.6 : 0.5);
      const fill = `rgba(${rgb(tint).join(',')},${opacity})`;
      overlay = `linear-gradient(${fill},${fill})`;
      samples = ['#000000', '#ffffff'].map(bg => mixColor(bg, tint, opacity));
    }
    background = b.type === 'video' ? overlay : `${overlay},url(${JSON.stringify(resolveImage(b.image))})`;
  }
  if (b.type === 'gradient' || b.type === 'image' || b.type === 'video') {
    // When no single text color works across the entire range, add just enough neutral tint.
    const ink = bestInk(samples);
    const tint = ink === '#ffffff' ? '#000000' : '#ffffff';
    if (minimumContrast(ink, samples) < 4.6) {
      let low = 0, high = 1;
      for (let step = 0; step < 10; step++) {
        const middle = (low + high) / 2;
        const candidate = samples.map(bg => mixColor(bg, tint, middle));
        if (minimumContrast(ink, candidate) >= 4.6) high = middle;
        else low = middle;
      }
      samples = samples.map(bg => mixColor(bg, tint, high));
      if (b.type !== 'gradient') {
        const fill = `rgba(${rgb(tint).join(',')},${high})`;
        background = `linear-gradient(${fill},${fill}),${background}`;
      }
    }
    if (b.type === 'gradient') background = `linear-gradient(${b.angle}deg,${samples[0]},${samples[samples.length - 1]})`;
    else samples = gradientSamples(samples[0], samples[1]);
  }
  const backgroundColor = samples[Math.floor(samples.length / 2)];
  const alternate = profile[mode === 'light' ? 'dark' : 'light'].text;
  const preferred =
    minimumContrast(p.text, samples) >= 4.5
      ? p.text
      : minimumContrast(alternate, samples) >= 4.5
        ? alternate
        : readable(p.text, samples);
  const text = readable(preferred, samples);
  // A light answer bubble may sit on dark wallpaper or vice versa.
  // Normal priority preserves explicit theme colors (compiled with !important).
  const chat = paletteTokens({ ...p, background: backgroundColor, text }, samples);
  let bubbleCss = '';
  for (const [target, fill] of styles?.bubbleFills ?? []) {
    // Hover and focus should never resize a message under the pointer.
    if (/\[data-appearance-part="message-(assistant|streaming)"\]\)?$/.test(target)) {
      const painted = !/^(transparent|none)$/i.test(fill) && paintColor(fill)?.alpha !== 0;
      bubbleCss += target + '{--answer-width:' + (painted ? 'fit-content' : 'auto') + ';}\n';
    }
    const bounds = paintBounds(fill, [samples[0], samples[samples.length - 1]]);
    if (target.includes('[data-appearance-part="tool-call"]')) {
      const ink = readable(p.text, bounds);
      bubbleCss += target + '{--text-body:' + ink + ';--text-secondary:' + ink + ';--text-muted:' + ink + ';--text-hint:' + ink + ';}\n';
      continue;
    }
    // The wallpaper's link color may vanish on an opaque or tinted bubble.
    if (minimumContrast(chat['--accent-icon-light'], bounds) < 4.5) {
      bubbleCss += target + '{--message-link-color:' + readable(p.accent, bounds) + ';}\n';
    }
    if (minimumContrast(text, bounds) < 4.5) {
      bubbleCss += target + '{color:' + readable(p.text, bounds) + ';}\n';
    }
  }
  return {
    shell,
    panel,
    chat,
    fontFamily,
    css: faces + bubbleCss + (styles?.css ?? ''),
    background,
    samples,
  };
}

export function materialColors(palette: Palette, material: AppearanceMaterial, color: string) {
  const opacity = material.opacity;
  // Correct foreground colors against possible backdrops, never the chosen fill.
  // A translucent mid-tone can have no universally readable ink; report that risk
  // instead of silently making the material opaque.
  const backgrounds = ['#000000', '#ffffff'].map((bg) => mixColor(bg, color, opacity));
  const tokens = paletteTokens({ ...palette, background: color }, backgrounds);
  const contrastRisk = minimumContrast(tokens['--text-body'], backgrounds) < 4.5;
  const dark = luminance(color) < 0.25;
  const strength = { none: 0, soft: 0.12, medium: 0.22, strong: 0.34 }[material.shadow];
  const shadow = strength
    ? `0 ${material.shadow === 'soft' ? 2 : 8}px ${material.shadow === 'strong' ? 32 : 16}px rgba(0,0,0,${Math.min(0.65, strength * (dark ? 1.6 : 1))})`
    : 'none';
  return {
    tokens,
    contrastRisk,
    fill: `rgba(${rgb(color).join(',')},${opacity})`,
    opaque: color,
    filter: material.blur ? `blur(${material.blur}px)` : 'none',
    shadow,
    border:
      material.border === 'none'
        ? 'transparent'
        : `rgba(${rgb(tokens['--text-body']).join(',')},${material.border === 'subtle' ? 0.12 : 0.28})`,
    radius: material.radius,
    opacity,
  };
}
