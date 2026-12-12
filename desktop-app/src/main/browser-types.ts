export type BrowserState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  visible: boolean;
};

export type BrowserTabsState = BrowserState & {
  activeTabId: number;
  tabs: (BrowserState & { id: number })[];
};

export type BrowserControlPayload = {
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
