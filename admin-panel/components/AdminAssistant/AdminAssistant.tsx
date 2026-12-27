import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminMarkdown } from '../AdminMarkdown';
import { api, ApiError } from '../../lib/api';
import type { Settings } from '../../lib/types';
import type { AdminSection } from '../AdminShell/AdminShell';
import { Icon } from '../icons/icons';
import { Select } from '../ui/Select/Select';
import { Textarea } from '../ui/Textarea/Textarea';
import { assistantCards, planModelChanges, type AssistantChange, type AssistantKey } from './modelChanges';
import { fieldDocs, fieldLabel, fieldValue, revealField } from './fields';
import styles from './AdminAssistant.module.css';

type Section = { id: AdminSection; title: string; detail?: string };
type Message = { role: 'assistant' | 'user'; text: string };
type Options = { models: { id: string; name: string }[]; keys: AssistantKey[]; providers?: Record<string, string> };
type Reply = { text: string; target?: { section: string; key?: string; ref?: number }; changes?: AssistantChange[] };
type Proposal = {
  changes: AssistantChange[];
  preview: NonNullable<ReturnType<typeof planModelChanges>>;
};
type Props = {
  section: AdminSection;
  selectedUserId: number | null;
  selectedUsage?: { from: string; to: string };
  sections: Section[];
  settings: Settings;
  saving: boolean;
  triggerClassName: string;
  onNavigate: (section: AdminSection) => void;
  onInsert: (update: (current: Settings) => Settings) => void;
};

const endpoint = '/api/assistant';
const maxMessage = 4000;

function assistantError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'sessionExpired';
    if (error.message === 'assistant_model_unavailable') return 'unavailable';
    if (error.message === 'assistant_invalid_request') return 'invalidRequest';
    if (error.message === 'assistant_timeout') return 'timeout';
  }
  return 'failed';
}

