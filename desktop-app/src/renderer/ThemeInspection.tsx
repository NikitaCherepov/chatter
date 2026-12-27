import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { ThemeInspection } from '../main/theme-inspection-preload';
import { createEffectActions, NativeEffectActions } from './lib/native-effect-actions';
import { nativeSettingsTarget, settingsCatalog } from './lib/settings-catalog';
import { settingsSectionKey, type SettingsSection } from './lib/settings-navigation';
import { SettingsFrame } from './components/SettingsFrame';
import { AccountPreferences } from './components/AccountPreferences';
import accountStyles from './components/AccountSettings.module.scss';
import settingsStyles from './components/SettingsModal.module.scss';
import { useThemeToolSurfaces } from './lib/theme-tool-surfaces';
import { QueryProvider } from './lib/QueryProvider';
import { Icon } from './components/Icon';
import { DEFAULT_CHAT_LAYOUT, CHAT_LAYOUT_SIDEBAR_WIDTH } from './lib/chat-layout-schema';
import { MessageItem } from './components/ChatMessageItem';
import { ChatContextUsage, ChatModelControls } from './components/ChatModelControls';
import { ChatVideoWallpaper } from './components/VideoWallpaper';
import { useChatDraft } from './lib/desktop-chat-view';
import { WallpaperSample } from './components/WallpaperSample';
import { previewAppearance } from './lib/appearance-runtime';
import type { AppearanceShellState } from '../main/appearance-shell-types';
import { setThemePreference } from './lib/theme';
import { demoChat, thumbnailDemoState } from '../main/theme-thumbnail-demo';
import s from './pages/ChatPage.module.scss';
import './ThemeInspection.scss';

declare global {
  interface Window {
    themeInspection: ThemeInspection;
  }
}

export async function themeInspection() {
  const { AuthProvider } = await import('./lib/auth');
  const { profile, dark } = await window.themeInspection.read();
  setThemePreference(dark ? 'dark' : 'light');
  if (profile.wallpaper) return <WallpaperSample profile={profile} inspection />;
  previewAppearance(profile);
  const seed = thumbnailDemoState(profile, dark ? 'dark' : 'light');
  return <QueryProvider><AuthProvider><DemoChat seed={seed} effects={!!profile.effectSource} /></AuthProvider></QueryProvider>;
}

const noop = () => {};
const demoContext = {
  messages_tokens: 3000, reasoning_tokens: 32, archived_tokens: 0, active_messages: 4, archived_messages: 0,
  system_prompt_tokens: 1000, current_context_tokens: 4000, context_summary: null,
  latest_prompt_tokens: 4000, latest_completion_tokens: 80, latest_total_tokens: 4080,
  latest_cache_hit_tokens: 3000, latest_cache_miss_tokens: 1000, latest_reasoning_tokens: 32, latest_model_name: null,
};

function InspectionEffects({ seed, chatId, onSettings, children }: React.PropsWithChildren<{
  seed: AppearanceShellState; chatId: number; onSettings: (section: SettingsSection | null) => void;
}>) {
  const { t } = useTranslation();
  const scope = seed.scopeId ?? 'inspection';
  const { state: tools } = useThemeToolSurfaces(scope, chatId, false, t);
  const settings = useMemo(() => ({
    ...settingsCatalog(t, false), query: '', results: [], hasMoreResults: false, editor: null,
  }), [t]);
  const [actions] = useState(() => createEffectActions(scope, action => {
    window.themeInspection.action(action);
    if (action.type !== 'openSettings') return;
    const target = nativeSettingsTarget(action.sectionId ?? 'account', action.target, false, t);
    if (target) onSettings(target.section);
  }, seed, () => {
    window.themeInspection.action({ type: 'closeSettings' });
    onSettings(null);
  }, window.themeInspection));
  useLayoutEffect(() => {
    actions.update({ ...seed, settings, tools, view: 'conversation', activeChatId: chatId,
      conversation: { viewId: 'main', chatId }, sending: true, generation: 'content' });
  }, [actions, seed, settings, tools, chatId]);
  return <NativeEffectActions.Provider value={actions}>{children}</NativeEffectActions.Provider>;
}

