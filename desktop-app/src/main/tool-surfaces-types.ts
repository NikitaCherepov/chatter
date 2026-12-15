/** One shared catalog for native panels and theme surfaces. Each tool currently has one live instance. */
export const TOOL_CATALOG = [
  {
    id: 'notebook',
    title: 'tools.panel.notebook',
    description: 'tools.panel.notes',
    icon: 'file',
    context: 'account',
    embedded: true,
  },
  {
    id: 'tasks',
    title: 'tools.panel.tasks',
    description: 'tools.panel.scheduled',
    icon: 'check-square',
    context: 'account',
    embedded: true,
  },
  {
    id: 'map',
    title: 'tools.panel.map',
    description: 'tools.panel.placesRoutes',
    icon: 'map',
    context: 'account',
    embedded: true,
  },
  {
    id: 'gallery',
    title: 'tools.panel.gallery',
    description: 'tools.panel.chatPhotos',
    icon: 'image',
    context: 'chat',
    embedded: true,
  },
  {
    id: 'documents',
    title: 'tools.panel.documents',
    description: 'tools.panel.chatFiles',
    icon: 'file',
    context: 'chat',
    embedded: true,
  },
  {
    id: 'browser',
    title: 'tools.panel.browser',
    description: 'tools.panel.webPages',
    icon: 'globe',
    context: 'account',
    embedded: true,
  },
  {
    id: 'youtube-music',
    title: 'tools.panel.youtubeMusic',
    description: 'tools.panel.youtubeMusicDescription',
    icon: 'disc',
    context: 'account',
    embedded: true,
  },
  {
    id: 'transcription',
    title: 'tools.panel.transcription',
    description: 'tools.panel.transcriptionDescription',
    icon: 'voice',
    context: 'account',
    embedded: true,
  },
  {
    id: 'json-extractor',
    title: 'tools.panel.jsonExtractor',
    description: 'tools.panel.jsonExtractorDescription',
    icon: 'code',
    context: 'account',
    embedded: true,
  },
  {
    id: 'newspapers',
    title: 'tools.panel.newspapers',
    description: 'tools.panel.newspapersDescription',
    icon: 'newspaper',
    context: 'account',
    embedded: true,
  },
] as const;
export type ToolKind = (typeof TOOL_CATALOG)[number]['id'];
export type ToolInstance = {
  id: ToolKind;
  toolId: ToolKind;
  chatId: number | null;
  presentation: 'theme' | 'native' | 'external';
  minimized: boolean;
  order: number;
};
export type ThemeToolsState = {
  scopeId: string;
  catalog: {
    id: ToolKind;
    title: string;
    description: string;
    icon: string;
    context: 'account' | 'chat';
    multiple: false;
    embedded: boolean;
    available: boolean;
  }[];
  instances: ToolInstance[];
};
export type ThemeToolAction =
  | {
      type: 'toolAction';
      action: 'open';
      toolId: ToolKind;
      presentation?: 'theme' | 'native' | 'external';
    }
  | { type: 'toolAction'; action: 'close' | 'minimize' | 'restore' | 'focus'; id: ToolKind };
export type ToolRect = { x: number; y: number; width: number; height: number };
export type ThemeToolPlacement = {
  scopeId: string;
  id: ToolKind;
  bounds: ToolRect;
  clip: ToolRect;
  visible: boolean;
};
export const toolKind = (value: unknown): value is ToolKind =>
  typeof value === 'string' && TOOL_CATALOG.some((tool) => tool.id === value);
export function parseToolAction(value: Record<string, unknown>): ThemeToolAction | null {
  if (
    value.action === 'open' &&
    toolKind(value.toolId) &&
    (value.presentation === undefined ||
      ['theme', 'native', 'external'].includes(String(value.presentation)))
  )
    return {
      type: 'toolAction',
      action: 'open',
      toolId: value.toolId,
      presentation: value.presentation as 'theme' | 'native' | 'external' | undefined,
    };
  if (
    ['close', 'minimize', 'restore', 'focus'].includes(String(value.action)) &&
    toolKind(value.id)
  )
    return {
      type: 'toolAction',
      action: value.action as 'close' | 'minimize' | 'restore' | 'focus',
      id: value.id,
    };
  return null;
}
export function canUseToolAction(
  state: ThemeToolsState | undefined,
  action: ThemeToolAction,
): boolean {
  if (!state) return false;
  if (action.action === 'open') {
    const tool = state.catalog.find((tool) => tool.id === action.toolId);
    return !!tool?.available && (action.presentation !== 'theme' || tool.embedded);
  }
  return state.instances.some(
    (instance) =>
      instance.id === action.id &&
      (action.action !== 'minimize' || instance.presentation === 'theme'),
  );
}
export function parseToolPlacement(value: unknown): ThemeToolPlacement | null {
  return parseSurfacePlacement(value, toolKind);
}

export type SurfacePlacement<T extends string = string> = Omit<ThemeToolPlacement, 'id'> & { id: T };
export function parseSurfacePlacement<T extends string>(
  value: unknown, accepts: (id: unknown) => id is T,
): SurfacePlacement<T> | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as ThemeToolPlacement;
  const rect = (r: ToolRect) =>
    r &&
    [r.x, r.y, r.width, r.height].every(
      (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100000,
    ) &&
    r.width >= 0 &&
    r.height >= 0 &&
    r.width <= 5000 &&
    r.height <= 8192;
  return typeof p.scopeId === 'string' &&
    p.scopeId.length <= 2048 &&
    accepts(p.id) &&
    typeof p.visible === 'boolean' &&
    rect(p.bounds) &&
    rect(p.clip)
    ? { scopeId: p.scopeId, id: p.id, visible: p.visible, bounds: p.bounds, clip: p.clip }
    : null;
}
