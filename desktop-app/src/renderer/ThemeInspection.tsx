import React, { useEffect, useState } from 'react';
import { AuthProvider } from './lib/auth';
import { QueryProvider } from './lib/QueryProvider';
import { Icon } from './components/Icon';
import { DEFAULT_CHAT_LAYOUT, CHAT_LAYOUT_SIDEBAR_WIDTH } from './lib/chat-layout-schema';
import { MessageItem } from './components/ChatMessageItem';
import { ChatContextUsage, ChatModelControls } from './components/ChatModelControls';
import { ChatVideoWallpaper } from './components/VideoWallpaper';
import { useChatDraft } from './lib/desktop-chat-view';
import { previewAppearance } from './lib/appearance-runtime';
import type { AppearanceProfile } from './lib/appearance-schema';
import { setThemePreference } from './lib/theme';
import { demoChat } from '../main/theme-thumbnail-demo';
import s from './pages/ChatPage.module.scss';
import './ThemeInspection.scss';

declare global {
  interface Window {
    themeInspection: { read(): Promise<{ profile: AppearanceProfile; dark: boolean }>; ready(): void };
  }
}

export async function themeInspection() {
  const { profile, dark } = await window.themeInspection.read();
  setThemePreference(dark ? 'dark' : 'light');
  previewAppearance(profile);
  return <QueryProvider><AuthProvider><DemoChat /></AuthProvider></QueryProvider>;
}

const noop = () => {};
const demoContext = {
  messages_tokens: 3000, reasoning_tokens: 32, archived_tokens: 0, active_messages: 4, archived_messages: 0,
  system_prompt_tokens: 1000, current_context_tokens: 4000, context_summary: null,
  latest_prompt_tokens: 4000, latest_completion_tokens: 80, latest_total_tokens: 4080,
  latest_cache_hit_tokens: 3000, latest_cache_miss_tokens: 1000, latest_reasoning_tokens: 32, latest_model_name: null,
};

function DemoChat() {
  const editingDraft = useChatDraft();
  const [open, setOpen] = useState(true);
  const [active, select] = useState(0);
  const [text, setText] = useState('');
  const [sent, send] = useState('');
  useEffect(() => {
    void document.fonts.ready.then(() => requestAnimationFrame(() => window.themeInspection.ready()));
  }, []);
  const row = (id: number, content: string, user = false, streaming = false) => (
    <MessageItem key={id} msg={{ id, role: user ? 'user' : 'assistant', content, created_at: 1700000000 - id * 60,
      ...(streaming && { reasoning_content: 'I’ll group the tasks by **priority** and leave time for breaks.',
        reasoning_tokens: 32, tool_calls: [{ id: 'demo', name: 'read_file', arguments: { path: 'plan.md' }, result_preview: 'Weekly priorities' }] }) }}
      isOwnUser={user} isLastAssistant={false} isLiveAvatar={false} avatarState={null} chatId={null}
      canRegenerate={false} isTtsPlaying={false} isReasoningOpen={open} isToolCallsOpen={false}
      isGenerating={streaming} isRegenHintOpen={false} isEditing={false} isRegenerating={false}
      searchHighlightQuery="" streamingState={streaming ? 'content' : 'done'} editingDraft={editingDraft}
      sending={streaming} showTokens variantSwitching={false} resolveImageUrl={() => ''}
      onToggleReasoning={() => setOpen(v => !v)} onSetMessages={noop} onMessageLink={noop}
      onSetViewerImageSrc={noop} onOpenAttachment={noop} onDownloadImage={noop} onToggleToolCalls={noop}
      onRegenerate={noop} onCopyMessage={noop} onOpenRegenHint={noop} onCloseRegenHint={noop}
      onRegenerateWithHint={noop} onActivateVariant={noop} onMsgKebabClick={noop} onSaveEdit={noop}
      onCancelEdit={noop} onDeleteAttachment={noop} onDeleteImage={noop} />
  );
  return <div data-chat-view="inspection" data-layout-messages={DEFAULT_CHAT_LAYOUT.messages}
    data-layout-column={DEFAULT_CHAT_LAYOUT.column} data-layout-density={DEFAULT_CHAT_LAYOUT.chatList} className={s.layout + ' theme-inspection'}>
    <aside className={s.sidebar} style={{ width: CHAT_LAYOUT_SIDEBAR_WIDTH.default }} data-appearance-part="sidebar">
      <strong data-appearance-part="sidebar-title">Chatter</strong>
      <button className={s.sidebarNewChat} data-appearance-part="new-chat" onClick={() => { select(0); send(''); setText(''); }}>
        <Icon name="plus" size={14} /><span>New chat</span>
      </button>
      {demoChat.titles.map((title, i) => <button key={title} className={s.chatItem + (active === i ? ' ' + s.chatItemActive : '')}
        data-appearance-part="chat-item" data-appearance-active={active === i || undefined} onClick={() => select(i)}>
        <span className={s.chatItemTitle} data-appearance-part="chat-title">{title}</span>
        <span className={s.chatItemTime} data-appearance-part="chat-time">10:0{i}</span>
      </button>)}
    </aside>
    <ChatVideoWallpaper overlay="WindowOverlay" />
    <main className={s.main}>
      <header className={s.chatTopBar} data-appearance-part="chat-header">
        <strong className={s.chatTitle} data-appearance-part="header-title">{demoChat.titles[active]}</strong>
        <ChatModelControls chatId={null} scoped={false} inherited={false} inheritedLabel="" reasoningInherited={false}
          selectedName={undefined} preferredModel={null} modelsCatalog={[]} automaticSupportsVision={false} disabled
          showTokens={false} defaultLevel={null} availableLevels={[null]} levelLabels={{}} reasoningLevel={null}
          selectPreferredModel={async () => {}} selectReasoningLevel={async () => {}} />
        <div className={s.chatTopActions}><ChatContextUsage contextTokens={demoContext} locale="en" /></div>
      </header>
      <div className={s.messageViewport}>
        <ChatVideoWallpaper />
        <div data-chat-messages className={s.messages}><div className={s.messagesContent}>
          <div data-effect-content="" aria-hidden="true" inert />
          {row(-1, demoChat.question, true)}
          {row(-2, demoChat.reply + ' [View plan](https://example.com/plan)')}
          {sent && row(-4, sent, true)}
          {row(-3, 'First, let’s make a **short list** of your most important tasks…', false, true)}
        </div></div>
      </div>
      <form className={s.composerWrap} onSubmit={e => { e.preventDefault(); if (text.trim()) { send(text); setText(''); } }}>
        <div className={s.composerWithConfirmations} data-appearance-part="composer">
          <input data-appearance-part="composer-input" value={text} placeholder={demoChat.placeholder} onChange={e => setText(e.target.value)} />
          <button data-appearance-part="send-button" disabled={!text.trim()} aria-label="Send">↑</button>
        </div>
      </form>
    </main>
  </div>;
}

