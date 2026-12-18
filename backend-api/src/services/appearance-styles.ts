// Native styles are a small CSS dialect, shared by the library, disk loader and renderer.
// Only generated selectors and fully matched paint values may reach the stylesheet.
export const APPEARANCE_CSS_BYTES = 32 * 1024;
export const APPEARANCE_FONTS = [
  'Inter', 'Segoe UI', 'Arial', 'Georgia', 'Verdana', 'Trebuchet MS',
  'Consolas', 'Cascadia Code', 'JetBrains Mono', 'Pixelify Sans',
];
export const APPEARANCE_PARTS = [
  'sidebar', 'sidebar-title', 'new-chat', 'chat-search', 'folder', 'chat-item', 'chat-title', 'chat-time',
  'chat-header', 'header-title', 'tools-panel', 'tool-button', 'wallpaper',
  'avatar', 'message-name', 'message-time', 'message-user', 'message-assistant', 'message-link', 'code-block',
  'reasoning', 'work-log', 'work-log-error', 'message-streaming', 'tool-call',
  'composer', 'composer-input', 'send-button',
];

const color = /^(?:#[a-f\d]{3,4}|#[a-f\d]{6}(?:[a-f\d]{2})?|transparent|currentcolor|white|black|(?:rgb|hsl)a?\([\d.,% /+-]{5,64}\))$/i;
const length = /^(-?(?:\d+(?:\.\d+)?|\.\d+))px$/;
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

function allowed(key: string, value: string, part: string, fonts: string[]) {
  if (part === 'wallpaper') return key === 'background-image' && gradient(value);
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
    if (key === 'padding') return ['message-user', 'message-assistant', 'composer'].includes(part)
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

export function compileAppearanceStyles(source: string, mode: 'light' | 'dark', scope = '[data-chat-view]', fonts?: Record<string, string>) {
  const families = [...APPEARANCE_FONTS, ...Object.keys(fonts ?? {})];
  if (typeof source !== 'string' || source.length > APPEARANCE_CSS_BYTES
    || new TextEncoder().encode(source).length > APPEARANCE_CSS_BYTES) throw Error('appearance_css_limit');
  const css = source.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));
  const fail = (index: number, message: string): never => {
    const at = css.slice(0, index).split('\n');
    const diagnostic = { file: 'styles.css', line: at.length, column: at[at.length - 1].length + 1, message };
    throw Object.assign(Error('appearance_css_invalid'), { diagnostics: [diagnostic] });
  };
  let start = 0, rules = 0, output = '', overlay = '';
  const bubbleFills = new Map<string, string>();
  while (start < css.length) {
    while (start < css.length && /\s/.test(css[start])) start++;
    if (start === css.length) break;
    const open = css.indexOf('{', start), close = css.indexOf('}', start);
    if (open < 0 || close < open || ++rules > 128) fail(start, 'Expected a flat CSS rule (maximum 128).');
    const selectors = css.slice(start, open).split(',');
    if (selectors.length > 12) fail(start, 'Maximum 12 selectors per rule.');
    const parts: string[] = [];
    const targets: string[] = [];
    const bubbles: string[] = [], textBlocks: string[] = [];
    for (const selector of selectors) {
      const name = selector.trim();
      const [, variant, parent, part, active, state, child, indicator] =
        /^(?:\.(light|dark)\s+)?(?:\.(message-assistant|message-user|message-streaming|reasoning|work-log)\s+)?\.([a-z-]+)(\.active)?(:(?:hover|focus-within|focus-visible|disabled))?(?:\s+\.(chat-title|chat-time|chat-action|chat-unread|chat-snippet)|(::before))?$/.exec(name) ?? [];
      if (!part || !APPEARANCE_PARTS.includes(part) || (parent && part !== 'message-link')
        || (active && part !== 'chat-item') || ((child || indicator) && !active))
        return fail(start, 'Unsupported selector ' + name.slice(0, 80) + '. See docs/appearance.md.');
      if (part === 'wallpaper' && (state || selectors.length > 1))
        fail(start, 'Use .wallpaper alone without a state.');
      parts.push(child || part);
      if (variant && variant !== mode) continue;
      const target = part === 'avatar' ? '[data-message-avatar]' : part === 'code-block'
        ? '[data-message-id] [data-code-language]' : '[data-appearance-part="' + part + '"]';
      const suffix = child ? ' [data-appearance-part="' + child + '"]' : indicator || '';
      const container = parent ? scope + ' [data-appearance-part="' + parent + '"]' : scope;
      const selectorTarget = container + ' ' + target + (active ? '[data-appearance-active]' : '') + (state || '') + suffix;
      targets.push(selectorTarget);
      if (part === 'message-assistant' || part === 'message-user' || part === 'tool-call') bubbles.push(selectorTarget);
      // Keep log colors out of the cards and streaming reply below its summary.
      if (part === 'work-log') textBlocks.push(selectorTarget + ' > details > summary', selectorTarget + ' [data-log-message]');
      if (part === 'reasoning' || part === 'message-streaming' || part === 'tool-call') textBlocks.push(selectorTarget);
    }
    let declarations = '', transitions = '', offset = open + 1;
    for (const raw of css.slice(offset, close).split(';')) {
      const index = offset + raw.search(/\S/);
      offset += raw.length + 1;
      if (!raw.trim()) continue;
      const colon = raw.indexOf(':');
      const key = raw.slice(0, colon).trim(), value = raw.slice(colon + 1).trim().replace(/\s+/g, ' ');
      if (colon < 1 || !value || value.length > 512 || parts.some(part => !allowed(key, value, part, families)))
        fail(index, 'Unsupported property or value: ' + raw.trim().slice(0, 100) + '. See docs/appearance.md.');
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
      if (key === 'transition') transitions += declaration;
      else declarations += declaration;
    }
    if (targets.length && declarations) output += targets.join(',') + '{' + declarations + '}\n';
    if (targets.length && transitions) output += '@media (prefers-reduced-motion:no-preference){'
      + targets.join(',') + '{' + transitions + '}}\n';
    start = close + 1;
  }
  return { css: output, overlay, bubbleFills };
}
