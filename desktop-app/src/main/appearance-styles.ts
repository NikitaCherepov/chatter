// Native styles are a small CSS dialect, shared by the library, disk loader and renderer.
// Only generated selectors and fully matched paint values may reach the stylesheet.
import { AppearanceDiagnostics } from './appearance-fields.js';
import { isDecorationPath } from './appearance-effects.js';
export const APPEARANCE_CSS_BYTES = 32 * 1024;
export const APPEARANCE_FONTS = [
  'Inter', 'Segoe UI', 'Arial', 'Georgia', 'Verdana', 'Trebuchet MS',
  'Consolas', 'Cascadia Code', 'JetBrains Mono', 'Pixelify Sans',
];
export const APPEARANCE_PARTS = [
  'sidebar', 'sidebar-title', 'new-chat', 'chat-search', 'folder', 'chat-item', 'chat-title', 'chat-time',
  'chat-header', 'header-title', 'model-select', 'context-usage', 'cache-track', 'cache-fill',
  'tools-panel', 'tool-button', 'wallpaper',
  'avatar', 'message-name', 'message-time', 'message-user', 'message-assistant', 'message-link', 'code-block',
  'reasoning', 'work-log', 'work-log-error', 'message-streaming', 'tool-call',
  'composer', 'composer-input', 'send-button',
  'settings', 'settings-header', 'settings-title', 'settings-nav', 'settings-group', 'settings-item', 'settings-content',
];

