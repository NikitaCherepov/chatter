import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DesktopChatAtom } from '../lib/desktop-chat-view';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ChatMessageCache } from '../lib/chat-message-cache';
import type { RoomStreamState } from '../lib/room-stream-state';
import type { PaneId } from '../lib/chat-windows';
import { actionsFor, findAction, currentAction, previewSource, running, sameReply, type Action } from '../lib/activity-pane';
import { ActivitySource, type ActivityPin } from './ActivityPaneContext';
import { useActivitySource } from '../lib/use-activity-source';
import { describeToolCall } from '../lib/tool-activity';
import { openToolInLastLayout } from '../lib/tools';
import { CommandOutput } from './CommandOutput';
import { PaneControls } from './ChatWindows';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { SegmentedControl } from './SegmentedControl';
import { ImageInspection } from './ImageInspection';
import { ToolDetails, ToolIcon } from './ToolActivity';
import { AgentWork } from './WorkLog';
import { BrowserActivity } from './BrowserPane';
import { AnimatedDetails } from './AnimatedDisclosure';
import s from './ActivityPane.module.scss';

type Props = {
  focus: DesktopChatAtom<number | null>;
  mainId: number | null;
  visibleChats: PaneId[];
  chats: { id: number; title?: string | null }[];
  streams: RoomStreamState;
  cache: ChatMessageCache;
  selection: DesktopChatAtom<ActivityPin | undefined>;
};

export function ActivityPane({ focus, mainId, visibleChats, chats, streams, cache, selection }: Props) {
  const { t } = useTranslation();
  const pin = useSyncExternalStore(selection.subscribe, selection.read);
  const companion = useSyncExternalStore(focus.subscribe, focus.read);
  const activeId = companion && visibleChats.includes(companion) ? companion : mainId;
  const chatId = pin?.chatId ?? activeId;
  const title = chats.find(c => c.id === chatId)?.title || pin?.title || '#' + chatId;
  return <section className={s.panel} aria-label={t('workLog.title')}>
    <header className={s.header}>
      <PaneControls><h1>{t('workLog.title')}</h1></PaneControls>
    </header>
    {chatId ? <ActivityBody key={chatId} chatId={chatId} title={title} streams={streams} cache={cache}
      background={chatId !== mainId && !visibleChats.includes(chatId)} pin={pin} setPin={selection.set} />
      : <div className={s.empty}><Icon name="activity" size={26} />{t('activityPane.pickChat')}</div>}
  </section>;
}

// The chat page also updates on plain text deltas. Only follow the work subscription here.
const ActivityBody = memo(function ActivityBody({ chatId, title, streams, cache, background, pin, setPin }: Pick<Props, 'cache' | 'streams'> & {
  chatId: number; title: string; background: boolean; pin?: ActivityPin; setPin: (pin?: ActivityPin) => void;
}) {
  const { t } = useTranslation();
  const work = useActivitySource(chatId, streams, cache, background, pin?.messageId);
  const actions = useMemo(() => actionsFor(work), [work]);
  const mode = pin?.action || pin?.messageId ? 'action' : pin ? 'chat' : 'auto';
  const latest = currentAction(actions);
  const updated = useMemo(() => pin?.action && (!pin.work || sameReply(pin.work, work))
    ? findAction(actions, pin.action) : undefined, [actions, pin, work]);
  const selected = updated || pin?.action || latest;
  const body = useRef<HTMLDivElement>(null);
  const selectedWork = pin?.action && !updated ? pin.work : work;
  const actionId = selectedWork?.streamId ?? selectedWork?.messageId;
  useLayoutEffect(() => {
    if (updated && pin && work !== pin.work) setPin({ ...pin, action: updated, work });
  }, [updated, work, pin, setPin]);
  useLayoutEffect(() => { body.current?.scrollTo(0, 0); }, [actionId, selected?.key]);
  const pinAction = useCallback((action: Action) => setPin({ chatId, title, messageId: pin?.messageId, work, action }),
    [chatId, title, pin?.messageId, work, setPin]);
  const options = [
    { value: 'auto', label: t('activityPane.auto') },
    { value: 'chat', label: t('activityPane.chat') },
  ];
  if (selected) options.push({ value: 'action', label: t('activityPane.action') });
  return <>
    <div className={s.source} data-browser-follow={mode !== 'action' ? chatId : undefined}>
      <div className={s.context}>
        <span>{t(mode === 'auto' ? 'activityPane.following' : mode === 'chat' ? 'activityPane.pinnedChat' : 'activityPane.pinnedAction')}</span>
        <strong title={title}>{title}</strong>
      </div>
      <SegmentedControl label={t('activityPane.mode')} value={mode} options={options} onChange={value => {
        if (value === 'action' && selected) pinAction(selected);
        else setPin(value === 'chat' ? { chatId, title } : undefined);
      }} />
    </div>
    {!selected ? <div className={s.empty} role="status">
      {work?.live ? <Loader size={22} /> : <Icon name="activity" size={26} />}
      {work?.tool_status || t(work?.live ? 'activityPane.waiting' : work?.interrupted ? 'activityPane.interrupted' : 'activityPane.empty')}
    </div> : <div className={s.body} ref={body} data-browser-clip>
      <ActivitySource.Provider value={{ chatId, messageId: selectedWork?.messageId ?? pin?.messageId }}>
        <ActionDetail key={actionId + ':' + selected.key} action={selected} chatId={chatId} />
      </ActivitySource.Provider>
      {selectedWork?.interrupted && <div className={s.error}>{t('activityPane.interrupted')}</div>}
      {(actions.length > 1 || latest && latest !== selected) &&
        <RecentActions actions={actions} selected={selected} onPin={pinAction} />}
    </div>}
  </>;
});

