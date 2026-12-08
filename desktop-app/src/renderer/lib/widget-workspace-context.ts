import { createContext } from 'react';
import type { WidgetWorkspace } from './widget-workspace';
export const WidgetWorkspaceContext = createContext<WidgetWorkspace | undefined>(undefined);