const color = /^(?:#[a-f\d]{3,4}|#[a-f\d]{6}(?:[a-f\d]{2})?|transparent|currentcolor|white|black|(?:rgb|hsl)a?\([\d.,% /+-]{5,64}\))$/i;
const length = /^(-?(?:\d+(?:\.\d+)?|\.\d+))px$/;
function partSelector(part: string) {
  // The streaming state keeps the answer's base styles, including link and ornament rules.
  return part === 'message-assistant'
    ? ':is([data-appearance-part="message-assistant"],[data-appearance-part="message-streaming"])'
    : '[data-appearance-part="' + part + '"]';
}

function pixels(s: string, min: number, max: number) {
  const n = s === '0' ? 0 : Number(length.exec(s)?.[1]);
  return n >= min && n <= max;
}

// Split only at the top level, preserving spaces and commas in rgb() and gradients.
function split(value: string, separator: string) {
  const parts: string[] = [];
  let start = 0, depth = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++;
    if (value[i] === ')') depth--;
    if (value[i] === separator && !depth) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

export function gradientColors(value: string) {
  const match = /^(linear|radial)-gradient\((.*)\)$/.exec(value);
  if (!match) return [];
  const stops = split(match[2], ',');
  if (match[1] === 'linear' ? /^(-?[\d.]+deg|to (top|bottom|left|right))$/.test(stops[0])
    : /^(circle|ellipse)( at \d{1,3}% \d{1,3}%)?$/.test(stops[0])) stops.shift();
  return stops.map(stop => stop.replace(/ [\d.]+%$/, ''));
}

function gradient(value: string) {
  const stops = gradientColors(value);
  return stops.length >= 2 && stops.length <= 12 && stops.every(stop => color.test(stop));
}

function shadow(value: string, text: boolean) {
  const layers = split(value, ',');
  return layers.length <= (text ? 4 : 10) && layers.every(layer => {
    const parts = split(layer, ' ');
    if (!text && parts[0] === 'inset') parts.shift();
    if (color.test(parts[0])) parts.shift();
    else if (color.test(parts[parts.length - 1])) parts.pop();
    return parts.length >= 2 && parts.length <= (text ? 3 : 4)
      && parts.every((s, i) => i < 2 ? pixels(s, -24, 24)
        : i === 2 ? pixels(s, 0, 48) : pixels(s, -8, 8));
  });
}

// A draft can be previewed alongside a saved theme using the same display name.
export function appearanceFontFamily(name: string, fonts?: Record<string, string>) {
  const file = fonts && Object.prototype.hasOwnProperty.call(fonts, name) ? fonts[name] : '';
  const hash = /\/([a-f0-9]{64})\.(?:ttf|woff2?)$/.exec(file)?.[1];
  return hash ? 'ChatterFont-' + hash : name;
}


const decorativeParts = new Set(['message-assistant','message-user','composer','chat-header','sidebar','new-chat','tool-call','avatar',
  'reasoning', 'work-log', 'model-select', 'context-usage', 'tools-panel', 'settings-header', 'settings-nav', 'settings-item']);
function transform(value: string) {
  const functions = split(value, ' ');
  return functions.length <= 4 && functions.every(fn => {
    const [, type, amount] = /^(translate[XY]|rotate|scale)\((-?\d*\.?\d+(?:px|deg)?)\)$/.exec(fn) ?? [];
    if (!type) return false;
    if (type === 'scale') return Number(amount) >= .5 && Number(amount) <= 1.5;
    if (type === 'rotate') return /^-?\d{1,3}(?:\.\d+)?deg$/.test(amount);
    return pixels(amount, -32, 32);
  });
}
function decorativeProperty(key: string, value: string) {
  if (key === 'content') return value === '""' || value === "''";
  if (key === 'position') return value === 'absolute';
  if (/^(top|left|bottom|right)$/.test(key)) return pixels(value, -48, 96);
  if (key === 'width' || key === 'height') return pixels(value, 0, 256);
  if (key === 'opacity') return /^(0?(\.\d+)|0|1(\.0+)?)$/.test(value);
  if (key === 'transform') return transform(value);
  if (key === 'pointer-events') return value === 'none';
  return false;
}
type Frame = { offset: number; [prop: string]: string | number };
function parseFrames(body: string, fail: () => never) {
  const frames: Frame[] = [];
  let css = '', paintOnly = true;
  const pattern = /\s*(from|to|(?:100|\d{1,2})%)\s*\{([^{}]*)\}\s*/gy;
  let cursor = 0;
  while (cursor < body.length) {
    const match = pattern.exec(body);
    if (!match || frames.length >= 24) return fail();
    cursor = pattern.lastIndex;
    const [, stop, block] = match;
    const offset = stop === 'from' ? 0 : stop === 'to' ? 1 : parseInt(stop) / 100;
    if (frames.length && offset <= frames[frames.length - 1].offset) return fail();
    const frame: Frame = { offset };
    css += stop + '{';
    for (const raw of block.split(';')) {
      if (!raw.trim()) continue;
      const [key, value, extra] = raw.trim().split(/\s*:\s*/);
      if (!value || value.length > 512 || extra !== undefined) return fail();
      if (key === 'opacity' || key === 'transform') {
        paintOnly = false;
        if (!decorativeProperty(key, value)) return fail();
      } else if (!/^(color|background-color|box-shadow|text-shadow|border-color)$/.test(key)
        || !allowed(key, value, '', [])) return fail();
      frame[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
      css += key + ':' + value + ';';
    }
    css += '}';
    frames.push(frame);
  }
  if (frames.length < 2) return fail();
  return { frames, css, paintOnly };
}

function allowed(key: string, value: string, part: string, fonts: string[]) {
  if (part === 'wallpaper') return key === 'background-image' && gradient(value);
  if (key === 'background-size') return /^(cover|contain|100% 100%|auto)$/.test(value);
  if (key === 'background-position') return /^(top|center|bottom|left|right)( (top|center|bottom|left|right))?$/.test(value);
  if (key === 'background-repeat') return /^(no-repeat|repeat|repeat-x|repeat-y)$/.test(value);
  if (key === 'backdrop-filter') return value === 'none' || /^blur\((?:[0-9]|[12]\d|3[0-2])px\)$/.test(value);
  if (key === 'background' || key === 'background-image')
    return value === 'none' || (key === 'background' && color.test(value)) || gradient(value);
  if (/^(color|background-color|caret-color|border(-(top|right|bottom|left))?-color)$/.test(key))
    return color.test(value);
  if (/^border(-(top|right|bottom|left))?$/.test(key)) {
    const [width, style, paint, extra] = split(value, ' ');
    return value === 'none' || value === '0' || (pixels(width, 0, 4)
      && /^(solid|dashed|dotted|double)$/.test(style) && color.test(paint) && extra === undefined);
  }
  if (key === 'border-radius' || key === 'padding') {
    const sizes = value.split(' ');
    if (key === 'padding') return ['message-user', 'message-assistant', 'message-streaming', 'composer', 'reasoning', 'work-log'].includes(part)
      && sizes.length <= 4 && sizes.every(s => pixels(s, 0, 28));
    return sizes.length <= 4 && sizes.every(s => pixels(s, 0, 9999) || /^\d{1,2}%$/.test(s));
  }
  if (key === 'box-shadow' || key === 'text-shadow') return value === 'none' || shadow(value, key === 'text-shadow');
  if (key === 'font-weight') return /^(normal|bold|[1-9]00)$/.test(value);
  if (key === 'font-family') return fonts.some(font =>
    value === font || value === '"' + font + '"' || value === "'" + font + "'");
  if (key === 'font-size') return pixels(value, 12, 22);
  if (key === 'text-transform') return /^(uppercase|lowercase|capitalize|none)$/.test(value)
    && ['sidebar-title', 'new-chat', 'folder', 'chat-title', 'header-title', 'message-name'].includes(part);
  if (key === 'image-rendering') return part === 'avatar' && /^(pixelated|auto)$/.test(value);
  if (key === 'font-style') return /^(normal|italic)$/.test(value);
  if (key === 'letter-spacing') return pixels(value, -0.5, 2);
  if (key === 'transition') return split(value, ',').every(item =>
    /^(background-color|color|border-color|box-shadow|text-shadow|border-radius) \d{1,3}ms( ease(-in|-out|-in-out)?| linear)?$/.test(item));
  return false;
}

export function compileAppearanceStyles(source: string, mode: 'light' | 'dark', scope = '[data-chat-view]', fonts?: Record<string, string>,
  resolveArt?: (path: string) => string | undefined) {
  const families = [...APPEARANCE_FONTS, ...Object.keys(fonts ?? {})];
  if (typeof source !== 'string' || source.length > APPEARANCE_CSS_BYTES
    || new TextEncoder().encode(source).length > APPEARANCE_CSS_BYTES) throw Error('appearance_css_limit');
  let css = source.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));
  const fail = (index: number, message: string): never => {
    const at = css.slice(0, index).split('\n');
    const diagnostic = { file: 'styles.css', line: at.length, column: at[at.length - 1].length + 1, message };
    throw Object.assign(Error('appearance_css_invalid'), { diagnostics: [diagnostic] });
  };
  const issues = new AppearanceDiagnostics();
  const report = (index: number, message: string) => issues.check(() => fail(index, message));
  const assets = new Set<string>();
  const keyframes = new Map<string, ReturnType<typeof parseFrames>>();
  // Parse definitions before references. Preserve source offsets for diagnostics.
  const framePrefix = 'chatter-' + scope.replace(/[^a-zA-Z0-9_-]/g, '') + '-';
  let definitions = '';
  css = css.replace(/@keyframes\s+([a-zA-Z][\w-]{0,47})\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g,
    (all, name, body, index) => {
      issues.check(() => {
        if (keyframes.has(name) || keyframes.size >= 16) fail(index, 'Duplicate or excessive @keyframes.');
        const definition = parseFrames(body, () => fail(index, 'Invalid @keyframes ' + name));
        keyframes.set(name, definition);
        definitions += '@keyframes ' + framePrefix + name + '{' + definition.css + '}\n';
      });
      return all.replace(/[^\n]/g, ' ');
    });
  let start = 0, rules = 0, output = '', overlay = '';
  const bubbleFills = new Map<string, string>();
  rule: while (start < css.length) {
    while (start < css.length && /\s/.test(css[start])) start++;
    if (start === css.length) break;
    const open = css.indexOf('{', start), close = css.indexOf('}', start);
    if (open < 0 || close < open || ++rules > 128) {
      report(start, 'Expected a flat CSS rule (maximum 128).');
      break;
    }
    const ruleStart = start;
    const selectors = css.slice(start, open).split(',');
    start = close + 1;
    if (selectors.length > 12) {
      report(ruleStart, 'Maximum 12 selectors per rule.');
      continue;
    }
    let decoration: boolean | undefined;
    const parts: string[] = [];
    const targets: string[] = [];
    const bubbles: string[] = [], textBlocks: string[] = [];
    for (const selector of selectors) {
      const name = selector.trim();
      const [, variant, parent, part, active, state, child, indicator] =
        /^(?:\.(light|dark)\s+)?(?:\.(message-assistant|message-user|message-streaming|reasoning|work-log)\s+)?\.([a-z-]+)(\.active)?(:(?:hover|focus-within|focus-visible|disabled))?(?:\s+\.(chat-title|chat-time|chat-action|chat-unread|chat-snippet)|(::before|::after))?$/.exec(name) ?? [];
      if (!part || !APPEARANCE_PARTS.includes(part) || (parent && part !== 'message-link')
        || (active && !['chat-item', 'settings-item', 'tool-button'].includes(part)) || (child && (!active || part !== 'chat-item')) ||
        (indicator && !(part === 'chat-item' && active && indicator === '::before') && !decorativeParts.has(part))) {
        report(ruleStart, 'Unsupported selector ' + name.slice(0, 80) + '. See docs/appearance.md.');
        continue rule;
      }
      const ornament = !!indicator && part !== 'chat-item';
      if (decoration !== undefined && decoration !== ornament) {
        report(ruleStart, 'Separate decorative selectors.');
        continue rule;
      }
      decoration = ornament;
      if (part === 'wallpaper' && (state || selectors.length > 1)) {
        report(ruleStart, 'Use .wallpaper alone without a state.');
        continue rule;
      }
      parts.push(child || part);
      if (variant && variant !== mode) continue;
      const target = part === 'avatar' ? '[data-message-avatar]' : part === 'code-block'
        ? '[data-message-id] [data-code-language]' : partSelector(part);
      const suffix = child ? ' [data-appearance-part="' + child + '"]' : indicator || '';
      const container = parent ? scope + ' ' + partSelector(parent) : scope;
      const selectorTarget = container + ' ' + target + (active ? '[data-appearance-active]' : '') + (state || '') + suffix;
      if (ornament) {
        const anchor = selectorTarget.slice(0, -indicator.length);
        output += ':where(' + anchor + '){position:relative}\n' + selectorTarget
          + '{content:"";position:absolute;pointer-events:none!important;background-repeat:no-repeat;background-size:contain}\n';
        targets.push(selectorTarget);
        continue;
      }
      targets.push(selectorTarget);
      if (part === 'message-assistant' || part === 'message-streaming' || part === 'message-user' || part === 'tool-call') bubbles.push(selectorTarget);
      // Keep log colors out of the cards below its summary.
      if (part === 'work-log') textBlocks.push(selectorTarget + ' > details > summary', selectorTarget + ' [data-log-message]');
      if (part === 'reasoning' || part === 'message-streaming' || part === 'tool-call') textBlocks.push(selectorTarget);
    }
    let declarations = '', transitions = '', blur = '', offset = open + 1;
    for (const raw of css.slice(offset, close).split(';')) {
      const index = offset + raw.search(/\S/);
      offset += raw.length + 1;
      if (!raw.trim()) continue;
      const colon = raw.indexOf(':');
      const key = raw.slice(0, colon).trim(), value = raw.slice(colon + 1).trim().replace(/\s+/g, ' ');
      const url = key === 'background-image' && !parts.includes('wallpaper')
        ? /^url\((["']?)(assets\/[a-zA-Z0-9_.\/-]+)\1\)$/.exec(value)?.[2] : undefined;
      if (url && isDecorationPath(url)) {
        assets.add(url);
        const resolved = resolveArt?.(url);
        if (resolved) {
          declarations += 'background-image:url(' + JSON.stringify(resolved) + ')!important;';
          // Record image-only bubbles without replacing a known color used for contrast.
          for (const target of bubbles) if (!bubbleFills.has(target)) bubbleFills.set(target, value);
        }
        continue;
      }
      if (key === 'animation' && !parts.includes('wallpaper')) {
        const match = /^([a-zA-Z][\w-]{0,47}) (\d{1,5}(?:\.\d+)?)(ms|s)( (?:linear|ease|ease-in|ease-out|ease-in-out))?( (?:infinite|[1-9]))?( alternate)?$/.exec(value);
        const definition = match && keyframes.get(match[1]);
        if (match && definition && (decoration || definition.paintOnly)) {
          const duration = Number(match[2]) * (match[3] === 's' ? 1000 : 1);
          if (duration >= 150 && duration <= 60000) {
            transitions += 'animation:' + framePrefix + value + '!important;animation-play-state:var(--appearance-animation-state,running)!important;';
            continue;
          }
        }
      }
      if (colon < 1 || !value || value.length > 512 || !(decoration && decorativeProperty(key, value)) &&
          parts.some(part => !allowed(key, value, part, families))) {
        const hint = key === 'box-shadow' || key === 'text-shadow'
          ? ' Use offsets within ±24px and blur 0–48px' + (key === 'box-shadow' ? ', spread ±8px.' : '.') : '';
        report(index, 'Unsupported property or value: ' + raw.trim().slice(0, 100) + '.' + hint + ' See docs/appearance.md.');
        continue;
      }
      // Only replace the tint. The photo URL always comes from the validated theme manifest.
      if (parts[0] === 'wallpaper') {
        if (targets.length) overlay = value;
        continue;
      }
      if (key === 'background' || key === 'background-color' || (key === 'background-image' && value !== 'none')) {
        for (const target of bubbles) bubbleFills.set(target, value);
      }
      // Markdown and counters inside these blocks normally read the chat palette directly.
      if (key === 'color' && textBlocks.length) {
        const ink = ['body', 'primary', 'muted', 'hint', 'secondary'].map(token => '--text-' + token + ':' + value + '!important;');
        output += textBlocks.join(',') + '{' + ink.join('') + '}\n';
      }
      // The app controls specificity, including over inline values in the editor sample.
      const resolved = key === 'font-family' && fonts
        ? JSON.stringify(appearanceFontFamily(value.replace(/^['"]|['"]$/g, ''), fonts)) : value;
      const declaration = key + ':' + resolved + '!important;';
      if (key === 'backdrop-filter') blur += declaration;
      else if (key === 'transition') transitions += declaration;
      else declarations += declaration;
    }
    if (targets.length && declarations) output += targets.join(',') + '{' + declarations + '}\n';
    if (targets.length && blur) output += '@media not (prefers-reduced-transparency:reduce){'
      + targets.join(',') + '{' + blur + '}}\n';
    if (targets.length && transitions) output += '@media (prefers-reduced-motion:no-preference){'
      + targets.join(',') + '{' + transitions + '}}\n';
  }
  issues.finish();
  return { css: definitions + output, overlay, bubbleFills, assets, keyframes };
}
