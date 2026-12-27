import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { generateUtility } from '../lib/utility-ai';
import { Icon } from './Icon';
import {
  SETTINGS_GROUPS,
  settingsSectionHelp,
  desktopSettingsFieldEntries,
  settingsSectionKey,
  type SettingsSearchResult,
  type SettingsSection,
} from '../lib/settings-navigation';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ReaderChatDock } from './newspaper/ReaderChatDock';
import reader from './newspaper/Newspaper.module.scss';
import s from './SettingsAssistant.module.scss';

const MAX_TEXT = 4000;

type Target = { section: string; key?: string };
type Message = { role: 'user' | 'assistant'; text: string; target?: Target };
type Props = {
  section: SettingsSection;
  isAdmin: boolean;
  onSelect: (section: SettingsSection, result?: SettingsSearchResult) => void;
};

export function SettingsAssistant({ section, isAdmin, onSelect }: Props) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState('');
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const restoreFocus = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const catalog = useMemo(() => {
    if (!open) return;
    const sections = SETTINGS_GROUPS.flatMap(group => group.sections)
      .filter(id => id !== 'admin' || isAdmin)
      .map(id => ({
        id, title: t(settingsSectionKey(id)),
        detail: id === 'chatLayout' ? [
          [t('settings.navigation.groups.application'), t('chatLayout.title'), t('chatLayout.configure')].join(' → '),
          t('chatLayout.livePreview'), t('chatLayout.saveApply'),
        ].join(' · ') : settingsSectionHelp(id, t),
      }));
    const entries = desktopSettingsFieldEntries(window.electronAPI?.platform === 'win32')
      .filter(entry => sections.some(({ id }) => id === entry.section))
      .map(({ section, key, relatedKeys = [], relatedText = [] }) => {
        const detail = relatedKeys.map(relatedKey => t(relatedKey))
          .filter((copy, index) => copy !== relatedKeys[index] && !copy.includes('{{'))
          .concat(relatedText).join(' · ').slice(0, 500);
        return { section, key, title: t(key), detail: detail || undefined };
      })
      .filter(({ title, key }) => title && title !== key && !title.includes('{{'))
      .slice(0, 1000);
    return { sections, entries };
  }, [open, isAdmin, t, i18n.resolvedLanguage]);

  function resolveTarget(target: Target | undefined) {
    if (!target || !catalog) return;
    const destination = catalog.sections.find(({ id }) => id === target.section);
    if (!destination) return;
    if (target.key === undefined || target.key === settingsSectionKey(destination.id)) {
      return { section: destination.id, title: destination.title, result: {
        section: destination.id, key: settingsSectionKey(destination.id), title: destination.title, sectionTitle: destination.title,
      } };
    }
    const entry = catalog.entries.find(({ section, key }) => section === destination.id && key === target.key);
    if (!entry) return;
    return {
      section: destination.id,
      title: entry.title,
      result: { section: destination.id, key: entry.key, title: entry.title, sectionTitle: destination.title },
    };
  }
  const navigation = useRef({ resolveTarget, onSelect });
  navigation.current = { resolveTarget, onSelect };

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, messages, busy, streaming, failed]);

  function closePanel() {
    stop();
    setOpen(false);
    restoreFocus.current = true;
  }

  function showTarget(target: Target | undefined) {
    const resolved = navigation.current.resolveTarget(target);
    if (!resolved) return;
    navigation.current.onSelect(resolved.section, resolved.result);
    if (window.matchMedia('(max-width: 960px)').matches) closePanel();
  }

  function stop(keepPartial = false) {
    if (keepPartial && request.current && streaming.trim()) {
      setMessages(previous => [...previous.slice(-58), { role: 'user', text: draft.trim() },
        { role: 'assistant', text: streaming.trim() }]);
      setDraft('');
    }
    request.current?.abort();
    request.current = null;
    setStreaming('');
    setBusy(false);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || request.current || !catalog) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    const question: Message = { role: 'user', text };
    try {
      const response = await generateUtility<{ text: string; target?: Target }>('/api/v1/settings/assistant', {
        messages: [...messages, question].slice(-12).map(({ role, text }) => ({ role, text: text.slice(0, MAX_TEXT) })),
        current: section,
        ...catalog,
      }, {
        signal: controller.signal,
        scopeCurrent: () => !controller.signal.aborted,
        onProgress: event => {
          if (event.type === 'text' && !controller.signal.aborted) setStreaming(current => current + event.text);
        },
      });
      if (controller.signal.aborted) return;
      if (typeof response?.text !== 'string' || !response.text.trim()) throw new Error('Empty settings assistant reply');
      const target = navigation.current.resolveTarget(response.target) ? response.target : undefined;
      setMessages(previous => [...previous.slice(-58), question, { role: 'assistant', text: response.text.trim(), target }]);
      setDraft('');
      showTarget(target);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setStreaming('');
        setBusy(false);
      }
    }
  }

  const title = t('settings.assistant.title');
  const prompt = t('settings.assistant.prompt');
  return (
    <div className={s.assistant}>
      <ReaderChatDock open={open} onOpen={() => setOpen(true)} onClose={closePanel}
        skin="settings" label={title} handle={<Icon name="chat" size={19} />}
        caption={t('settings.assistant.short')} title={t(settingsSectionKey(section))}
        handleRef={element => {
          if (element && restoreFocus.current) {
            element.focus({ preventScroll: true });
            restoreFocus.current = false;
          }
        }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            closePanel();
          }
        }}>
        <div className={reader.readerChatMessages} ref={log} role="log" aria-label={title} tabIndex={0}>
          {!messages.length && !busy && <div data-role="assistant">{t('settings.assistant.hint')}</div>}
          {messages.map((message, index) => {
            const target = resolveTarget(message.target);
            return (
              <div key={index} data-role={message.role}>
                {message.role === 'assistant'
                  ? <MarkdownRenderer content={message.text} className={reader.readerMarkdown} />
                  : message.text}
                {target && <button type="button" className={s.assistant__target} onClick={() => showTarget(message.target)}>
                  {t('settings.assistant.showTarget', { target: target.title })}
                </button>}
              </div>
            );
          })}
          {busy && <>
            <div data-role="user">{draft.trim()}</div>
            {streaming
              ? <div data-role="assistant"><MarkdownRenderer content={streaming} className={reader.readerMarkdown} /></div>
              : <div role="status" data-streaming="pending">{t('settings.assistant.waiting')}</div>}
          </>}
          {failed && <div role="alert">{t('settings.assistant.failed')}</div>}
        </div>
        <div className={reader.readerChatComposer}>
          <form onSubmit={send}>
            <textarea autoFocus aria-label={prompt} placeholder={prompt} value={busy ? '' : draft}
              rows={3} maxLength={MAX_TEXT} readOnly={busy}
              onChange={event => setDraft(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            {busy
              ? <button key="stop" type="button" onClick={() => stop(true)}>{t('settings.assistant.stop')}</button>
              : <button type="submit" disabled={!draft.trim()}>{t('common.send')}</button>}
          </form>
        </div>
      </ReaderChatDock>
    </div>
  );
}
