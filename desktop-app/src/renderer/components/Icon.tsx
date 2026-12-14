import React from 'react';

const PATHS = {
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18 M12 11v5 M12 8h.01',
  idea: 'M9 17c0-3-4-4-4-8a7 7 0 0 1 14 0c0 4-4 5-4 8H9z M10 21h4',
  warning: 'M11 4a1.2 1.2 0 0 1 2 0l9 15a1 1 0 0 1-1 1.5H3A1 1 0 0 1 2 19z M12 10v4 M12 17h.01',
  expand: 'M4 10V4h6 M14 4h6v6 M4 14v6h6 M14 20h6v-6',
  restart: 'M4 4v6h6 M4 10a8.5 8.5 0 1 1 .7 6',
  stop: 'M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  next: 'm9 6 6 6-6 6',
  back: 'm15 6-6 6 6 6',
  survey: 'M9 5H5v16h14V5h-4 M9 3h6v4H9z M9 12h6 M9 16h4',
  wrap: 'M3 6h18 M3 11h14a3 3 0 0 1 0 6h-5m3-3-3 3 3 3 M3 17h4',
  voice: 'M3 10v4 M7 6v12 M12 2v20 M17 6v12 M21 10v4',
  play: 'M7 4l13 8L7 20z',
  pause: 'M8 5v14 M16 5v14',
  volume: 'M11 4 5 9H2v6h3l6 5z M15 8a6 6 0 0 1 0 8 M18 5a10 10 0 0 1 0 14',
  volumeOff: 'M11 4 5 9H2v6h3l6 5z M16 9l6 6m0-6-6 6',
  upload: 'M12 16V3m-5 5 5-5 5 5 M4 16v4h16v-4',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4 M9 22h6',
  micOff: 'm3 3 18 18 M9 9v3a3 3 0 0 0 4 3 M10 3a3 3 0 0 1 5 2v5 M5 11a7 7 0 0 0 12 5 M19 11v1 M12 18v4 M9 22h6',
  hangUp: 'M3 11c5-5 13-5 18 0 1 1 1 2 0 3l-2 2-4-2v-3a13 13 0 0 0-6 0v3l-4 2-2-2c-1-1-1-2 0-3z',
  queue: 'M3 6h16 M3 12h12 M3 18h8 M18 14v8 M14 18h8',
  sendNow: 'M4 19v-5a4 4 0 0 1 4-4h12 M14 4l6 6-6 6',
  edit: 'm14 5 5 5 M4 20l5-1L21 7a2 2 0 0 0-5-5L4 15z',
  copy: 'M8 8h12v13H8z M15 5V3H4v13h1',
  download: 'M12 3v12m-5-5 5 5 5-5 M4 16v4h16v-4',
  trash: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  check: 'm4 12 5 5L20 6',
  close: 'm6 6 12 12 M18 6 6 18',
  mail: 'M3 4h18v16H3z M3 5l9 7 9-7',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2',
  database: 'M20 5c0 2-4 3-8 3S4 7 4 5s4-3 8-3 8 1 8 3z M4 5v14c0 2 4 3 8 3s8-1 8-3V5 M4 12c0 2 4 3 8 3s8-1 8-3',
  monitor: 'M3 3h18v13H3z M8 21h8 M12 16v5',
  lock: 'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3',
  avatar: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M7 8v2 M17 8v2 M8 15c2 2 6 2 8 0',
  agent: 'M8 8h8v8H8z M12 3v5 M3 12h5 M16 12h5 M12 16v5 M10 3h4 M3 10v4 M21 10v4 M10 21h4',
  search: 'M20 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M17 17l5 5',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  file: 'M7 3h8l4 4v14H5V3h2 M14 3v5h5 M8 13h8m-3-3 3 3-3 3',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  code: 'm8 6-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  terminal: 'M3 4h18v16H3z M7 8l4 4-4 4 M13 16h4',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18',
  pointer: 'm4 3 7 18 3-7 7-3L4 3z M14 14l6 6',
  text: 'M4 5h16 M12 5v14 M8 19h8 M4 5v3 M20 5v3',
  server: 'M3 3h18v7H3z M3 14h18v7H3z M7 6.5h.01 M7 17.5h.01 M11 6.5h6 M11 17.5h6',
  key: 'M14 9a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12.5 12.5 21 21 M17 17l3-3 M19 19l3-3',
  book: 'M12 5c-3-2-6-2-10-1v16c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1z M12 5v16',
  calendar: 'M3 5h18v16H3z M7 2v6 M17 2v6 M3 11h18',
} as const;

/** Resolve server-supplied icon names locally; unknown names use the agent icon. */
export function Icon({ name, size = 18, className }: { name?: string | null; size?: number; className?: string }) {
  const path = name && Object.prototype.hasOwnProperty.call(PATHS, name) ? PATHS[name as keyof typeof PATHS] : PATHS.agent;
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}
