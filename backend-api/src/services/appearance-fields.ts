export const MAX_DIAGNOSTICS = 20;
type Diagnostic = { file: string; message: string; path?: string };

// Only catch structured validation failures. I/O errors and programming errors still abort.
export class AppearanceDiagnostics {
  private failure?: Error & { diagnostics: Diagnostic[] };

  get failed() { return !!this.failure; }

  check<T>(run: () => T): T | undefined {
    try {
      return run();
    } catch (error: any) {
      if (error === this.failure || !Array.isArray(error?.diagnostics) || !error.diagnostics.length) throw error;
      this.add(error.message, error.diagnostics);
    }
  }

  add(code: string, diagnostics: readonly Diagnostic[]) {
    if (!diagnostics.length) return;
    this.failure ??= Object.assign(new Error(code), { diagnostics: [] as Diagnostic[] });
    const items = this.failure.diagnostics;
    for (const item of diagnostics) {
      // Disk checks and the shared manifest may reject the same field.
      if (item.path && items.some(previous => previous.path === item.path)) continue;
      items.push(item);
      if (items.length >= MAX_DIAGNOSTICS) throw this.failure;
    }
  }

  finish() {
    if (this.failure) throw this.failure;
  }
}

// Keep the public error code stable. Never echo a whole draft, embedded files or URL credentials.
export function invalid(path: string, value: unknown, expected: string, code = 'appearance_invalid'): never {
  const received = value === undefined ? '<missing>'
    : Array.isArray(value) ? 'array[' + value.length + ']'
    : value !== null && typeof value === 'object' ? '<object>'
    : typeof value === 'string' && (value.length > 96 || value.includes('://') || /[\r\n]/.test(value)) ? '<string>'
    : value;
  const message = `${path || 'theme.json'}: expected ${expected}, received ${JSON.stringify(received)}.`;
  throw Object.assign(new Error(code), { diagnostics: [{ file: 'theme.json', path, expected, received, message }] });
}

export function record(value: unknown, path: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, value, 'an object');
  return value as Record<string, any>;
}

export function fieldPath(parent: string, key: string): string {
  if (/^[a-zA-Z_]\w{0,95}$/.test(key)) return parent ? parent + '.' + key : key;
  return parent + '[' + JSON.stringify(key.includes('://') ? '<url>' : key.slice(0, 96)) + ']';
}

export function keys(value: unknown, path: string, allowed: readonly string[], issues?: AppearanceDiagnostics) {
  const obj = record(value, path);
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    const reject = () => invalid(fieldPath(path, key), key, 'one of the fields ' + allowed.join(', '));
    if (issues) issues.check(reject);
    else reject();
  }
  return obj;
}

type Rule = (value: any, path: string) => unknown;
type Rules = Record<string, Rule>;
type Parsed<T extends Rules> = { [K in keyof T]: ReturnType<T[K]> };

// A field name defines both the allowed key and its diagnostic path.
export function fields<R extends Rules, O extends Rules = {}>(
  value: unknown, path: string, required: R, optional?: O,
): Parsed<R> & Partial<Parsed<O>> {
  const issues = new AppearanceDiagnostics();
  const obj = keys(value, path, [...Object.keys(required), ...Object.keys(optional ?? {})], issues);
  const result: Record<string, unknown> = {};
  for (const [key, parse] of Object.entries(required)) result[key] = issues.check(() => parse(obj[key], fieldPath(path, key)));
  if (optional) for (const [key, parse] of Object.entries(optional)) {
    if (obj[key] !== undefined) result[key] = issues.check(() => parse(obj[key], fieldPath(path, key)));
  }
  issues.finish();
  return result as Parsed<R> & Partial<Parsed<O>>;
}

export const choice = <T extends string>(...items: T[]) => (value: unknown, path: string): T =>
  items.includes(value as T) ? value as T : invalid(path, value, 'one of ' + items.join(', '));

export const scalar = (min: number, max: number, integer = false) => (value: unknown, path: string): number =>
  typeof value === 'number' && value >= min && value <= max && (!integer || Number.isSafeInteger(value))
    ? value : invalid(path, value, `${integer ? 'an integer' : 'a number'} from ${min} to ${max}`);

export const color = (value: unknown, path: string): string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : invalid(path, value, 'a color in #RRGGBB format');
