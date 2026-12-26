export type WindowCommand =
  | { action: 'move'; x: number; y: number }
  | { action: 'resize'; width: number; height: number }
  | { action: 'minimize' | 'maximize' | 'restore' };

// Only forward the fields for this operation. Validate at both message boundaries.
export function parseWindowCommand(value: unknown): WindowCommand | undefined {
  if (!value || typeof value !== 'object') return;
  const { action, x, y, width, height } = value as Record<string, unknown>;
  switch (action) {
    case 'move':
      if (typeof x === 'number' && typeof y === 'number' && Math.abs(x) <= 1e6 && Math.abs(y) <= 1e6)
        return { action, x, y };
      break;
    case 'resize':
      if (typeof width === 'number' && typeof height === 'number' && width >= 32 && height >= 24 &&
          width <= 16384 && height <= 16384) return { action, width, height };
      break;
    case 'minimize':
    case 'maximize':
    case 'restore':
      return { action };
  }
}
