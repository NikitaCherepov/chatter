import type { BrowserControlPayload } from './browser-types';
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import type { LocalMcpInstallPhase } from './local-mcp-spec';
import type { TextMenuAction, TextMenuItem } from './text-context-menu';
import type { InteractiveInput, InteractivePlacement, InteractiveStatus } from './interactive-types';
import type { AppearanceShellEvent, AppearanceShellState, AppearanceImageRequest, AppearanceBridgeRequest } from './appearance-shell-types';
import type { LocalSpeechProcessId, DownloadableSpeechId } from './local-speech-catalog';

ipcRenderer.on('renderer:probe', (_event, sequence: number) => ipcRenderer.send('renderer:alive', sequence));

// Ports stay in the isolated preload. Don't broadcast them via window.postMessage.
const widgetViewHosts = new Map<string, (id: string, port?: Electron.IpcRendererEvent['ports'][number]) => void>();
ipcRenderer.on('widgets:view-host', ({ ports }, { key, id }) => {
  const host = widgetViewHosts.get(key);
  if (host) host(id, ports[0]);
  else ports[0]?.close();
});

let dragId = 0;
let windowVisible = true;
ipcRenderer.on('window:visibility', (_, visible: boolean) => { windowVisible = visible; });
contextBridge.exposeInMainWorld('electronAPI', {
  wallpaperFrame: (name: string) => ipcRenderer.invoke('effects:wallpaper-frame', name),
  effectVisibility: (value: import('./desktop-visibility').DesktopVisibility) => ipcRenderer.send('effects:visibility', value),
  effectApplications: (browse: boolean) => ipcRenderer.invoke('effects:applications', browse),
  effectScreenSession: (token: string, mode: string, controllers?: string[]) =>
    ipcRenderer.invoke('effects:screen-session', token, mode, controllers),
  externalControls: (token: string, controller: string, id: number) =>
    ipcRenderer.invoke('effects:external-controls', token, controller, id),
  controlEffectWindow: (token: string, id: number, command: import('./effect-window-command').WindowCommand) =>
    ipcRenderer.invoke('effects:control-window', token, id, command),
  effectScreenHit: (name: string, hit: boolean) => ipcRenderer.send('effects:screen-hit', name, hit),
  captureEffectDrag: (name: string, fn: (sample: import('./effect-desktop').DragSample) => void) => {
    const id = ++dragId;
    const listener = (_event: unknown, serial: number, sample: import('./effect-desktop').DragSample) => {
      if (id === serial) fn(sample);
    };
    ipcRenderer.on('effects:drag', listener);
    ipcRenderer.send('effects:drag', name, id, true);
    return () => {
      ipcRenderer.removeListener('effects:drag', listener);
      ipcRenderer.send('effects:drag', name, id, false);
    };
  },
  onEffectScreens: (fn: (value: import('./effect-desktop').ScreenState) => void) => {
    const listener = (_event: unknown, value: import('./effect-desktop').ScreenState) => fn(value);
    ipcRenderer.on('effects:screens', listener);
    return () => ipcRenderer.removeListener('effects:screens', listener);
  },
  onWindowVisibility: (callback: (visible: boolean) => void) => {
    const listener = () => callback(windowVisible);
    ipcRenderer.on('window:visibility', listener);
    listener();
    return () => ipcRenderer.removeListener('window:visibility', listener);
  },
  onRoomSessionCommand: (callback: (id: string, command: import('./room-session-types').RoomSessionCommand) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: string, command: import('./room-session-types').RoomSessionCommand) => callback(id, command);
    ipcRenderer.on('interactive-preview:room-session', listener);
    return () => ipcRenderer.removeListener('interactive-preview:room-session', listener);
  },
  roomSessionReply: (id: string, reply: import('./room-session-types').RoomSessionReply) =>
    ipcRenderer.send('interactive-preview:room-session-reply', id, reply),
  onThemeWidgetSlot: (callback: (event: import('./theme-widget-slots').WidgetSlotEvent) => void) => {
    const listener = (_event: unknown, value: import('./theme-widget-slots').WidgetSlotEvent) => callback(value);
    ipcRenderer.on('widgets:theme-slot', listener);
    return () => ipcRenderer.removeListener('widgets:theme-slot', listener);
  },
  configureSpeechWarmup: (settings: import('./speech-warmup').SpeechWarmupSettings) =>
    ipcRenderer.invoke('tts:configure-warmup', settings),
  listLocalSpeechModels: () => ipcRenderer.invoke('tts:list-local-models'),
  allowParallelSpeech: (model: LocalSpeechProcessId) => ipcRenderer.invoke('tts:allow-parallel', model),
  localVoicePackageStatus: (id: DownloadableSpeechId) => ipcRenderer.invoke('tts:local-package-status', id),
  localVoicePackageAction: (id: DownloadableSpeechId, action: import('./speech-models').SpeechModelAction) => ipcRenderer.invoke('tts:local-package-change', id, action),
  localSpeechPull: (engine: LocalSpeechProcessId, id: string, start?: { voice: string; text: string }) =>
    ipcRenderer.invoke('tts:local-pull', engine, id, start),
  localSpeechStop: (engine: LocalSpeechProcessId, id: string) => ipcRenderer.invoke('tts:local-stop', engine, id),
  onEmbeddedWidgetVisibility: (callback: (event: {token:string;visible:boolean}) => void) => { const listener = (_event: unknown, value: any) => callback(value); ipcRenderer.on('widgets:visibility', listener); return () => ipcRenderer.removeListener('widgets:visibility', listener); },
  sendWidgetNativeCommand: (token: string, command: import('./widget-native-tools-types').WidgetNativeCommand) =>
    ipcRenderer.invoke('widgets:native-command', token, command),
  onWidgetNativeEvent: (callback: (event: import('./widget-native-tools-types').WidgetNativeEvent) => void) => {
    const listener = (_event: unknown, value: import('./widget-native-tools-types').WidgetNativeEvent) => callback(value);
    ipcRenderer.on('widgets:native-event', listener);
    return () => ipcRenderer.removeListener('widgets:native-event', listener);
  },
  watchWidgetViews: (key: string, connect: import('./embedded-widgets').ConnectWidgetView) => {
    if (widgetViewHosts.has(key)) throw Error('widget_view_already_watched');
    const active = new Map<string, () => void>();
    widgetViewHosts.set(key, (id, port) => {
      active.get(id)?.();
      active.delete(id);
      if (!port) return;
      const view = connect(data => port.postMessage(data));
      port.onmessage = ({ data }: { data: unknown }) => view.receive(data);
      active.set(id, () => { port.close(); view.close(); });
    });
    void ipcRenderer.invoke('widgets:watch-views', key, true);
    return () => {
      widgetViewHosts.delete(key);
      for (const close of active.values()) close();
      active.clear();
      void ipcRenderer.invoke('widgets:watch-views', key, false);
    };
  },
  prepareEmbeddedWidget: (payload: unknown) => ipcRenderer.invoke('widgets:prepare-dom', payload),
  embeddedWidgetStorage: (token: string, request: unknown) => ipcRenderer.invoke('widgets:dom-storage', token, request),
  releaseEmbeddedWidget: (token: string) => ipcRenderer.invoke('widgets:release-dom', token),
  onEmbeddedWidgetStorage: (callback: (event: any) => void) => { const listener = (_event: unknown, value: any) => callback(value); ipcRenderer.on('widgets:storage-changed', listener); return () => ipcRenderer.removeListener('widgets:storage-changed', listener); },
  rendererRecoveryState: () => ipcRenderer.invoke('renderer:recovery-state'),
  rendererRecoveryEnable: () => ipcRenderer.invoke('renderer:recovery-enable'),
  writeClipboardText: (text: string) => ipcRenderer.invoke('clipboard:write-text', text),
  pickAttachmentFiles: (kind?: 'profile-image'|'import-character'|'import-personas'|'import-chats'|'import-backup') => ipcRenderer.invoke('composer:pick-files', kind),
  readPickedAttachment: (id: string, index: number) => ipcRenderer.invoke('composer:read-picked-file', id, index),
  releasePickedAttachments: (id: string) => ipcRenderer.invoke('composer:release-picked-files', id),
  interactiveCreate: (input: InteractiveInput) => ipcRenderer.invoke('interactive-preview:create', input),
  customThemeTool: (payload:unknown)=>ipcRenderer.invoke('theme-tools:request',payload),
  desktopWidgetBounds: (scope: string, id: string, change?: import('./native-widget-windows').NativeBounds) =>
    ipcRenderer.invoke('widgets:desktop-bounds', scope, id, change),
  desktopWidgetRects: (token: string, name: string, items: import('./widget-native-tools-types').DesktopWidgetRect[]) =>
    ipcRenderer.invoke('widgets:desktop-rects', token, name, items),
  widgetDropTarget: (name: string, point: Electron.Point) => ipcRenderer.invoke('widgets:drop-target', name, point),
  chooseNativeWidgetPlacement: (id: string, labels: Record<string, string>) => ipcRenderer.invoke('widgets:native-placement', id, labels),
  reviewNativeWidgetUpdate: (id: string) => ipcRenderer.invoke('widgets:native-review-update', id),
  syncNativeWidgets: (scope: string | null) => ipcRenderer.invoke('widgets:sync-native', scope),
  effectStorage: (scope: string, id: string, request: import('./theme-storage-types').ThemeStorageRequest) =>
    ipcRenderer.invoke('theme-effects:storage', scope, id, request),
  setEffectTools: (token: string, scope: string | null, instanceId?: string) => ipcRenderer.invoke('theme-tools:effect', token, scope, instanceId),
  publishNativeWidgetSpeech: (scope: string, value: import('./native-widget-windows').NativeWidgetSpeechContext | null) =>
    ipcRenderer.invoke('widgets:native-speech', scope, value),
  publishNativeWidgetResource: (event: unknown) => ipcRenderer.invoke('widgets:native-resource', event),
  localWidgets:(payload:unknown)=>ipcRenderer.invoke('widgets:manage',payload),
  onWidgetPreviewOpen: (callback: (target: { scope: string; projectId: string }) => void) => {
    const listener = (_event: unknown, target: { scope: string; projectId: string }) => callback(target);
    ipcRenderer.on('widgets:preview-open', listener);
    return () => ipcRenderer.removeListener('widgets:preview-open', listener);
  },

  cancelWidgetCapture: (id?: string) => ipcRenderer.invoke('widgets:capture-cancel', id),
  widgetCaptureReply: (payload: unknown) => ipcRenderer.invoke('widgets:capture-reply', payload),
  onWidgetCaptureWorkspace: (callback: (payload: unknown) => void) => {
    const listener = (_event: unknown, payload: unknown) => callback(payload);
    ipcRenderer.on('widgets:capture-workspace', listener);
    return () => ipcRenderer.removeListener('widgets:capture-workspace', listener);
  },
  widgetStorageId:(scope:string,id:string)=>ipcRenderer.invoke('widgets:storage-id',scope,id),
  onWidgetsChanged:(callback:()=>void)=>{const listener=()=>callback();ipcRenderer.on('widgets:changed',listener);return()=>ipcRenderer.removeListener('widgets:changed',listener);},
  inspectUi: (scope: string, payload: unknown) => ipcRenderer.invoke('ui-inspection:command', scope, payload),
  localAppearance: (payload: unknown) => ipcRenderer.invoke('themes:manage', payload),
  onLocalAppearanceChanged: (callback: (change?: import('./local-appearance').DraftChanges) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, change?: import('./local-appearance').DraftChanges) => callback(change);
    ipcRenderer.on('themes:changed', listener);
    return () => ipcRenderer.removeListener('themes:changed', listener);
  },
  interactiveSnapshot:(id:string)=>ipcRenderer.invoke('interactive-preview:snapshot',id),
  interactivePlace: (placement: InteractivePlacement) => ipcRenderer.invoke('interactive-preview:place', placement),
  interactiveStop: (id: string) => ipcRenderer.invoke('interactive-preview:stop', id),
  appearanceSpeechLevel: (id: string, sample: import('./appearance-shell-types').AppearanceSpeechLevel) =>
    ipcRenderer.invoke('interactive-preview:speech-level', id, sample),
  appearanceRuntimeResource: (id: string, scopeId: string, event: import('./runtime-services-types').RuntimeResourceEvent) =>
    ipcRenderer.invoke('interactive-preview:runtime-resource', id, scopeId, event),
  appearanceShellState: (id: string, state: AppearanceShellState) =>
    ipcRenderer.invoke('interactive-preview:appearance-state', id, state),
  appearanceImageResult: (id: string, requestId: string, url: string | null) =>
    ipcRenderer.invoke('interactive-preview:appearance-image', id, requestId, url),
  appearanceDocumentResult: (id: string, requestId: string, result: unknown, error?: string) =>
    ipcRenderer.invoke('interactive-preview:appearance-document', id, requestId, result, error),
  appearanceDocumentProgress: (id: string, requestId: string, event: import('./theme-ai-types').ThemeAiEvent) =>
    ipcRenderer.invoke('interactive-preview:appearance-progress', id, requestId, event),
  onAppearanceRequestCancel: (callback: (event: {id:string;request:AppearanceBridgeRequest}) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, event: {id:string;request:AppearanceBridgeRequest}) => callback(event);
    ipcRenderer.on('interactive-preview:appearance-cancel',listener);
    return () => ipcRenderer.removeListener('interactive-preview:appearance-cancel',listener);
  },
  onAppearanceDocumentRequest: (callback: (event: { id: string; request: AppearanceBridgeRequest }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, event: { id: string; request: AppearanceBridgeRequest }) => callback(event);
    ipcRenderer.on('interactive-preview:appearance-document', listener);
    return () => ipcRenderer.removeListener('interactive-preview:appearance-document', listener);
  },
  onAppearanceImageRequest: (callback: (request: AppearanceImageRequest) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, request: AppearanceImageRequest) => callback(request);
    ipcRenderer.on('interactive-preview:appearance-image', listener);
    return () => ipcRenderer.removeListener('interactive-preview:appearance-image', listener);
  },
  onAppearanceShellAction: (callback: (event: AppearanceShellEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: AppearanceShellEvent) => callback(value);
    ipcRenderer.on('interactive-preview:appearance-action', listener);
    return () => ipcRenderer.removeListener('interactive-preview:appearance-action', listener);
  },
  onInteractiveStatus: (callback: (status: InteractiveStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: InteractiveStatus) => callback(status);
    ipcRenderer.on('interactive-preview:status', listener);
    return () => ipcRenderer.removeListener('interactive-preview:status', listener);
  },
  onTextContextMenu: (callback: (menu: { x: number; y: number; items: TextMenuItem[] }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, menu: { x: number; y: number; items: TextMenuItem[] }) => callback(menu);
    ipcRenderer.on('text-menu:open', listener);
    return () => ipcRenderer.removeListener('text-menu:open', listener);
  },
  textContextMenuAction: (action: TextMenuAction) => ipcRenderer.invoke('text-menu:action', action),
  connectChatGpt: (input: { apiBase: string; accessToken: string; serverKey: string; connectionId?: number } | { local: true; connectionId?: number }) => ipcRenderer.invoke('chatgpt:connect', input),
  localMcpManage: (payload:unknown)=>ipcRenderer.invoke('mcp:manage',payload),
  skills: {
    choose: (folder: boolean) => ipcRenderer.invoke('skills:choose', folder),
    list: (scope: string) => ipcRenderer.invoke('skills:list', scope),
    drafts: (scope: string) => ipcRenderer.invoke('skills:drafts', scope),
    review: (scope: string, id: string) => ipcRenderer.invoke('skills:review', scope, id),
    folder: (scope: string, id: string) => ipcRenderer.invoke('skills:folder', scope, id),
    manage: (scope: string, query: unknown) => ipcRenderer.invoke('skills:manage', scope, query),
    preview: (scope: string, id: string) => ipcRenderer.invoke('skills:preview', scope, id),
    change: (scope: string, change: unknown) => ipcRenderer.invoke('skills:change', scope, change),
    read: (scope: string, query: unknown) => ipcRenderer.invoke('skills:read', scope, query),
  },
  onLocalMcpInstallProgress: (callback: (progress: { requestId: string; phase: LocalMcpInstallPhase }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: { requestId: string; phase: LocalMcpInstallPhase }) => callback(progress);
    ipcRenderer.on('mcp:install-progress', listener);
    return () => ipcRenderer.removeListener('mcp:install-progress', listener);
  },
  localMcpControl: (payload:unknown)=>ipcRenderer.invoke('mcp:control',payload),
  cancelLocalMcp: (requestId:string)=>ipcRenderer.invoke('mcp:cancel',requestId),
  platform: process.platform,
  getWindowsStartup: (): Promise<boolean | null> => ipcRenderer.invoke('app:get-windows-startup'),
  setWindowsStartup: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('app:set-windows-startup', enabled),
  appVersion: ipcRenderer.sendSync('get-app-version'),

  getInstallationLanguage: (): Promise<string | null> =>
    ipcRenderer.invoke('i18n:get-installation-language'),

  getSystemLanguages: () =>
    ipcRenderer.invoke('i18n:get-system-languages'),

  setTitleBarOverlay: (colors: { color: string; symbolColor: string }) =>
    ipcRenderer.invoke('window:set-title-bar-overlay', colors),

  capturePageRegion: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('window:capture-page-region', bounds),

  localAvailable: process.argv.includes('--chatter-local-available'),
  manageLocalModels: (method: string, route: string, body?: string) => ipcRenderer.invoke('local:manage-models', method, route, body),
  serverAuth: (server: string, key: string, action: string, body?: string, switchOnLogin?: boolean) =>
    ipcRenderer.invoke('local:server-auth', server, key, action, body, switchOnLogin),
  connectModels: (session: import('./model-link').LinkSession | null) => ipcRenderer.invoke('local:model-link', session),
  onModelLinkExpired: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('local:model-link-expired', listener);
    return () => { ipcRenderer.off('local:model-link-expired', listener); };
  },
  prepareLocal: () => ipcRenderer.invoke('local:prepare'),
  recoverStorage: (base: string, target: string, mcp: boolean) => ipcRenderer.invoke('storage:recover', base, target, mcp),
  switchLocal: (enabled: boolean, replacement?: string) => ipcRenderer.invoke('local:switch', enabled, replacement),
  localSession: process.argv.includes('--chatter-local-available') && ipcRenderer.sendSync('local:active')
    ? () => ipcRenderer.invoke('local:session') : undefined,
  authorizeServer: (server: string, key: string, forceValidation = false) =>
    ipcRenderer.invoke('security:authorize-server', server, key, forceValidation),

  clearTrustedServer: () =>
    ipcRenderer.invoke('security:clear-server'),

  // Embedded browser: isolated WebContentsView controlled by the trusted renderer.
  browserGetState: () =>
    ipcRenderer.invoke('browser:get-state'),
  releaseBrowserAgent: (key?: string) => ipcRenderer.invoke('browser:release-agent', key),
  browserSetVisible: (payload: { pane?: string; visible: boolean; ownerId: string; tabId?: number; release?: boolean; bounds?: { x: number; y: number; width: number; height: number } }) =>
    ipcRenderer.invoke('browser:set-visible', payload),
  browserSetBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('browser:set-bounds', bounds),
  cancelBrowserControl: (requestId: string) => ipcRenderer.invoke('browser:cancel-control', requestId),
  browserControl: (payload: BrowserControlPayload) => ipcRenderer.invoke('browser:control', payload),
  searchWeb: (payload: {
    query: string;
    mode?: 'web' | 'wikipedia';
    searchType?: 'web' | 'news' | 'images';
    sort?: 'relevance' | 'date';
    freshness?: 'any' | 'day' | 'week' | 'month' | 'year';
    page?: number;
    language?: string;
    chat_id?: number;
  }) => ipcRenderer.invoke('search-browser:search', payload),
  readWebPage: (payload: { url: string; chat_id?: number }) =>
    ipcRenderer.invoke('web-reader:read', payload),
  getDesktopBrowserSettings: () => ipcRenderer.invoke('browser-runtime:get-settings'),
  setDesktopBrowserSettings: (settings: { concurrency: number; searchEnabled: boolean; readerEnabled: boolean }) =>
    ipcRenderer.invoke('browser-runtime:set-settings', settings),
  cancelWebPageRead: () => ipcRenderer.invoke('web-reader:cancel'),
  googleAi: (payload: {
    request_id?: string;
    human_typing?: boolean;
    action?: 'ask' | 'new_chat' | 'reload' | 'close_session';
    message?: string;
    chat_id?: number;
  }) => ipcRenderer.invoke('google-ai:control', payload),
  cancelGoogleAi: (chatId?: number) => ipcRenderer.invoke('google-ai:cancel', { chat_id: chatId }),
  onBackgroundActivityPreview: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('background-activity:preview', handler);
    return () => ipcRenderer.removeListener('background-activity:preview', handler);
  },
  setActiveBackgroundChat: (chatId: number | null) =>
    ipcRenderer.invoke('background-activities:set-active-chat', { chatId }),
  getActivityPreview: (chatId: number, source: string) =>
    ipcRenderer.invoke('background-activities:preview', chatId, source),
  upsertBackgroundActivity: (payload: unknown) =>
    ipcRenderer.invoke('background-activities:upsert', payload),
  removeBackgroundActivity: (id: string) =>
    ipcRenderer.invoke('background-activities:remove', { id }),
  openBrowserSession: (id: string) =>
    ipcRenderer.invoke('browser-sessions:open', { id }),
  stopBrowserSession: (id: string, tabId?: number) =>
    ipcRenderer.invoke('browser-sessions:stop', { id, tabId }),
  getSpeechProcessMemory: () => ipcRenderer.invoke('background-activities:speech-memory'),
  stopSpeechProcess: (engine: string, pid: number) =>
    ipcRenderer.invoke('background-activities:stop-speech', { engine, pid }),
  onBackgroundActivitiesChanged: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('background-activities:changed', handler);
    return () => ipcRenderer.removeListener('background-activities:changed', handler);
  },
  onBrowserInputProgress: (callback: (payload: { request_id: string; sequence: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { request_id: string; sequence: number }) => callback(payload);
    ipcRenderer.on('browser:input-progress', handler);
    return () => ipcRenderer.removeListener('browser:input-progress', handler);
  },
  onBrowserState: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('browser:state', handler);
    return () => ipcRenderer.removeListener('browser:state', handler);
  },
  youtubeMusicGetState: () =>
    ipcRenderer.invoke('youtube-music:get-state'),
  youtubeMusicSetVisible: (payload: { visible: boolean; ownerId: string; bounds?: { x: number; y: number; width: number; height: number } }) =>
    ipcRenderer.invoke('youtube-music:set-visible', payload),
  youtubeMusicSetBounds: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.invoke('youtube-music:set-bounds', bounds),
  youtubeMusicControl: (payload: {
    action: 'open' | 'read' | 'back' | 'forward' | 'reload' | 'scroll' | 'click' | 'fill' | 'press_key' | 'screenshot' | 'click_coordinates' | 'check_site_permission' | 'grant_site_permission' | 'resolve_download' | 'youtube_music';
    url?: string;
    music_action?: 'search_and_play' | 'play' | 'pause' | 'toggle_play_pause' | 'next' | 'previous' | 'set_volume' | 'mute' | 'unmute' | 'get_state' | 'show';
    query?: string;
    volume?: number;
  }) => ipcRenderer.invoke('youtube-music:control', payload),
  onYouTubeMusicState: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('youtube-music:state', handler);
    return () => ipcRenderer.removeListener('youtube-music:state', handler);
  },
  onBrowserDownloadRequested: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('browser:download-requested', handler);
    return () => ipcRenderer.removeListener('browser:download-requested', handler);
  },
  onBrowserDownloadResolved: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('browser:download-resolved', handler);
    return () => ipcRenderer.removeListener('browser:download-resolved', handler);
  },
  openToolWindow: (payload: { point?: { x: number; y: number }; toolId: string; title: string; activeChatId?: number | null; maximize?: boolean }) =>
    ipcRenderer.invoke('tool-window:open', payload),
  dockToolWindow: (toolId: string) =>
    ipcRenderer.invoke('tool-window:dock', { toolId }),
  updateToolWindowContext: (payload: { toolId: string; activeChatId?: number | null }) =>
    ipcRenderer.invoke('tool-window:update-context', payload),
  onToolWindowContext: (callback: (payload: { activeChatId?: number | null }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { activeChatId?: number | null }) => callback(payload);
    ipcRenderer.on('tool-window:context', handler);
    return () => ipcRenderer.removeListener('tool-window:context', handler);
  },
  onToolWindowClosed: (callback: (payload: { toolId: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { toolId: string }) => callback(payload);
    ipcRenderer.on('tool-window:closed', handler);
    return () => ipcRenderer.removeListener('tool-window:closed', handler);
  },

  // PixelAvatar: listen for avatar state pushes from main process
  onAvatarState: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('pixel-avatar:state', handler);
    return () => ipcRenderer.removeListener('pixel-avatar:state', handler);
  },

  // File save: shows save dialog, writes ArrayBuffer to chosen path
  showMessageFile: (url: string) => ipcRenderer.invoke('show-message-file', url),
  saveRemoteFile: (fileName: string, url: string, archive?: { access: string; key: string }) => ipcRenderer.invoke('save-remote-file', fileName, url, archive),
  saveFile: (fileName: string, data: ArrayBuffer) =>
    ipcRenderer.invoke('save-file', fileName, data),

  // Zoom
  getZoomFactor: () => webFrame.getZoomFactor(),
  setZoomLevel: (level: number) =>
    ipcRenderer.invoke('set-zoom-level', level),
  getZoomLevel: () =>
    ipcRenderer.invoke('get-zoom-level'),

  // Voice transcription: send audio buffer → get text back
  configureDictationWarmup: (settings: import('./dictation-warmup').DictationWarmupSettings) =>
    ipcRenderer.invoke('asr:configure-warmup', settings),
  prewarmSpeechRecognition: (engine: import('./speech-models').SpeechModelId) => ipcRenderer.invoke('asr:prewarm', engine),
  speechModelStatus: () => ipcRenderer.invoke('speech-models:status'),
  localModelPackageStatus: () => ipcRenderer.invoke('local-models:status'),
  localModelPackageAction: (id: import('./local-model-packages').LocalModelPackageId, action: import('./model-packages').ModelPackageAction) =>
    ipcRenderer.invoke('local-models:change', id, action),
  speechModelAction: (id: import('./speech-models').OptionalSpeechModel, action: import('./speech-models').SpeechModelAction) =>
    ipcRenderer.invoke('speech-models:change', id, action),
  streamWhisper: (id: string, op: string, language?: string, data?: ArrayBuffer, engine?: string) =>
    ipcRenderer.invoke('whisper:stream', id, op, language, data, engine),
  setWhisperRecording: (active: boolean, engine?: string) => ipcRenderer.invoke('whisper:recording', active, engine),
  transcribeAudio: (arrayBuffer: ArrayBuffer, language: string = 'auto', engine?: string) =>
    ipcRenderer.invoke('transcribe-audio', arrayBuffer, language, engine),
  transcribeIncomingVoice: (id: string, audioBase64: string, preferences: import('./incoming-voice').IncomingVoicePreference[]) =>
    ipcRenderer.invoke('voice:transcribe-incoming', id, audioBase64, preferences),
  cancelIncomingVoice: (id: string) => ipcRenderer.invoke('voice:cancel-incoming', id),
  transcriptionPart: (id: string, start?: import('./voice-transcription-contract').TranscriptionStart) =>
    ipcRenderer.invoke('transcription:part', id, start && {
      ...('audioUrl' in start.file ? { audioUrl: start.file.audioUrl } : { path: webUtils.getPathForFile(start.file) }),
      engine: start.engine, language: start.language, offsetMs: start.offsetMs,
    }),
  cancelTranscription: (id: string) => ipcRenderer.invoke('transcription:part', id, 'cancel'),
  transcripts: {
    list: scope => ipcRenderer.invoke('transcripts:list', scope),
    open: (scope, id) => ipcRenderer.invoke('transcripts:open', scope, id),
    save: (scope, data, file) => ipcRenderer.invoke('transcripts:save', scope, data,
      'audioUrl' in file ? { audioUrl: file.audioUrl } : webUtils.getPathForFile(file)),
    append: (scope, id, from, progress) => ipcRenderer.invoke('transcripts:append', scope, id, from, progress),
    extractMp3: (scope, id, video) => ipcRenderer.invoke('transcription:part', id, { scope, video: webUtils.getPathForFile(video) }),
    releaseMp3: id => ipcRenderer.invoke('transcription:part', id, 'release'),
    exportMp3: (url, name) => ipcRenderer.invoke('transcripts:export-mp3', url, name),
    saveTranslation: (scope, id, language, texts) => ipcRenderer.invoke('transcripts:translate', scope, id, language, texts),
    remove: (scope, id) => ipcRenderer.invoke('transcripts:remove', scope, id),
    showFolder: scope => ipcRenderer.invoke('transcripts:folder', scope),
  } satisfies import('./voice-transcription-contract').TranscriptArchive,
  prepareAudioWav: (arrayBuffer: ArrayBuffer) =>
    ipcRenderer.invoke('prepare-audio-wav', arrayBuffer),

  // Wakeword: start/stop ONNX openWakeWord pipeline and stream PCM chunks
  startWakeWord: (config?: import('./wakeword-config').WakeWordConfig) =>
    ipcRenderer.invoke('wakeword:start', config),

  configureWakeWord: (config: import('./wakeword-config').WakeWordConfig) =>
    ipcRenderer.invoke('wakeword:configure', config),

  stopWakeWord: () =>
    ipcRenderer.invoke('wakeword:stop'),

  sendWakeWordAudioChunk: (buffer: ArrayBuffer) =>
    ipcRenderer.send('wakeword-audio-chunk', buffer),

  onWakeWordDetected: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('wakeword:detected', handler);
    return () => ipcRenderer.removeListener('wakeword:detected', handler);
  },

  startConversationTurnAudio: (id: string) => ipcRenderer.invoke('conversation-turn:start', id),
  resetConversationTurnAudio: (id: string, generation: number) => ipcRenderer.send('conversation-turn:reset', id, generation),
  stopConversationTurnAudio: (id: string) => ipcRenderer.send('conversation-turn:stop', id),
  sendConversationTurnAudio: (id: string, generation: number, buffer: ArrayBuffer) =>
    ipcRenderer.send('conversation-turn:pcm', id, generation, buffer),
  onConversationTurnAudio: (callback: (payload: import('./conversation-turn').ConversationAudioEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: import('./conversation-turn').ConversationAudioEvent) => callback(payload);
    ipcRenderer.on('conversation-turn:event', handler);
    return () => ipcRenderer.removeListener('conversation-turn:event', handler);
  },

  // Get path to sounds directory
  getSoundsPath: () =>
    ipcRenderer.invoke('get-sounds-path'),

  // Read sound file bytes for renderer playback
  readSoundFile: (fileName: string) =>
    ipcRenderer.invoke('read-sound-file', fileName),

  // Macro: execute an array of shell commands sequentially
  terminalControl: (message: import('./terminal-types').TerminalRequest) => ipcRenderer.invoke('terminal:control', message),
  onTerminalEvent: (callback: (event: import('./terminal-types').TerminalEvent) => void) => {
    const listener = (_event: unknown, value: import('./terminal-types').TerminalEvent) => callback(value);
    ipcRenderer.on('terminal:event', listener);
    return () => { ipcRenderer.removeListener('terminal:event', listener); };
  },
  onCommandOutput: (callback: (payload: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on('command:output', handler);
    return () => ipcRenderer.removeListener('command:output', handler);
  },
  cancelCommands: (requestId: string) => ipcRenderer.invoke('cancel-commands', requestId),
  executeCommands: (commands: string[], options?: { background?: boolean; outputId?: string; requestId?: string }) =>
    ipcRenderer.invoke('execute-commands', commands, options),

  // Macro: read directory listing (read-only, ls-like)
  readDirectory: (targetPath: string) =>
    ipcRenderer.invoke('read-directory', targetPath),

  // File converter: constrained ffmpeg conversion and cancellation
  convertVideo: (payload: { request_id: string; source_path: string; output_path?: string; output_format: 'mp4' | 'webm' | 'mkv' | 'mov'; quality?: 'high' | 'balanced' | 'small' }) =>
    ipcRenderer.invoke('convert-video', payload),
  cancelVideoConversion: (requestId: string) =>
    ipcRenderer.invoke('cancel-video-conversion', requestId),

  // File metadata: stat a file or directory without reading content
  getFileInfo: (payload: { file_path: string; include_line_count?: boolean }) =>
    ipcRenderer.invoke('get-file-info', payload),

  // File Action: read file natively (UTF-8, paginated, line numbers)
  readFile: (payload: { file_path: string; start_line?: number; max_lines?: number; line_numbers?: boolean }) =>
    ipcRenderer.invoke('read-file', payload),

  // File Action: search matching lines in a file
  searchFileKeywords: (payload: { file_path: string; query: string; max_matches?: number }) =>
    ipcRenderer.invoke('search-file-keywords', payload),

  // File Action: write file natively (UTF-8, overwrite or append)
  writeFile: (payload: { file_path: string; content: string; mode?: 'overwrite' | 'append' }) =>
    ipcRenderer.invoke('write-file', payload),

  grantSessionWriteFolder: (filePath: string) =>
    ipcRenderer.invoke('workspace:grant-session-write-folder', filePath),

  canAutoWrite: (filePath: string) =>
    ipcRenderer.invoke('workspace:can-auto-write', filePath),

  grantDetectedSessionWriteFolder: (filePath: string) =>
    ipcRenderer.invoke('workspace:grant-detected-session-write-folder', filePath),

  // File Action: edit file lines (surgical splice)
  editFileLines: (payload: { file_path: string; start_line: number; end_line: number; new_content: string; expected_content: string; expected_file_version: string }) =>
    ipcRenderer.invoke('edit-file-lines', payload),

  onMonitorsChanged: (fn: () => void) => {
    const listener = () => fn();
    ipcRenderer.on('monitors-changed', listener);
    return () => ipcRenderer.removeListener('monitors-changed', listener);
  },
  listMonitors: () => ipcRenderer.invoke('list-monitors'),

  // Visual Control: capture all monitors
  captureScreen: () =>
    ipcRenderer.invoke('capture-screen'),

  // Visual Control: execute mouse click at normalized coordinates (0.0–1.0)
  visualClick: (data: { display_id?: string; x: number; y: number; button?: string }) =>
    ipcRenderer.invoke('visual-click', data),

  // Visual Control: capture webcam photo
  captureWebcam: (payload?: { camera_name?: string }) =>
    ipcRenderer.invoke('capture-webcam', payload),


  readSshKeys: () =>
    ipcRenderer.invoke('read-ssh-keys'),

  // Tray and native desktop notifications
  getNotificationsEnabled: () =>
    ipcRenderer.invoke('notifications:get-enabled'),

  setNotificationsEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('notifications:set-enabled', enabled),

  setVoiceTray: (viewId: string, value: { chatId: number; status: string; micAction: string; endAction: string; openAction: string } | null) =>
    ipcRenderer.invoke('voice:tray-state', viewId, value),
  onVoiceTrayAction: (callback: (data: {viewId: string; action: 'mute' | 'end' | 'open'}) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]) => callback(data);
    ipcRenderer.on('voice:tray-action', listener);
    return () => { ipcRenderer.removeListener('voice:tray-action', listener); };
  },
  setNotificationLabels: (labels: { open: string; notifications: string; quit: string; searchVerification: string }) =>
    ipcRenderer.invoke('notifications:set-labels', labels),

  showDesktopNotification: (payload: {
    id: string;
    title: string;
    body: string;
    chatId?: number;
    confirmationId?: string;
    sensitive?: boolean;
    reviewOnly?: boolean;
    actions?: { open: string; allow: string; decline: string };
  }) => ipcRenderer.invoke('notifications:show', payload),

  dismissDesktopNotification: (id: string) =>
    ipcRenderer.invoke('notifications:dismiss', id),

  onNotificationsEnabledChanged: (callback: (enabled: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, enabled: boolean) => callback(enabled);
    ipcRenderer.on('notifications:enabled-changed', handler);
    return () => ipcRenderer.removeListener('notifications:enabled-changed', handler);
  },

  onNotificationOpenChat: (callback: (payload: { chatId: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { chatId: number }) => callback(payload);
    ipcRenderer.on('notification:open-chat', handler);
    return () => ipcRenderer.removeListener('notification:open-chat', handler);
  },

  onNotificationConfirmationAction: (callback: (payload: { confirmationId: string; action: 'allow' | 'decline' }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { confirmationId: string; action: 'allow' | 'decline' }) => callback(payload);
    ipcRenderer.on('notification:confirmation-action', handler);
    return () => ipcRenderer.removeListener('notification:confirmation-action', handler);
  },

  // ── Custom Updater ──────────────────────────────────────────────────────

  // Check server for available update
  updateCheck: () =>
    ipcRenderer.invoke('update:check'),

  // Download the GitHub Release update with progress events
  updateDownload: () =>
    ipcRenderer.invoke('update:download'),

  // Install the downloaded update and restart
  updateInstall: () =>
    ipcRenderer.invoke('update:install'),

  // Listen for auto-check result on startup
  onUpdateAvailable: (callback: (info: { version: string; releaseNotes: string; size: number; estimatedSize?: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: unknown) => callback(info as any);
    ipcRenderer.on('update:available', handler);
    return () => ipcRenderer.removeListener('update:available', handler);
  },

  // Listen for download progress
  onUpdateProgress: (callback: (progress: { percent: number; transferred: number; total: number }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: unknown) => callback(progress as any);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },
});
