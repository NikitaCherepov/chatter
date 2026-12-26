import type { ThemeToolsState, ToolKind } from './tool-surfaces-types';

export type WidgetIdentity = { projectId: string; instanceId: string; name: string };
export type WidgetBinding = { scope: string; desktop?: boolean } & (WidgetIdentity | { instanceId: string });

export type DesktopWidgetRect = { id: string; held?: boolean; rect: Electron.Rectangle };

export type WidgetNativeContext = {
  scopeId: string;
  viewId: string;
  chatId: number | null;
  visible: boolean;
  tools?: ThemeToolsState;
};
export type WidgetNativeEvent =
  | { token: string; channel: 'appearance-shell:channel' | 'appearance-shell:custom-tool-call' | 'appearance-shell:custom-tool-cancel' | 'appearance-shell:tool-status'; value: unknown }
  | { token: string; channel: 'tool-focus'; value: ToolKind };
export type WidgetSceneData = { peer: string; regions?: string; properties?: string };
export type WidgetNativeCommand =
  | { channel: 'widget-scene'; value: { field: 'regions' | 'properties'; json?: string } }
  | { channel: 'context'; value: WidgetNativeContext | null }
  | { channel: 'appearance-shell:channel' | 'appearance-shell:custom-tools' | 'appearance-shell:custom-tool-result' | 'appearance-shell:tool-place'; value: unknown };

