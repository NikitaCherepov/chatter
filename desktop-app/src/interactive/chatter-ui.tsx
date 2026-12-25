export * from './ui-components';
export { MessageList } from './MessageList';
export { VirtualList, type VirtualListProps } from './VirtualList';
export {useRuntimeAction,useRuntimeResource,useTool,useToolResource,useToolCatalog,useClock,useWidget,useProperties,useRegions} from './runtime-sdk';
export type { WidgetProperties, WidgetRegion } from './runtime-sdk';
export {useNotifications} from './notifications-sdk';
export type {ThemeNotification,ThemeNotificationsState} from './notifications-sdk';
export {useTools,useToolWindow,useToolViewport,ToolViewport} from './tool-surfaces-sdk';
export {useWidgets, useWidgetLibrary, WidgetPicker, WidgetViewport} from './widget-surfaces-sdk';
export type {ThemeWidgetInfo, ThemeWidgetProject, ThemeWidgetLibrary} from '../main/appearance-shell-types';
export type {ToolKind,ToolInstance,ThemeToolsState} from './tool-surfaces-sdk';
export * from './settings-integrations-sdk';
export { useChannel, channels } from './channels-sdk';
export type { ChannelSource, ChannelSpec, ChannelInfo } from './channels-sdk';
export {useThemeTools} from './custom-tools-sdk';
export type {ThemeTool} from './custom-tools-sdk';
import React, { useMemo } from 'react';
import type { Components, ExtraProps } from 'react-markdown';
import type { AppearanceShellState } from '../main/appearance-shell-types';
import { messageImageAttachments } from '../renderer/lib/message-media';
import { MessageMarkdown } from '../renderer/components/MessageMarkdown';
import markdownStyles from '../renderer/components/MarkdownRenderer.module.scss?inline';
import componentStyles from './chatter-ui.scss?inline';
import {useChatterState,getChatterSnapshot} from './chatter-state';
import { useImage } from './chat-sdk';
export {useChatterState} from './chatter-state';
export {useSettingsSection,useSettingsApi,useSettingsTask,useSettingsResource,useSettingsAction,useSettingsForm,useSettingsQuery,usePersonaEditor,usePromptEditor,useIntuitionEditor,usePersonas,usePrompts,useChatCreation,usePersonaInstructions,useProfileAvatar} from './settings-sdk';
export {useDice,useComposer,useVoice,useVoiceCall,useActivity,useSdkCapabilities,useSpeech,useSpeechLevel,useModels,useConversation,useMessage,useMessageEditor,useImage,useImageViewer,useDocument,useDocumentPage,useDocumentViewer,useConfirmations,useConfirmation,useChatLibrary,useChatMenu,useFolderMenu,useChatEditor,useFolderEditor} from './chat-sdk';
export type {ChatDiceMode,ChatDiceStatus,ChatMessage,ChatMessageAction,ChatReasoningLevel,ChatDocument,ChatDocumentPage,ChatResult,MessageActionInput,ChatLibraryFilters} from './chat-sdk';
export {useThemeEffects,useThemeAudio,assetSource} from './effects-sdk';
export {useThemeStorage} from './theme-storage-sdk';
export { useRoomSession, type RoomSessionState, type RoomSessionSchema } from './room-session-sdk';
export {useLocalAsset, type LocalAsset, type LocalAssetKind} from './local-asset-sdk';
export {type ThemeAgentSession,type ThemeAgentHistory,type ThemeAgentTurn,useAgentSessions,useAgent,useImageGenerator,useDecision} from './ai-sdk';
export {useChatSettings,useChatRoom,useRoomInvites,useRoomInvitation} from './chat-settings-sdk';
export {useChatInstructions} from './settings-sdk';
export type {SettingsChatPreferences,SettingsChatConfiguration,SettingsChatMemory,SettingsChatRoom,SettingsRoomAgent,SettingsRoomPatch,SettingsRoomAgentPatch} from './chat-settings-sdk';
export type {ThemeAgentOptions,ThemeTextAgentOptions,ThemeImageOptions,ThemeAgentResult,ThemeGeneratedImage,ThemeAiEvent} from './ai-sdk';
export type {ThemeStorageValue,ThemeStorageMeta} from './theme-storage-sdk';

import { Button } from './ui-components';
import { useThemeEffects } from './effects-sdk';
import { SortableRows } from './sortable-host';
import type { SortableListProps } from './SortableRows';
export type { SortableListProps } from './SortableRows';

export function SortableList<T>(props: SortableListProps<T>) {
  const effects = useThemeEffects();
  return <React.Suspense fallback={null}>
    <SortableRows {...props} animate={effects.active} Handle={Button}/>
  </React.Suspense>;
}

const style = document.createElement('style');
style.textContent = markdownStyles + componentStyles;
document.head.append(style);
const api = () => (window as any).chatter;
type Message = AppearanceShellState['messages'][number];
export type ImageTarget = { chatId: number; messageId: number; variantIndex: number; url: string; source: string; alt: string };
export type AttachmentTarget = { chatId: number; messageId: number; variantIndex: number; index: number; url: string; name: string; mimeType: string; sizeBytes: number };
function openImage(messageId: number, url: string, alt: string, onImageClick?: (image: ImageTarget) => void) {
  if (!onImageClick) { api()?.openImage(messageId, url); return; }
  const snapshot = getChatterSnapshot();
  const message = snapshot?.messages.find(message => message.id === messageId);
  const chatId = snapshot?.conversation?.chatId;
  if (!snapshot || !message || chatId == null) return;
  const chatter = api();
  const direct = chatter?.fullImageSource(messageId, url);
  const show = (source: string) => {
    const current = getChatterSnapshot();
    if (!source || current?.scopeId !== snapshot.scopeId || current?.conversation?.chatId !== chatId
      || current.messages.find(item => item.id === messageId)?.variantIndex !== message.variantIndex) return;
    onImageClick({ chatId, messageId, variantIndex: message.variantIndex, url, source, alt });
  };
  if (direct) show(direct);
  else void chatter?.waitForFullImageSource?.(messageId, url).then(show);
}