// One real form for all destinations. Edits live only in this inspection session.
const example = { name: 'Alex', timezone: '0', messageTime: true };
function SamplePanel({ section, saved, update }: {
  section: SettingsSection;
  saved: typeof example;
  update: (next: typeof example) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(saved.name);
  const [timezone, setTimezone] = useState(saved.timezone);
  return <div className={settingsStyles.panel + ' ' + accountStyles.accountPanel}>
    <div className={settingsStyles.panelTitle}>
      {t(settingsSectionKey(section))}
      <span className={settingsStyles.planBadge}>DEMO</span>
    </div>
    <AccountPreferences
      name={{ value: name, saved: saved.name, onChange: setName, onSave: () => {
        if (name.trim()) update({ ...saved, name: name.trim() });
      } }}
      timezone={{ value: timezone, confirmed: true, onChange: setTimezone, onSave: () => update({ ...saved, timezone }) }}
      messageTime={{ checked: saved.messageTime, onToggle: () => update({ ...saved, messageTime: !saved.messageTime }) }}
    />
  </div>;
}

export function DemoChat({ seed, effects, widgetPreview }: { seed: AppearanceShellState; effects: boolean; widgetPreview?: boolean }) {
  const { t } = useTranslation();
  const [section, setSection] = useState<SettingsSection | null>(null);
  const [saved, update] = useState(example);
  const editingDraft = useChatDraft();
  const [open, setOpen] = useState(true);
  const [active, select] = useState(0);
  const chatId = seed.chats[active].id;
  const [text, setText] = useState('');
  const [sent, send] = useState('');
  useEffect(() => {
    if (!widgetPreview) void document.fonts.ready.then(() => requestAnimationFrame(() => window.themeInspection.ready()));
  }, [widgetPreview]);
  const row = (id: number, content: string, user = false, streaming = false) => (
    <MessageItem key={id} msg={{ id, role: user ? 'user' : 'assistant', content, created_at: 1700000000 - id * 60,
      ...(streaming && { reasoning_content: 'I’ll group the tasks by **priority** and leave time for breaks.',
        reasoning_tokens: 32, tool_calls: [{ id: 'demo', name: 'read_file', arguments: { path: 'plan.md' }, result_preview: 'Weekly priorities' }] }) }}
      isOwnUser={user} isLastAssistant={false} showAvatar={!widgetPreview} isLiveAvatar={false} avatarState={null} chatId={null}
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
  const chat = <div data-chat-view="inspection" data-widget-preview={widgetPreview} data-layout-messages={DEFAULT_CHAT_LAYOUT.messages}
    data-layout-column={DEFAULT_CHAT_LAYOUT.column} data-layout-density={DEFAULT_CHAT_LAYOUT.chatList} className={s.layout + ' theme-inspection'}>
    <aside className={s.sidebar} style={{ width: CHAT_LAYOUT_SIDEBAR_WIDTH.default }} data-appearance-part="sidebar">
      <strong data-appearance-part="sidebar-title">Chatter</strong>
      <button className={s.sidebarNewChat} data-appearance-part="new-chat" onClick={() => { select(0); send(''); setText(''); }}>
        <Icon name="plus" size={14} /><span>New chat</span>
      </button>
      {seed.chats.map(({ id, title }, i) => <button key={id} className={s.chatItem + (active === i ? ' ' + s.chatItemActive : '')}
        data-appearance-part="chat-item" data-appearance-active={active === i || undefined} onClick={() => select(i)}>
        <span className={s.chatItemTitle} data-appearance-part="chat-title">{title}</span>
        <span className={s.chatItemTime} data-appearance-part="chat-time">10:0{i}</span>
      </button>)}
    </aside>
    <ChatVideoWallpaper overlay="WindowOverlay" />
    <main className={s.main} data-chat-pane="inspection">
      <header className={s.chatTopBar} data-appearance-part="chat-header">
        <strong className={s.chatTitle} data-appearance-part="header-title">{seed.chats[active].title}</strong>
        <ChatModelControls chatId={null} scoped={false} inherited={false} inheritedLabel="" reasoningInherited={false}
          selectedName={undefined} preferredModel={null} modelsCatalog={[]} automaticSupportsVision={false} disabled
          showTokens={false} defaultLevel={null} availableLevels={[null]} levelLabels={{}} reasoningLevel={null}
          selectPreferredModel={async () => {}} selectReasoningLevel={async () => {}} />
        <div className={s.chatTopActions}>
          <ChatContextUsage contextTokens={demoContext} locale="en" />
          <button type="button" className={s.iconBtn} data-appearance-part="settings-button" data-effect-target="settings"
            aria-label={t('settings.title')} title={t('settings.title')} onClick={() => setSection('account')}>
            <Icon name="settings" size={17} />
          </button>
        </div>
      </header>
      <div className={s.messageViewport}>
        <ChatVideoWallpaper chatId={chatId} />
        <div data-chat-messages className={s.messages}><div className={s.messagesContent}>
          <div data-effect-content="" aria-hidden="true" inert />
          {row(-1, demoChat.question, true)}
          {row(-2, widgetPreview ? demoChat.reply : demoChat.reply + ' [View plan](https://example.com/plan)')}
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
    <AnimatePresence>
      {section && <SettingsFrame key="settings-modal" section={section} isAdmin={false} caption={t('appearance.preview')}
        onSelect={setSection} onClose={() => setSection(null)}
        panel={<SamplePanel key={section} section={section} saved={saved} update={update} />} />}
    </AnimatePresence>
  </div>;
  return effects ? <InspectionEffects seed={seed} chatId={chatId} onSettings={setSection}>{chat}</InspectionEffects> : chat;
}