const RecentActions = memo(function RecentActions({ actions, selected, onPin }: {
  actions: Action[]; selected: Action; onPin: (action: Action) => void;
}) {
  const { t } = useTranslation();
  const title = t('activityPane.pin');
  return <div className={s.actions}>
    <strong>{t('activityPane.recent')}</strong>
    {actions.toReversed().map(action => <button key={action.key} type="button" className={s.item}
      aria-pressed={action === selected} title={title} onClick={() => onPin(action)}>
      <ActionTitle action={action} />
    </button>)}
  </div>;
});

const ActionTitle = memo(function ActionTitle({ action }: { action: Action }) {
  const { t } = useTranslation();
  const { call, trace, text } = action;
  const row = call && describeToolCall(call);
  const failed = row?.status === 'error' || trace?.background_status === 'failed';
  return <>
    {trace ? <Icon name="agent" size={16} /> : row ? <ToolIcon kind={row.kind} /> : <Icon name="activity" size={16} />}
    <span className={s.label}>{call ? t('toolActivity.names.' + call.name, { defaultValue: call.name }) : trace?.task || text}</span>
    {row?.target && <span className={s.target} title={row.target}>{row.target}</span>}
    {running(action) ? <Loader size={14} /> : failed ? <span className={s.error} title={t('toolActivity.error')}>!</span>
      : row?.status === 'returned' && <span title={t('toolActivity.returned')}>✓</span>}
  </>;
}, ({ action: a }, { action: b }) => a.call === b.call && a.trace === b.trace && a.text === b.text);

function ActionDetail({ action, chatId }: { action: Action; chatId: number }) {
  const { t } = useTranslation();
  const { call, trace, text } = action;
  if (trace || action.task !== undefined && (call?.running || call?.agent_tools?.length)) {
    const active = (trace?.current_tools ?? call?.agent_tools)?.at(-1);
    const last = trace?.iterations?.findLast(step => step.results?.length)?.results.at(-1);
    const browserId = active ? active.name === 'browser_control' && active.id : last?.browser_id;
    return <>
      {browserId && <BrowserActivity chatId={chatId} callId={browserId} />}
      <AgentWork key={action.key} call={call} trace={trace} task={action.task} agentName={action.agentName} expanded />
    </>;
  }
  if (!call) return <div className={s.text}>{text}</div>;
  const source = previewSource(call.name);
  const row = describeToolCall(call);
  const details = <ToolDetails call={call} />;
  return <article className={s.detail}>
    <strong className={s.heading}><ActionTitle action={action} /></strong>
    <ImageInspection call={call} />
    {row.description && <div className={s.text}>{row.description}</div>}
    {source === 'browser' && call.browser_id && <BrowserActivity chatId={chatId} callId={call.browser_id} />}
    {source && call.running && !call.browser_id && <BrowserPreview source={source} chatId={chatId} />}
    {call.output_id ? <>
      {row.target && <pre className={s.command}>{row.target}</pre>}
      <CommandOutput call={call} initiallyExpanded>
        {details}
      </CommandOutput>
    </> : source ? <AnimatedDetails summary={t('commandOutput.details')}>{details}</AnimatedDetails> : details}
  </article>;
}

type Preview = Awaited<ReturnType<Window['electronAPI']['getActivityPreview']>>;

function BrowserPreview({ chatId, source }: { chatId: number; source: string }) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview>(null);
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getActivityPreview) return;
    let version = 0;
    const id = source === 'browser' ? 'app-tool:browser' : 'browser-session:' + source + ':' + chatId;
    const read = () => {
      const current = ++version;
      void api.getActivityPreview(chatId, source).then(item => {
        if (current === version) setPreview(item);
      }).catch(() => { if (current === version) setPreview(null); });
    };
    read();
    const off = api.onBackgroundActivitiesChanged(snapshot => {
      if (snapshot.activeChatId !== chatId && source !== 'browser') return read();
      version++;
      setPreview(snapshot.activities.find(a => a.id === id) ?? null);
    });
    return () => { version++; off(); };
  }, [chatId, source]);

  if (!preview || (source !== 'browser' && (preview.chatId !== chatId || preview.status === 'idle'))) return null;
  const target = preview.openTarget;
  const open = async () => {
    try {
      if (target.type === 'browser_session') {
        const { opened } = await window.electronAPI.openBrowserSession(target.sessionId);
        if (!opened) toast.error(t('chat.activityManager.actionFailed'));
      } else if (target.type === 'app_tool') {
        openToolInLastLayout('browser', { title: target.title || preview.title, activeChatId: chatId });
      }
    } catch { toast.error(t('chat.activityManager.actionFailed')); }
  };
  return <button type="button" className={s.preview} onClick={open} title={t('activityPane.preview')}>
    <span>{source === 'browser' ? t('activityPane.browser') + ' · ' : ''}{preview.title}</span>
    {preview.image?.startsWith('data:image/') && <img alt="" src={preview.image} />}
  </button>;
}
