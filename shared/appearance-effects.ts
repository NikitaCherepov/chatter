import { AppearanceDiagnostics, choice, color, fields, invalid, record, scalar } from './appearance-fields.js';
import { isAppearanceAssetPath } from './appearance-project.js';

export const ARRIVAL_EFFECTS = ['pixels', 'petals', 'glitch', 'ink', 'dust', 'scan', 'dissolve'] as const;
export const PARTICLE_KINDS = ['snow', 'rain', 'petals', 'fireflies', 'sparks'] as const;
type Range = number | [number, number];
type Layer = { mode?: 'light' | 'dark'; parallax?: number };
type ParticleInteraction = {
  strength?: number; radius?: number; inertia?: number; damping?: number; returnSpeed?: number;
};
export type Particles = {
  kind?: typeof PARTICLE_KINDS[number]; image?: string; color?: string;
  count?: number; size?: Range; speed?: Range; opacity?: Range;
  rotation?: boolean; wind?: number; sway?: number; interaction?: 'repel' | 'attract';
};
export type Decoration = Layer & (
  | ({ type: 'particles' } & Particles & ParticleInteraction)
  | { type: 'image'; image: string; opacity?: number; fit?: 'cover' | 'contain' | 'stretch';
      position?: 'top' | 'center' | 'bottom'; animation?: 'sway' | 'float' | 'pulse'; speed?: number }
);
export type Arrival = {
  effect?: typeof ARRIVAL_EFFECTS[number]; duration?: number; delay?: number;
  keyframes?: string; pixelSize?: number;
  mask?: { type: 'pixels' | 'dissolve' | 'ink' | 'scan' | 'image'; size?: number;
    image?: string; direction?: 'bottom-up' | 'top-down' | 'left-right' | 'right-left' };
  particles?: Particles & { motion?: 'scatter' | 'gather'; delay?: number };
};
export type NativeEffects = {
  effects?: Decoration[];
  animations?: { userMessage?: Arrival; assistantMessage?: Arrival };
  /** Internal lookup for immutable resources. Never accepted in theme.json. */
  artwork?: Record<string, string>;
};

export function isDecorationPath(path: unknown): path is string {
  return typeof path === 'string' && isAppearanceAssetPath(path) && /\.(png|jpe?g|webp|gif)$/.test(path);
}

const range = (min: number, max: number) => {
  const number = scalar(min, max);
  return (value: unknown, path: string) => {
    if (typeof value === 'number') return number(value, path);
    if (!Array.isArray(value) || value.length !== 2)
      invalid(path, value, `a number or [min, max] within ${min}..${max}`);
    const issues = new AppearanceDiagnostics();
    const low = issues.check(() => number(value[0], path + '[0]'));
    issues.check(() => scalar(low ?? min, max)(value[1], path + '[1]'));
    issues.finish();
  };
};
const image = (value: unknown, path: string) => isDecorationPath(value)
  ? value : invalid(path, value, 'a PNG, JPEG, WebP or GIF path under assets/');
const common = { mode: choice('light','dark'), parallax: scalar(-60,60) };
const particles = {
  kind: choice(...PARTICLE_KINDS), image, color,
  count: scalar(1,160,true), size: range(1,128), speed: range(0,600),
  opacity: range(0,1), rotation: (v: unknown, path: string) => typeof v === 'boolean' ? v : invalid(path, v, 'a boolean'),
  wind: scalar(-5,5), sway: scalar(0,5), interaction: choice('attract','repel'),
};
const delay = scalar(0,800);
const gridSize = scalar(3,96);
function mask(value: unknown, path: string) {
  const m = fields(value, path, { type: choice('pixels','dissolve','scan','ink','image') }, {
    image, size: gridSize, direction: choice('bottom-up','top-down','left-right','right-left'),
  });
  if (m.type === 'image' && !m.image) image(m.image, path + '.image');
  if (m.type !== 'image' && m.image) invalid(path + '.image', m.image, 'image only for an image mask');
}

function validateLayers(effects: Decoration[]) {
  if (!Array.isArray(effects) || effects.length > 8) invalid('effects', effects, 'an array of up to 8 layers');
  const issues = new AppearanceDiagnostics();
  const type = choice('particles','image');
  let count = 0;
  for (const [index, layer] of effects.entries()) {
    const path = `effects[${index}]`;
    issues.check(() => {
      if (type(record(layer, path).type, path + '.type') === 'particles') {
        const parsed = fields(layer, path, { type }, {
          ...common, ...particles, strength: scalar(0,3), radius: scalar(1,600),
          inertia: scalar(0,1), damping: scalar(.1,1), returnSpeed: scalar(.01,1),
        });
        count += parsed.count ?? 32;
      } else {
        fields(layer, path, { type, image }, {
          ...common, opacity: scalar(0,1), fit: choice('cover','contain','stretch'),
          position: choice('top','center','bottom'), animation: choice('sway','pulse','float'), speed: scalar(0,10),
        });
      }
    });
  }
  issues.finish();
  if (count > 320) invalid('effects', count, 'at most 320 particles across all layers (default 32 per layer)');
}

export function validateNativeEffects({ effects, animations }: NativeEffects, frames: Set<string> | undefined) {
  const issues = new AppearanceDiagnostics();
  if (effects !== undefined) issues.check(() => validateLayers(effects));
  const arrival = (v: any, path: string) => {
    fields(v, path, {}, {
      effect: choice(...ARRIVAL_EFFECTS), duration: scalar(50,1600), delay, pixelSize: gridSize,
      keyframes: (name: string, key: string) => {
        if (frames && !frames.has(name)) invalid(key, name, 'a matching @keyframes name defined in styles.css');
      },
      mask,
      particles: (p: unknown, key: string) => fields(p, key, {}, { ...particles, delay, motion: choice('scatter','gather') }),
    });
    if (!v.effect && !v.mask && !v.keyframes && !v.particles)
      invalid(path, v, 'at least one of effect, mask, keyframes, particles');
  };
  if (animations !== undefined)
    issues.check(() => fields(animations, 'animations', {}, { userMessage: arrival, assistantMessage: arrival }));
  issues.finish();
}

export function decorationFiles(profile: NativeEffects, cssFiles?: Iterable<string>) {
  const paths = new Set(cssFiles);
  for (const item of profile.effects ?? []) if (item.image) paths.add(item.image);
  for (const item of Object.values(profile.animations ?? {})) {
    if (item.mask?.image) paths.add(item.mask.image);
    if (item.particles?.image) paths.add(item.particles.image);
  }
  return paths;
}
