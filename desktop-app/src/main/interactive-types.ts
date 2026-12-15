export type InteractiveLanguage = 'interactive' | 'jsx' | 'tsx' | 'html';
import type { AppearanceProject } from './appearance-project';
export type InteractiveBounds = { x: number; y: number; width: number; height: number };
export type InteractiveStatus = {
  id: string;
  phase: 'loading' | 'ready' | 'stopped' | 'failed';
  contentHeight?: number;
  escape?: boolean;
  reset?: boolean;
  confirmations?: boolean;
  visible?: boolean;
  hovered?: boolean;
  reason?: 'render'|'unresponsive'|'renderer-gone'|'watchdog'|'startup-timeout'|'load';
  detail?:string;
  stack?:string;
};
export type InteractiveFailure={
  reason:NonNullable<InteractiveStatus['reason']>;
  detail?:string;stack?:string;
  phase:'startup'|'runtime';recovering:boolean;at:number;
};
export type InteractiveInput = {
  language: InteractiveLanguage;
  source: string;
  dark: boolean;
  errorLabel: string;
  bridge?: 'appearance-chat-list-v1';
  themeId?: string;
  /** Trusted owner binding for applied themes only. */
  localAssetAccount?: string;
  /** Local read-only gallery: no tools, settings, actions or persistent writes. */
  sample?: boolean;
  galleryOnly?: boolean;
  thumbnailKey?: string;
  project?: AppearanceProject;
};
export type InteractivePlacement = {
  id: string;
  visible: boolean;
  bounds: InteractiveBounds;
  clip: InteractiveBounds;
  dark?: boolean;
  expanded?: boolean;
};
