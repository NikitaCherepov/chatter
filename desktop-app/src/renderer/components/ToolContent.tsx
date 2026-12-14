import React from 'react';
import { lazyView, preloadOnIntent } from './LazyView';

const tools = {
  browser: lazyView(() => import('./BrowserTool').then(m => m.BrowserTool)),
  documents: lazyView(() => import('./DocumentsTool').then(m => m.DocumentsTool)),
  gallery: lazyView(() => import('./GalleryTool').then(m => m.GalleryTool)),
  map: lazyView(() => import('./MapTool').then(m => m.MapTool)),
  notebook: lazyView(() => import('./NotebookTool').then(m => m.NotebookTool)),
  tasks: lazyView(() => import('./TasksTool').then(m => m.TasksTool)),
  transcription: lazyView(() => import('./TranscriptionTool').then(m => m.TranscriptionTool)),
  'json-extractor': lazyView(() => import('./JsonExtractorTool').then(m => m.JsonExtractorTool)),
  newspapers: lazyView(() => import('./newspaper').then(m => m.NewspaperTool)),
  'youtube-music': lazyView(() => import('./YouTubeMusicTool').then(m => m.YouTubeMusicTool)),
};

function getTool(toolId: string) {
  return Object.hasOwn(tools, toolId) ? tools[toolId as keyof typeof tools] : undefined;
}

export const toolIntent = (toolId: string) => preloadOnIntent(getTool(toolId)?.preload);

type Props = {
  toolId: string;
  contentMax: number;
  activeChatId?: number | null;
  onImageClick?: (src: string, messageId?: number, url?: string) => void;
  onChatSelect?: (chatId: number) => void;
};

export function ToolContent({ toolId, contentMax, activeChatId, onImageClick, onChatSelect }: Props) {
  const Tool = getTool(toolId);
  return Tool ? <Tool contentMax={contentMax} chatId={activeChatId ?? null}
    onImageClick={onImageClick} onChatSelect={onChatSelect} /> : null;
}