export function Image({ messageId, url, alt = '', className, style, fullSize = false, onImageClick }: {
  messageId: number; url: string; alt?: string; className?: string; style?: React.CSSProperties;
  fullSize?: boolean; onImageClick?: (image: ImageTarget) => void;
}) {
  const state = useChatterState({ select: s => ({ labels: s.labels }) }), image = useImage(messageId,url,{fullSize});
  if (!image.source) return <span>{alt}</span>;
  if (image.failed) return <button type="button" className="chatter-image-error" onClick={image.retry}>
    {state?.labels.imageLoadFailed || 'Image unavailable'}{alt ? ` — ${alt}` : ''}
  </button>;
  return <img key={image.key} src={image.source} alt={alt} className={className} style={style} loading={fullSize ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
    onError={image.onError} onLoad={image.onLoad} onClick={event => { event.preventDefault(); event.stopPropagation(); openImage(messageId, url, alt, onImageClick); }} />;
}

export function Markdown({ messageId, content, className = '', style, components, onImageClick }: {
  messageId: number; content: string; className?: string; style?: React.CSSProperties; components?: Components;
  onImageClick?: (image: ImageTarget) => void;
}) {
  const state = useChatterState({ select: s => ({ labels: s.labels, dark: s.dark }) });
  const defaults = useMemo<Components>(() => ({
    img: ({ src, alt }) => <Image messageId={messageId} url={src ?? ''} alt={alt} onImageClick={onImageClick}/>,
    a: ({ href, children, node }) => <a href={href} className="chatter-message-link"
      onClick={event => { event.preventDefault(); const image = node?.children.some(child => child.type === 'element' && child.tagName === 'img');
        if (href) image ? openImage(messageId, href, '', onImageClick) : api()?.openLink(messageId, href); }}>{children}</a>,
    code: ({ children, className, node }: React.ComponentProps<'code'> & ExtraProps) => {
      const props = node?.properties ?? {}, source = typeof props['data-code-source'] === 'string' ? props['data-code-source'] : '';
      if (props['data-code-block'] !== 'yes') return <code className={className}>{children}</code>;
      const language = /language-([\w-]+)/.exec(className ?? '')?.[1] ?? 'text';
      return <div className="chatter-code" data-code-language={language}><header><span>{language}</span>
        <button type="button" onClick={() => api()?.copyText(messageId, source)}>{state?.labels.copy || 'Copy'}</button></header>
        <pre><code className={className}>{children}</code></pre></div>;
    },
    ...components,
  }), [messageId, components, state?.labels.copy, onImageClick]);
  const tokens = { '--appearance-message-size': '1em', '--appearance-line-height': 'inherit', ...style } as React.CSSProperties;
  return <div className={'chatter-markdown ' + className} style={tokens} data-theme={state?.dark ? 'dark' : 'light'}>
    <MessageMarkdown content={content} components={defaults}/>
  </div>;
}

export function MessageImages({ message, className = '', onImageClick }: { message: Pick<Message,'id'|'images'> & Partial<Pick<Message,'role'|'content'>>; className?: string; onImageClick?: (image: ImageTarget) => void }) {
  const state = useChatterState({ select: s => ({ labels: s.labels }) });
  const images = useMemo(() => messageImageAttachments(message.images ?? [], message.role, message.content),
    [message.images, message.role, message.content]);
  return <div className={'chatter-message-images ' + className}>{images.map((image, index) =>
    <figure key={image.url + index}><Image messageId={message.id} url={image.url} alt={state?.labels.image || 'Image'} onImageClick={onImageClick}/>
      <button type="button" onClick={() => api()?.downloadImage(message.id, image.url)}>{state?.labels.download || 'Download'}</button>
    </figure>)}</div>;
}

export function Attachments({ message, className = '', onAttachmentClick }: { message: Pick<Message,'id'|'variantIndex'|'attachments'>; className?: string; onAttachmentClick?: (file: AttachmentTarget) => void }) {
  const state = useChatterState({ select: s => ({ conversation: s.conversation, labels: s.labels }) });
  return <div className={'chatter-attachments ' + className}>{(message.attachments ?? []).map((file, index) =>
    <div className="chatter-attachment" key={file.url + index}><button type="button" onClick={() => {
      if (onAttachmentClick && state?.conversation?.chatId != null) onAttachmentClick({ chatId: state.conversation?.chatId,
        messageId: message.id, variantIndex: message.variantIndex, index, ...file });
      else api()?.openAttachment(message.id, index);
    }}>
      <span>{file.name}</span><small>{file.mimeType} · {file.sizeBytes.toLocaleString()} B</small></button>
      <button type="button" onClick={() => api()?.downloadAttachment(message.id, index)}>{state?.labels.download || 'Download'}</button>
    </div>)}</div>;
}
