export const WIDGET_DOCKS = ["top", "composer-left", "composer-right"] as const;
const inline = ["floating", "panel", ...WIDGET_DOCKS] as const;
const windows = [...inline, "desktop", "taskbar", "tray"] as const;
export type WidgetPlacementOption = typeof windows[number];

export function widgetPlacementOptions(platform: string): readonly WidgetPlacementOption[] {
  return platform === "win32" ? windows : inline;
}
