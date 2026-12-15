export type BrowserState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  visible: boolean;
};

export type BrowserAgent = { key: string; chatId?: number; name?: string; callId: string };
export type BrowserViewport = { width: number; height: number };
export type BrowserPlacement = 'left' | 'right' | 'top' | 'bottom' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'external';
export type BrowserTab = BrowserState & {
  id: number;
  owned?: boolean;
  lastCall?: string;
  agent?: Pick<BrowserAgent, 'chatId' | 'name'>;
  background?: boolean;
  viewport?: BrowserViewport;
  displayedIn?: string;
};
export type BrowserTabsState = BrowserState & {
  activeTabId: number;
  tabs: BrowserTab[];
};

export type BrowserControlPayload = {
  agent?: BrowserAgent;
  background?: boolean;
  viewport?: BrowserViewport;
  placement?: BrowserPlacement;
  request_id?: string;
  human_typing?: boolean;
  tab_id?: number;
  action: 'list_tabs' | 'new_tab' | 'switch_tab' | 'close_tab' | 'open' | 'read' | 'back' | 'forward' | 'reload' | 'scroll' | 'click' | 'fill' | 'press_key' | 'screenshot' | 'click_coordinates' | 'click_coordinates_batch' | 'check_site_permission' | 'grant_site_permission' | 'resolve_download' | 'youtube_music';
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
