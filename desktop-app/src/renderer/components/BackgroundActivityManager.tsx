import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { openToolInLastLayout } from '../lib/tools';
import { unloadSpeechProcess } from '../lib/tts';
import type { BackgroundActivity as Activity, BackgroundActivitySnapshot as Snapshot } from '../../main/background-activity-registry';
import s from './BackgroundActivityManager.module.scss';

export function BackgroundActivityManager({ chatId }: { chatId: number | null }) {
  const { t, i18n } = useTranslation();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [stopping, setStopping] = useState<string[]>([]);
  const label = t('chat.composer.activityManager');
  const pids = open ? activities.flatMap(({ openTarget }) =>
    openTarget.type === 'speech_process' ? [openTarget.pid] : []).sort((a, b) => a - b) : [];
  const memory = useQuery({
    queryKey: ['speech-process-memory', pids],
    queryFn: () => window.electronAPI.getSpeechProcessMemory(),
    enabled: pids.length > 0,
    networkMode: 'always',
    refetchInterval: 5000,
    gcTime: 0,
    retry: false,
  });
  const megabytes = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit', unit: 'megabyte', maximumFractionDigits: 0,
  }), [i18n.resolvedLanguage]);

  useEffect(() => {
    let disposed = false;
    let receivedUpdate = false;
    setOpen(false);
    setActivities([]);
    setStopping([]);
    const apply = (snapshot: Snapshot) => {
      if (!disposed && snapshot.activeChatId === chatId) setActivities(snapshot.activities);
    };
    const unsubscribe = window.electronAPI?.onBackgroundActivitiesChanged?.(snapshot => {
      receivedUpdate = true;
      apply(snapshot);
    });
    void window.electronAPI?.setActiveBackgroundChat?.(chatId).then(snapshot => {
      if (!receivedUpdate) apply(snapshot);
    }).catch(() => {});
    return () => { disposed = true; unsubscribe?.(); };
  }, [chatId]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const openActivity = async (activity: Activity) => {
    try {
      if (activity.openTarget.type === 'app_tool') {
        if (activity.openTarget.tabId) {
          const tabId = activity.openTarget.tabId;
          const tab = (await window.electronAPI.browserGetState()).tabs.find(item => item.id === tabId);
          if (tab?.displayedIn) return void toast.info(t('agentBrowser.occupied'));
          await window.electronAPI.browserControl({ action: 'switch_tab', tab_id: activity.openTarget.tabId });
        }
        openToolInLastLayout(activity.openTarget.toolId, {
          title: activity.openTarget.title || activity.title || activity.openTarget.toolId,
          activeChatId: chatId,
        });
      } else if (activity.openTarget.type === 'browser_session') {
        await window.electronAPI.openBrowserSession(activity.openTarget.sessionId);
      }
      setOpen(false);
    } catch {
      toast.error(t('chat.activityManager.actionFailed'));
    }
  };
  const stopActivity = async (activity: Activity) => {
    const target = activity.openTarget;
    if (target.type === 'app_tool' && !target.tabId) return;
    setStopping(ids => [...ids, activity.id]);
    try {
      if (target.type === 'speech_process') {
        await unloadSpeechProcess(target.engine, target.pid);
      } else if (target.type === 'app_tool') {
        const { stopped } = await window.electronAPI.stopBrowserSession(activity.id, target.tabId);
        if (!stopped) toast.error(t('chat.activityManager.actionFailed'));
      } else {
        await window.electronAPI.stopBrowserSession(target.sessionId);
      }
    } catch {
      toast.error(t('chat.activityManager.actionFailed'));
    } finally {
      setStopping(ids => ids.filter(id => id !== activity.id));
    }
  };

  return <div className={s.root} ref={root}>
    <button ref={trigger} type="button" className={s.trigger} aria-label={label} title={label}
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(value => !value)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M8 8h.01M8 12h.01M8 16h.01M12 8h5M12 12h5M12 16h5" />
      </svg>
    </button>
    <AnimatePresence>
      {open && <motion.section id={panelId} className={s.panel} aria-label={label}
        initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }} animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: reduceMotion ? 0 : 6 }} transition={{ duration: reduceMotion ? 0 : .16 }}>
        <div className={s.heading}>{label}<span>{activities.length}</span></div>
        {activities.length === 0 ? <p className={s.empty}>{t('chat.activityManager.empty')}</p> :
          <div className={s.list}>{activities.map(activity => {
            const process = activity.openTarget.type === 'speech_process' ? activity.openTarget : undefined;
            const bytes = process && !memory.isError ? memory.data?.[process.pid] : undefined;
            const content = <>
              <span className={s.thumbnail}>{activity.image
                ? <img src={activity.image} alt="" draggable={false} />
                : activity.title.slice(0, 1).toUpperCase()}</span>
              <span className={s.meta}>
                <span className={s.title} title={activity.title}>{activity.title}</span>
                <span className={`${s.status} ${s[activity.status]}`}>
                  <i />{process ? `PID ${process.pid}` : t(`chat.activityManager.${activity.status}`)}
                </span>
              </span>
            </>;
            return <div key={activity.id} className={s.row}>
              {process
                ? <div className={`${s.activity} ${s.process}`}>
                    {content}
                    <span className={s.memory} title={t('chat.activityManager.processMemory')}>
                      {bytes !== undefined ? megabytes.format(bytes / 1_000_000) : memory.isPending ? '…' : '—'}
                    </span>
                  </div>
                : <button type="button" className={s.activity} onClick={() => void openActivity(activity)}>
                  {content}<span aria-hidden="true">↗</span>
                </button>}
              {(activity.openTarget.type !== 'app_tool' || activity.openTarget.tabId != null) && <button type="button" className={s.stop}
                disabled={stopping.includes(activity.id)} onClick={() => void stopActivity(activity)}
                aria-label={t('chat.activityManager.stop', { title: activity.title })}
                title={t('chat.activityManager.stop', { title: activity.title })}>✕</button>}
            </div>;
          })}</div>}
      </motion.section>}
    </AnimatePresence>
  </div>;
}
