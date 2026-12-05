import type { InteractiveInput, InteractivePlacement, InteractiveStatus } from '../../main/interactive-types';
import type { AppearanceShellEvent, AppearanceShellState } from '../../main/appearance-shell-types';
import type { LocalMcpInstallPhase } from '../../main/local-mcp-spec';
export {};

declare global {
  interface Window {
    electronAPI: {
      writeClipboardText: (text: string) => Promise<void>;
      pickAttachmentFiles: (kind?: 'profile-image'|'import-character'|'import-personas'|'import-chats'|'import-backup') => Promise<{ canceled: boolean; selectionId?: string; files: { index: number; name: string; size: number }[] }>;
      readPickedAttachment: (id: string, index: number) => Promise<ArrayBuffer>;
      releasePickedAttachments: (id: string) => Promise<void>;
      interactiveCreate: (input: InteractiveInput) => Promise<string>;
      localWidgets:(payload:unknown)=>Promise<any>;
      widgetStorageId:(scope:string,id:string)=>Promise<string>;
      onWidgetsChanged:(callback:()=>void)=>()=>void;
      localAppearance: (payload: unknown) => Promise<any>;
      onLocalAppearanceChanged: (callback: () => void) => () => void;
      interactiveSnapshot:(id:string)=>Promise<string|null>;
      interactivePlace: (placement: InteractivePlacement) => Promise<void>;
      interactiveStop: (id: string) => Promise<void>;
      appearanceShellState: (id: string, state: AppearanceShellState) => Promise<void>;
      appearanceImageResult: (id: string, requestId: string, url: string | null) => Promise<void>;
      appearanceDocumentResult: (id: string, requestId: string, result: unknown, error?: string) => Promise<void>;
      appearanceDocumentProgress: (id:string,requestId:string,event:import('../../main/theme-ai-types').ThemeAiEvent)=>Promise<void>;
      onAppearanceRequestCancel: (callback:(event:{id:string;request:import('../../main/appearance-shell-types').AppearanceBridgeRequest})=>void)=>()=>void;
      onAppearanceDocumentRequest: (callback: (event: { id: string; request: import('../../main/appearance-shell-types').AppearanceBridgeRequest }) => void) => () => void;
      onAppearanceImageRequest: (callback: (request: import('../../main/appearance-shell-types').AppearanceImageRequest) => void) => () => void;
      onAppearanceShellAction: (callback: (event: AppearanceShellEvent) => void) => () => void;
      onInteractiveStatus: (callback: (status: InteractiveStatus) => void) => () => void;
      onTextContextMenu: (callback: (menu: { x: number; y: number; items: { action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'; enabled: boolean; separator?: boolean }[] }) => void) => () => void;
      textContextMenuAction: (action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll') => Promise<void>;
      connectChatGpt: (input: { apiBase: string; accessToken: string; serverKey: string; connectionId?: number }) => Promise<{ id: number; name: string; email: string }>;
      localMcpManage: (payload:unknown)=>Promise<any>;
      onLocalMcpInstallProgress: (callback: (progress: { requestId: string; phase: LocalMcpInstallPhase }) => void) => () => void;
      localMcpControl: (payload:unknown)=>Promise<any>;
      cancelLocalMcp: (requestId:string)=>Promise<void>;
      platform: string;
      apiBaseUrl: string;
      appVersion: string;
      getSystemLanguages: () => Promise<string[]>;
      setTitleBarOverlay: (colors: { color: string; symbolColor: string }) => Promise<void>;
      capturePageRegion: (bounds: BrowserBounds) => Promise<{ dataUrl: string }>;
      authorizeServer: (server: string, key: string, forceValidation?: boolean) => Promise<{ apiBase: string; reloadRequired: boolean }>;
      clearTrustedServer: () => Promise<{ reloadRequired: boolean }>;
      browserGetState: () => Promise<BrowserState>;
      browserSetVisible: (payload: { visible: boolean; ownerId: string; bounds?: BrowserBounds }) => Promise<BrowserState>;
      browserSetBounds: (bounds: BrowserBounds) => Promise<BrowserState>;
      cancelBrowserControl: (requestId: string) => Promise<{ cancelled: boolean }>;
      browserControl: (payload: BrowserControlPayload) => Promise<any>;
      searchWeb: (payload: {
        query: string;
        mode?: 'web' | 'wikipedia';
        searchType?: 'web' | 'news' | 'images';
        sort?: 'relevance' | 'date';
        freshness?: 'any' | 'day' | 'week' | 'month' | 'year';
        page?: number;
        language?: string;
        chat_id?: number;
      }) => Promise<any>;
      readWebPage: (payload: { url: string; chat_id?: number }) => Promise<any>;
      getDesktopBrowserSettings: () => Promise<{ concurrency: number; searchEnabled: boolean; readerEnabled: boolean }>;
      setDesktopBrowserSettings: (settings: { concurrency: number; searchEnabled: boolean; readerEnabled: boolean }) => Promise<{ concurrency: number; searchEnabled: boolean; readerEnabled: boolean }>;
      cancelWebPageRead: () => Promise<{ cancelled: boolean }>;
      googleAi: (payload: {
        request_id?: string;
        human_typing?: boolean;
        action?: 'ask' | 'new_chat' | 'reload' | 'close_session';
        message?: string;
        chat_id?: number;
      }) => Promise<any>;
      cancelGoogleAi: (chatId?: number) => Promise<{ cancelled: boolean }>;
      onBackgroundActivityPreview: (callback: (payload: { active: boolean; activityId?: string; chatId: number | null; image?: string }) => void) => () => void;
      setActiveBackgroundChat: (chatId: number | null) => Promise<{ activeChatId: number | null; activities: BackgroundActivitySnapshot[] }>;
      upsertBackgroundActivity: (payload: BackgroundActivityInput) => Promise<{ activeChatId: number | null; activities: BackgroundActivitySnapshot[] }>;
      removeBackgroundActivity: (id: string) => Promise<{ activeChatId: number | null; activities: BackgroundActivitySnapshot[] }>;
      openBrowserSession: (id: string) => Promise<{ opened: boolean }>;
      stopBrowserSession: (id: string) => Promise<{ stopped: boolean }>;
      onBackgroundActivitiesChanged: (callback: (payload: { activeChatId: number | null; activities: BackgroundActivitySnapshot[] }) => void) => () => void;
      onBrowserInputProgress: (callback: (payload: { request_id: string; sequence: number }) => void) => () => void;
      onBrowserState: (callback: (payload: BrowserState) => void) => () => void;
      youtubeMusicGetState: () => Promise<BrowserState>;
      youtubeMusicSetVisible: (payload: { visible: boolean; ownerId: string; bounds?: BrowserBounds }) => Promise<BrowserState>;
      youtubeMusicSetBounds: (bounds: BrowserBounds) => Promise<BrowserState>;
      youtubeMusicControl: (payload: BrowserControlPayload) => Promise<any>;
      onYouTubeMusicState: (callback: (payload: BrowserState) => void) => () => void;
      onBrowserDownloadRequested: (callback: (payload: BrowserDownloadRequest) => void) => () => void;
      onBrowserDownloadResolved: (callback: (payload: { download_id: string; status: string; file_path?: string }) => void) => () => void;
      openToolWindow: (payload: { toolId: string; title: string; activeChatId?: number | null; maximize?: boolean }) => Promise<{ opened: boolean }>;
      dockToolWindow: (toolId: string) => Promise<{ docked: boolean }>;
      updateToolWindowContext: (payload: { toolId: string; activeChatId?: number | null }) => Promise<{ updated: boolean }>;
      onToolWindowContext: (callback: (payload: { activeChatId?: number | null }) => void) => () => void;
      onToolWindowClosed: (callback: (payload: { toolId: string }) => void) => () => void;
      onAvatarState: (callback: (payload: unknown) => void) => () => void;
      showMessageFile?: (url: string) => Promise<boolean>;
      saveFile: (fileName: string, data: ArrayBuffer) => Promise<{ canceled: boolean; filePath?: string }>;
      setZoomLevel: (level: number) => Promise<void>;
      getZoomLevel: () => Promise<number>;
      transcribeAudio: (arrayBuffer: ArrayBuffer, language?: string) => Promise<string>;
      prepareAudioWav: (arrayBuffer: ArrayBuffer) => Promise<ArrayBuffer>;
      configureWakeWord: (config: import('../../main/wakeword-config').WakeWordConfig) => Promise<{ ok: boolean }>;
      startWakeWord: (config?: import('../../main/wakeword-config').WakeWordConfig) => Promise<{ ok: boolean; alreadyRunning?: boolean; error?: string }>;
      stopWakeWord: () => Promise<{ ok: boolean; alreadyStopped?: boolean }>;
      sendWakeWordAudioChunk: (buffer: ArrayBuffer) => void;
      onWakeWordDetected: (callback: (payload: unknown) => void) => () => void;
      listPiperVoices: () => Promise<Array<{ id: string; name: string; lang: string }>>;
      ttsGenerate: (text: string, voiceId?: string) => Promise<ArrayBuffer | null>;
      getSoundsPath: () => Promise<string>;
      readSoundFile: (fileName: string) => Promise<ArrayBuffer | Uint8Array | null>;
      executeCommands: (commands: string[], options?: { background?: boolean }) => Promise<string>;
      readDirectory: (targetPath: string) => Promise<{ name: string; isDirectory: boolean; size?: number }[]>;
      convertVideo: (payload: { request_id: string; source_path: string; output_path?: string; output_format: 'mp4' | 'webm' | 'mkv' | 'mov'; quality?: 'high' | 'balanced' | 'small' }) => Promise<{ source_path: string; output_path: string; output_format: string; quality: string; size_bytes: number }>;
      cancelVideoConversion: (requestId: string) => Promise<{ cancelled: boolean }>;
      getFileInfo: (payload: { file_path: string; include_line_count?: boolean }) => Promise<any>;
      readFile: (payload: { file_path: string; start_line?: number; max_lines?: number; line_numbers?: boolean }) => Promise<any>;
      searchFileKeywords: (payload: { file_path: string; query: string; max_matches?: number }) => Promise<any>;
      writeFile: (payload: { file_path: string; content: string; mode?: 'overwrite' | 'append' }) => Promise<any>;
      grantSessionWriteFolder: (filePath: string) => Promise<{ canceled: boolean; folder?: string }>;
      canAutoWrite: (filePath: string) => Promise<boolean>;
      grantDetectedSessionWriteFolder: (filePath: string) => Promise<{ granted: boolean; folder?: string; reason?: string }>;
      editFileLines: (payload: { file_path: string; start_line: number; end_line: number; new_content: string; expected_content: string; expected_file_version: string }) => Promise<any>;
      readSshKeys: () => Promise<{ name: string; filename: string; publicKey?: string; privateKey?: string }[]>;
      getNotificationsEnabled: () => Promise<boolean>;
      setNotificationsEnabled: (enabled: boolean) => Promise<boolean>;
      setNotificationLabels: (labels: { open: string; notifications: string; quit: string; searchVerification: string }) => Promise<void>;
      showDesktopNotification: (payload: {
        id: string;
        title: string;
        body: string;
        chatId?: number;
        confirmationId?: string;
        sensitive?: boolean;
        reviewOnly?: boolean;
        actions?: { open: string; allow: string; decline: string };
      }) => Promise<boolean>;
      dismissDesktopNotification: (id: string) => Promise<void>;
      onNotificationsEnabledChanged: (callback: (enabled: boolean) => void) => () => void;
      onNotificationOpenChat: (callback: (payload: { chatId: number }) => void) => () => void;
      onNotificationConfirmationAction: (callback: (payload: { confirmationId: string; action: 'allow' | 'decline' }) => void) => () => void;
      updateCheck: () => Promise<{
        updateAvailable?: boolean;
        version?: string;
        releaseNotes?: string;
        size?: number;
        error?: string;
        disabled?: boolean;
      }>;
      updateDownload: () => Promise<{ success?: boolean; error?: string }>;
      updateInstall: () => Promise<{ success?: boolean; error?: string }>;
      onUpdateAvailable: (callback: (info: {
        version: string;
        releaseNotes: string;
        size: number;
      }) => void) => () => void;
      onUpdateProgress: (callback: (progress: {
        percent: number;
        transferred: number;
        total: number;
      }) => void) => () => void;
    };
  }
}

type BrowserBounds = { x: number; y: number; width: number; height: number };

type BackgroundActivitySnapshot = {
  id: string;
  chatId: number | null;
  title: string;
  status: 'working' | 'idle' | 'challenge';
  openTarget: { type: 'browser_session'; sessionId: string } | { type: 'app_tool'; toolId: string; title?: string };
  image?: string;
  updatedAt: number;
};

type BackgroundActivityInput = Omit<BackgroundActivitySnapshot, 'updatedAt'> & { updatedAt?: number };

type BrowserState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  visible: boolean;
};

type BrowserControlPayload = {
  request_id?: string;
  human_typing?: boolean;
  action: 'open' | 'read' | 'back' | 'forward' | 'reload' | 'scroll' | 'click' | 'fill' | 'press_key' | 'screenshot' | 'click_coordinates' | 'click_coordinates_batch' | 'check_site_permission' | 'grant_site_permission' | 'resolve_download' | 'youtube_music';
  snapshot_id?: string;
  points?: { x: number; y: number }[];
  x?: number;
  y?: number;
  url?: string;
  ref?: string;
  text?: string;
  key?: 'Enter' | 'Space';
  permission_action?: 'click' | 'fill';
  origin?: string;
  expected_origin?: string;
  mode?: 'viewport' | 'delta' | 'full';
  direction?: 'up' | 'down';
  amount?: number;
  download_id?: string;
  approved?: boolean;
  destination?: 'prompt' | 'downloads';
  music_action?: 'search_and_play' | 'play' | 'pause' | 'toggle_play_pause' | 'next' | 'previous' | 'set_volume' | 'mute' | 'unmute' | 'get_state' | 'show';
  query?: string;
  volume?: number;
};

type BrowserDownloadRequest = {
  download_id: string;
  filename: string;
  url: string;
  mime_type: string;
  total_bytes: number;
  origin: string | null;
  created_at: number;
};
