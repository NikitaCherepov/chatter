import { isAppearanceAssetPath } from './appearance-project.js';

export const ARRIVAL_EFFECTS = ['pixels', 'petals', 'glitch', 'ink', 'dust', 'scan', 'dissolve'] as const;
export const PARTICLE_KINDS = ['snow', 'rain', 'petals', 'fireflies', 'sparks'] as const;
type Range = number | [number, number];
type Layer = { mode?: 'light' | 'dark'; parallax?: number };
export type Particles = {
  kind?: typeof PARTICLE_KINDS[number]; image?: string; color?: string;
  count?: number; size?: Range; speed?: Range; opacity?: Range;
  rotation?: boolean; wind?: number; sway?: number; interaction?: 'repel' | 'attract';
};
export type Decoration = Layer & (
  | ({ type: 'particles' } & Particles)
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

type Rule = (value: any) => boolean;
const choice = (...items: readonly string[]): Rule => v => items.includes(v);
const scalar = (min: number, max: number): Rule => v => Number.isFinite(v) && v >= min && v <= max;
const range = (min: number, max: number): Rule => {
  const valid = scalar(min, max);
  return v => valid(v) || (Array.isArray(v) && v.length === 2 && v.every(valid) && v[0] <= v[1]);
};
function fields(value: any, rules: Record<string, Rule>) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => Object.prototype.hasOwnProperty.call(rules, k) && rules[k](value[k]));
}
const common = { mode: choice('light','dark'), parallax: scalar(-60,60) };
const particles: Record<string, Rule> = {
  kind: choice(...PARTICLE_KINDS), image: isDecorationPath, color: v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
  count: v => Number.isInteger(v) && v > 0 && v <= 160, size: range(1,128), speed: range(0,600),
  opacity: range(0,1), rotation: v => typeof v === 'boolean', wind: scalar(-5,5), sway: scalar(0,5),
  interaction: choice('attract','repel'),
};
const delay = scalar(0,800);
const gridSize = scalar(3,96);
function arrival(v: any, frames: Set<string>) {
  return fields(v, {
    effect: choice(...ARRIVAL_EFFECTS), duration: scalar(50,1600), delay, pixelSize: gridSize,
    keyframes: name => frames.has(name),
    mask: m => fields(m, { type: choice('pixels','dissolve','scan','ink','image'), image: isDecorationPath,
      size: gridSize, direction: choice('bottom-up','top-down','left-right','right-left') }) &&
      m.type && (m.type === 'image' ? !!m.image : !m.image),
    particles: p => fields(p, { ...particles, delay, motion: choice('scatter','gather') }),
  }) && Boolean(v.effect || v.mask || v.keyframes || v.particles);
}

export function validNativeEffects(profile: NativeEffects, frames: Set<string>) {
  const { effects, animations } = profile;
  if (effects !== undefined) {
    if (!Array.isArray(effects) || effects.length > 8) return false;
    let count = 0;
    for (const layer of effects) {
      if (layer?.type === 'particles') {
        if (!fields(layer, { ...common, ...particles, type: choice('particles') })) return false;
        count += layer.count ?? 32;
      } else if (layer?.type !== 'image' || !layer.image || !fields(layer, {
        ...common, type: choice('image'), image: isDecorationPath, opacity: scalar(0,1),
        fit: choice('cover','contain','stretch'), position: choice('top','center','bottom'),
        animation: choice('sway','pulse','float'), speed: scalar(0,10),
      })) return false;
    }
    if (count > 320) return false;
  }
  const check = (v: any) => arrival(v, frames);
  return animations === undefined || fields(animations, { userMessage: check, assistantMessage: check });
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