export function AdminAssistant({ section, selectedUserId, selectedUsage, sections, settings, saving, triggerClassName, onNavigate, onInsert }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Options>();
  const [attempt, setAttempt] = useState(0);
  const [optionsError, setOptionsError] = useState(false);
  const [modelId, setModelId] = useState('auto');
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingText, setPendingText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fieldLink, setFieldLink] = useState<{ section: string; key: string; card?: { group: string; id: string } }>();
  const [proposal, setProposal] = useState<Proposal>();
  const [checking, setChecking] = useState(false);
  const reveal = useRef<() => void>();
  useEffect(() => () => reveal.current?.(), []);
  const trigger = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const replyRequest = useRef<AbortController>();
  const insertRequest = useRef<AbortController>();
  const latest = useRef({ settings, saving, section, onNavigate, onInsert });
  latest.current = { settings, saving, section, onNavigate, onInsert };

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setOptionsError(false);
    api<Options>(endpoint, { signal: request.signal })
      .then(result => {
        if (request.signal.aborted) return;
        if (!Array.isArray(result.models) || !Array.isArray(result.keys)) throw new Error('invalid_options');
        setOptions(result);
        setModelId(current => result.models.some(model => model.id === current) ? current : result.models[0]?.id ?? '');
      })
      .catch(() => {
        if (!request.signal.aborted) setOptionsError(true);
      });
    return () => request.abort();
  }, [open, attempt]);

  useEffect(() => () => {
    replyRequest.current?.abort();
    insertRequest.current?.abort();
  }, []);

  useEffect(() => {
    const view = transcript.current;
    if (!open || !view) return;
    const answer = !pendingText && !notice && !error && view.querySelector<HTMLElement>('[data-role="assistant"]:last-child');
    if (answer && answer.offsetHeight > view.clientHeight) answer.scrollIntoView({ block: 'start' });
    else view.scrollTop = view.scrollHeight;
  }, [open, messages, pendingText, proposal, notice, error]);

  function closePanel() {
    setOpen(false);
    trigger.current?.focus();
  }

  function cancelReply() {
    replyRequest.current?.abort();
    replyRequest.current = undefined;
    setPendingText('');
    setNotice(t('assistant.cancelled'));
    composer.current?.focus();
  }

  const configured = Boolean(options?.models.some(model => model.id === modelId));
  const livePreview = proposal && planModelChanges(settings, proposal.changes, options?.keys ?? [], undefined, options?.providers);
  const stale = Boolean(proposal && livePreview?.signature !== proposal.preview.signature);

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !configured || replyRequest.current || insertRequest.current) return;
    const request = new AbortController();
    replyRequest.current = request;
    setPendingText(text);
    setNotice('');
    setFieldLink(undefined);
    setError('');
    const userMessage: Message = { role: 'user', text };
    const context = [...messages, userMessage].slice(-12)
      .map(message => ({ ...message, text: message.text.slice(0, maxMessage) }));

    try {
      const cards = assistantCards(settings, options?.providers);
      const reply = await api<Reply>(endpoint, {
        method: 'POST',
        signal: request.signal,
        body: JSON.stringify({
          modelId,
          messages: context,
          current: section,
          selectedUserId: section === 'users' ? selectedUserId : undefined,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          selectedUsage: section === 'users' && selectedUserId && selectedUsage
            ? { from: selectedUsage.from, to: selectedUsage.to } : undefined,
          sections,
          cards, entries: fieldDocs(t),
        }),
      });
      if (request.signal.aborted) return;
      if (typeof reply.text !== 'string') throw new Error('invalid_reply');
      const answer: Message = { role: 'assistant', text: reply.text };
      setMessages(previous => [...previous, userMessage, answer].slice(-60));
      setDraft('');
      setProposal(undefined);
      if (reply.changes?.length) {
        const preview = planModelChanges(settings, reply.changes, options?.keys ?? [], undefined, options?.providers);
        if (preview) setProposal({ changes: reply.changes, preview });
        else setError(t('assistant.invalidProposal'));
      } else {
        const target = sections.find(item => item.id === reply.target?.section);
        if (target) {
          if (latest.current.section !== target.id) latest.current.onNavigate(target.id);
          const key = reply.target?.key;
          if (key) {
            reveal.current?.();
            const card = target.id === 'models' ? cards[(reply.target?.ref ?? 1) - 1] : undefined;
            setFieldLink({ section: target.id, key, card });
            reveal.current = revealField(t, key, card);
          }
          setNotice(t('assistant.openedSection', { section: target.title }));
        }
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(t(`assistant.errors.${assistantError(reason)}`));
    } finally {
      if (replyRequest.current === request) {
        replyRequest.current = undefined;
        setPendingText('');
      }
    }
  }

  async function insertProposal() {
    if (!proposal || stale || saving || checking || replyRequest.current || insertRequest.current) return;
    const request = new AbortController();
    insertRequest.current = request;
    setChecking(true);
    setError('');
    try {
      const fresh = proposal.changes.some(change => change.action === 'set_key' || change.fields?.apiKeyId)
        ? await api<Options>(endpoint, { signal: request.signal })
        : options;
      if (request.signal.aborted) return;
      if (fresh) setOptions(fresh);
      const keys = fresh?.keys ?? [];
      const providers = fresh?.providers;
      const { settings: current, saving: savingNow } = latest.current;
      const plan = planModelChanges(current, proposal.changes, keys, undefined, providers);
      if (savingNow || plan?.signature !== proposal.preview.signature) {
        setError(t('assistant.stale'));
        return;
      }
      const copyIds = proposal.changes.filter(change => change.action === 'copy' || change.action === 'create')
        .map(() => `model-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`);
      latest.current.onInsert(currentSettings => {
        const stillCurrent = planModelChanges(currentSettings, proposal.changes, keys, undefined, providers);
        if (stillCurrent?.signature !== proposal.preview.signature) return currentSettings;
        let nextCopy = 0;
        const result = planModelChanges(currentSettings, proposal.changes, keys, () => copyIds[nextCopy++], providers);
        return result ? { ...currentSettings, ...result.updates } : currentSettings;
      });
      setProposal(undefined);
      setNotice(t('assistant.inserted'));
      closePanel();
    } catch (reason) {
      if (!request.signal.aborted) setError(t(`assistant.errors.${assistantError(reason)}`));
    } finally {
      if (insertRequest.current === request) {
        insertRequest.current = undefined;
        setChecking(false);
      }
    }
  }

  return (
    <div className={styles.assistant}>
      <button
        ref={trigger}
        type="button"
        className={triggerClassName}
        aria-expanded={open}
        aria-controls="admin-assistant-panel"
        onClick={() => open ? closePanel() : setOpen(true)}
      >
        <Icon name="assistant" />
        <span>{t('assistant.title')}</span>
      </button>
      {open && (
        <aside
          id="admin-assistant-panel"
          className={styles.assistant__panel}
          aria-label={t('assistant.title')}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              closePanel();
            }
          }}
        >
          <header className={styles.assistant__header}>
            <h2><Icon name="assistant" />{t('assistant.title')}</h2>
            <button type="button" className={styles.assistant__close} aria-label={t('assistant.close')} onClick={closePanel}>×</button>
          </header>
          <div className={styles.assistant__model}>
            <Select
              aria-label={t('assistant.model')}
              options={(options?.models ?? []).map(model => ({
                value: model.id,
                label: model.id === 'auto' ? t('assistant.auto') : model.name,
              }))}
              value={modelId}
              valueFallbackLabel={options ? t('assistant.noModels') : t('assistant.loading')}
              onChange={setModelId}
              disabled={!options?.models.length || Boolean(pendingText) || checking}
            />
            {optionsError && (
              <div className={styles.assistant__feedback}>
                <span role="alert">{t('assistant.optionsError')}</span>
                <button className="buttonSecondary" type="button" onClick={() => setAttempt(value => value + 1)}>
                  {t('assistant.retry')}
                </button>
              </div>
            )}
          </div>
          <div ref={transcript} className={styles.assistant__transcript}>
            {!messages.length && !pendingText && <p className={styles.assistant__intro}>{t('assistant.intro')}</p>}
            <div className={styles.assistant__messages} role="log" aria-label={t('assistant.conversation')}>
              {messages.map((message, index) => (
                <div key={index} data-role={message.role} className={styles.assistant__message}>
                  <span className={styles.assistant__speaker}>
                    {t(message.role === 'user' ? 'assistant.you' : 'assistant.title')}
                  </span>
                  {message.role === 'assistant' ? <AdminMarkdown className={styles.assistant__markdown} text={message.text} /> : message.text}
                </div>
              ))}
              {pendingText && <div data-role="user" className={styles.assistant__message}>{pendingText}</div>}
            </div>
            {pendingText && <p role="status">{t('assistant.thinking')}</p>}
            {proposal && !pendingText && (
              <section className={styles.assistant__proposal} aria-label={t('assistant.proposal')}>
                <h3>{t('assistant.affected', { count: proposal.preview.count })}</h3>
                <ul>
                  {proposal.preview.items.map((item, index) => (
                    <li key={index}>
                      <strong>
                        {item.name || item.model} · {t(`assistant.groups.${item.group}`)}
                        {item.group !== 'vision' && t('assistant.cardPosition', { position: item.cardPosition })}
                      </strong>
                      <small>{[item.model !== item.name ? item.model : '', item.provider, item.host].filter(Boolean).join(' · ')}</small>
                      {item.to === 'vision' ? (
                        <span>{item.replacedModel || t('models.vision.fallbackModel')} → {item.model}</span>
                      ) : item.action === 'update' ? null : item.action === 'create' ? (
                        <span>{t('models.common.newModel')} · {item.position}</span>
                      ) : <span>{t(`assistant.actions.${item.action}`, {
                        group: item.to && t(`assistant.groups.${item.to}`),
                        position: item.position,
                        keyName: item.keyName,
                      })}</span>}
                      {item.sharedGroups && item.sharedGroups.length > 1 && (
                        <strong>{t('models.providerFields.quotaId')} · {item.billingId} ({item.sharedGroups.map(g => t('assistant.groups.' + g)).join(', ')})</strong>
                      )}
                      {item.details?.map(detail => (
                        <span key={detail.field}>
                          {fieldLabel(t, detail.field)} · {detail.before !== undefined && <>{fieldValue(t, detail.field, detail.before)} → </>}{fieldValue(t, detail.field, detail.after)}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
                <p>{t(stale ? 'assistant.stale' : 'assistant.saveHint')}</p>
                <div className={styles.assistant__proposalActions}>
                  <button type="button" onClick={() => void insertProposal()} disabled={stale || saving || checking || Boolean(pendingText)}>
                    {t(checking ? 'assistant.checking' : 'assistant.insert')}
                  </button>
                  <button type="button" className="buttonSecondary" disabled={checking} onClick={() => {
                    setProposal(undefined);
                    setError('');
                    composer.current?.focus();
                  }}>{t('assistant.reject')}</button>
                </div>
              </section>
            )}
            {notice && <div className={styles.assistant__feedback} role="status">
              {notice}
              {fieldLink && section === fieldLink.section && (
                <button type="button" className="buttonSecondary" onClick={() => {
                  closePanel();
                  reveal.current?.();
                  reveal.current = revealField(t, fieldLink.key, fieldLink.card);
                }}>{fieldLink.section === 'storage' ? t('storage.' + fieldLink.key) : fieldLabel(t, fieldLink.key)}</button>
              )}
            </div>}
            {error && <p className={styles.assistant__error} role="alert">{error}</p>}
          </div>
          <form className={styles.assistant__composer} onSubmit={send}>
            <Textarea
              ref={composer}
              aria-label={t('assistant.question')}
              placeholder={t('assistant.question')}
              rows={2}
              maxLength={maxMessage}
              value={pendingText ? '' : draft}
              disabled={Boolean(pendingText)}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            {pendingText
              ? <button type="button" className="buttonSecondary" onClick={cancelReply}>{t('assistant.stop')}</button>
              : <button type="submit" disabled={!draft.trim() || !configured || checking}>{t('assistant.send')}</button>}
          </form>
        </aside>
      )}
    </div>
  );
}
