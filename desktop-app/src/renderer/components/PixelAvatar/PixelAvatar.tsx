import { AvatarImage } from '../AvatarImage';
import { useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { getBaseFace, getReaction, type BaseMood, type ReactionKey } from './faces';
import { getGifDurationMs } from './gifDuration';
import type { SetDisplayStatePayload } from './schema';
import { resolveImageUrl } from '../../lib/api';
import { openToolInLastLayout } from '../../lib/tools';
import { accountScope } from '../../lib/storage-identity';
import type { BackgroundActivity, BackgroundActivitySnapshot } from '../../../main/background-activity-registry';
import s from './PixelAvatar.module.scss';

// ── Blink config ────────────────────────────────────────────────────────────

// Temporarily disabled; keep the preview and activity-dock implementation for later.
const AVATAR_PREVIEWS_ENABLED = false;

const BLINK_INTERVAL_MIN_MS = 3000;
const BLINK_INTERVAL_MAX_MS = 6000;
const FALLBACK_BLINK_MS = 400; // used if GIF duration can't be determined

function randomBlinkDelay(): number {
  return BLINK_INTERVAL_MIN_MS + Math.random() * (BLINK_INTERVAL_MAX_MS - BLINK_INTERVAL_MIN_MS);
}

// ── Persistence ────────────────────────────────────────────────────────────

function loadCachedMood(key: string): BaseMood {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return raw;
  } catch {}
  return 'idle';
}

function cacheMood(key: string, mood: BaseMood) {
  try {
    localStorage.setItem(key, mood);
  } catch {}
}

// ── Component ───────────────────────────────────────────────────────────────

type BackgroundActivityView = BackgroundActivity & {
  openTarget: Exclude<BackgroundActivity['openTarget'], { type: 'speech_process' }>;
};

type PixelAvatarProps = {
  controlEnabled?: boolean;
  thinking?: boolean;
  pixelated?: boolean;
  alt?: string;
  initialState?: SetDisplayStatePayload | null;
  fallbackImageUrl?: string | null;
  variant?: 'default' | 'message';
  dockAlign?: 'start' | 'end';
  chatId?: number | null;
};

const sessionStatusLabel = (status: BackgroundActivityView['status']) => {
  if (status === 'working') return 'Выполняется';
  if (status === 'challenge') return 'Нужна проверка';
  return 'Ожидает';
};

export function PixelAvatar({ chatId = null, dockAlign = 'end', fallbackImageUrl = null, variant = 'default', initialState = null, thinking = false, pixelated = true, alt = '', controlEnabled = true }: PixelAvatarProps) {
  const initialStateRef = useRef(initialState);
  const [activityPreview, setActivityPreview] = useState<{ active: boolean; activityId?: string; image?: string }>({ active: false });
  const [backgroundActivities, setBackgroundActivities] = useState<BackgroundActivityView[]>([]);
  const [sessionDockOpen, setSessionDockOpen] = useState(false);
  const [sessionDockExpanded, setSessionDockExpanded] = useState(false);
  // -- State: Media layer (highest priority) --
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);

  // -- State: Loop reaction (plays infinitely until explicitly stopped) --
  const [loopReaction, setLoopReaction] = useState<string | null>(null);

  // -- State: Reaction queue --
  const [reactionQueue, setReactionQueue] = useState<ReactionKey[]>([]);
  const [activeReaction, setActiveReaction] = useState<{ src: string; duration: number } | null>(null);

  // -- State: Base mood (lowest priority) --
  const moodKey = 'pixel_avatar_mood:' + accountScope();
  const [baseMood, setBaseMood] = useState<BaseMood>(() => loadCachedMood(moodKey));
  const [blinking, setBlinking] = useState(false);
  const [blinkKey, setBlinkKey] = useState(0);

  // -- Refs for timers & blink duration --
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blinkCounterRef = useRef(0);
  const blinkDurationMs = useRef(FALLBACK_BLINK_MS);
  const queueRef = useRef<ReactionKey[]>(reactionQueue);
  const dockCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  queueRef.current = reactionQueue;

  // ── Measure blink GIF duration once on mount ──────────────────────────────

  useEffect(() => {
    const blinkSrc = getBaseFace('idle', true);
    if (blinkSrc) {
      getGifDurationMs(blinkSrc).then((ms) => {
        // >0 means animated GIF; use measured duration, otherwise keep fallback
        if (ms > 0) blinkDurationMs.current = ms;
      });
    }
  }, []);

  // ── Process reaction queue ──────────────────────────────────────────────

  const processNextReaction = useCallback(() => {
    setReactionQueue((prev) => prev.slice(1));
    setActiveReaction(null);
  }, []);

  // When queue changes, pop the first item and start playback
  useEffect(() => {
    if (reactionQueue.length === 0) {
      setActiveReaction(null);
      return;
    }
    const key = reactionQueue[0];
    const reaction = getReaction(key);
    setActiveReaction(reaction);

    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);

    reactionTimerRef.current = setTimeout(() => {
      processNextReaction();
    }, reaction.duration);

    return () => {
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    };
  }, [reactionQueue, processNextReaction]);

  // ── Blink logic (only in base mood layer) ───────────────────────────────

  useEffect(() => {
    // Blink only when: no media, no loop reaction, no active reaction
    const inBaseLayer = !mediaUrl && !loopReaction && !activeReaction;
    if (!inBaseLayer) {
      setBlinking(false);
      if (blinkTimerRef.current) clearTimeout(blinkTimerRef.current);
      return;
    }

    const scheduleNext = () => {
      if (blinkTimerRef.current) clearTimeout(blinkTimerRef.current);
      blinkTimerRef.current = setTimeout(() => {
        blinkCounterRef.current += 1;
        setBlinkKey(blinkCounterRef.current);
        setBlinking(true);
        // End blink after the GIF finishes playing
        blinkTimerRef.current = setTimeout(() => {
          setBlinking(false);
          scheduleNext();
        }, blinkDurationMs.current);
      }, randomBlinkDelay());
    };

    scheduleNext();

    return () => {
      if (blinkTimerRef.current) clearTimeout(blinkTimerRef.current);
    };
  }, [mediaUrl, loopReaction, activeReaction]);

  // ── External control: apply a SetDisplayState payload ────────────────────

  const applyState = useCallback((payload: SetDisplayStatePayload) => {
    if (!controlEnabled) return;
    // Stop loop if requested
    if (payload.clear_loop) {
      setLoopReaction(null);
    }

    if (payload.mode === 'media' && payload.media_url) {
      setMediaUrl(resolveImageUrl(payload.media_url));
      setReactionQueue([]);
      setActiveReaction(null);
      setLoopReaction(null);
      return;
    }
    if (payload.mode === 'face') {
      setMediaUrl(null);
    }

    if (payload.base_mood) {
      setBaseMood(payload.base_mood);
      cacheMood(moodKey, payload.base_mood);
    }

    // Start a looping reaction (replaces any current loop)
    if (payload.loop_reaction) {
      const reaction = getReaction(payload.loop_reaction);
      setLoopReaction(reaction.src);
    }

    if (payload.reactions && payload.reactions.length > 0) {
      setReactionQueue((prev) => [...prev, ...payload.reactions!]);
    }
  }, [controlEnabled, moodKey]);

  useEffect(() => {
    if (controlEnabled) return;
    setMediaUrl(null); setLoopReaction(null); setReactionQueue([]); setActiveReaction(null); setBaseMood('idle');
  }, [controlEnabled]);

  // Restore persistent state when the live avatar moves to a new response.
  // Temporary reaction queues must not replay in each new message.
  useEffect(() => {
    if (initialStateRef.current) {
      const { reactions: _reactions, ...persistent } = initialStateRef.current;
      applyState(persistent);
    }
  }, [applyState]);

  // ── Listen for custom events (IPC bridge / app code) ────────────────────

  useEffect(() => {
    const handler = (e: Event) => {
      const payload = (e as CustomEvent<SetDisplayStatePayload>).detail;
      if (payload) applyState(payload);
    };
    window.addEventListener('pixel-avatar:state', handler);
    return () => window.removeEventListener('pixel-avatar:state', handler);
  }, [applyState]);

  useEffect(() => {
    if (!AVATAR_PREVIEWS_ENABLED) return;
    const unsubscribe = window.electronAPI?.onBackgroundActivityPreview?.((payload) => {
      setActivityPreview((current) => {
        return {
          active: payload.active,
          activityId: payload.active ? payload.activityId : undefined,
          image: payload.image ?? (payload.active && current.activityId === payload.activityId ? current.image : undefined),
        };
      });
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    setBackgroundActivities([]);
    setSessionDockOpen(false);
    setSessionDockExpanded(false);

    if (!AVATAR_PREVIEWS_ENABLED) return;
    const applySnapshot = (snapshot: BackgroundActivitySnapshot) => {
      if (snapshot.activeChatId === chatId) {
        setBackgroundActivities(snapshot.activities.filter((activity): activity is BackgroundActivityView =>
          activity.openTarget.type !== 'speech_process'));
      }
    };
    const unsubscribe = window.electronAPI?.onBackgroundActivitiesChanged?.(applySnapshot);
    void window.electronAPI?.setActiveBackgroundChat?.(chatId).then(applySnapshot).catch(() => {});
    return () => unsubscribe?.();
  }, [chatId]);

  const showSessionDock = useCallback(() => {
    if (dockCloseTimerRef.current) clearTimeout(dockCloseTimerRef.current);
    dockCloseTimerRef.current = null;
    setSessionDockOpen(true);
  }, []);

  const scheduleSessionDockClose = useCallback(() => {
    if (dockCloseTimerRef.current) clearTimeout(dockCloseTimerRef.current);
    dockCloseTimerRef.current = setTimeout(() => {
      setSessionDockExpanded(false);
      setSessionDockOpen(false);
    }, 140);
  }, []);

  useEffect(() => () => {
    if (dockCloseTimerRef.current) clearTimeout(dockCloseTimerRef.current);
  }, []);

  const openActivity = useCallback((activity: BackgroundActivityView) => {
    if (activity.openTarget.type === 'app_tool') {
      openToolInLastLayout(activity.openTarget.toolId, {
        title: activity.openTarget.title || activity.title || activity.openTarget.toolId,
        activeChatId: chatId,
      });
      return;
    }
    void window.electronAPI.openBrowserSession(activity.openTarget.sessionId);
  }, [chatId]);

  const stopActivity = useCallback((activity: BackgroundActivityView) => {
    if (activity.openTarget.type !== 'browser_session') return;
    void window.electronAPI.stopBrowserSession(activity.openTarget.sessionId);
  }, []);

  // ── Determine what to render (priority: media > loop > reaction queue > base + blink) ─

  const renderSrc = !controlEnabled ? (thinking ? getReaction('think').src : getBaseFace('idle', blinking)) : mediaUrl
    ?? (fallbackImageUrl && loopReaction === getReaction('think').src ? null : loopReaction)
    ?? activeReaction?.src
    ?? (thinking && !fallbackImageUrl ? getReaction('think').src : null)
    ?? fallbackImageUrl
    ?? getBaseFace(baseMood, blinking);

  return (
    <div
      className={`${s.container} ${dockAlign === 'start' ? s.dockStart : ''} ${variant === 'message' ? s.messageSize : ''}`}
      data-live-avatar
      onMouseEnter={AVATAR_PREVIEWS_ENABLED ? showSessionDock : undefined}
      onMouseLeave={AVATAR_PREVIEWS_ENABLED ? scheduleSessionDockClose : undefined}
    >
      <div className={`${s.avatarFrame} ${AVATAR_PREVIEWS_ENABLED && activityPreview.active ? s.browserPreviewActive : ''}`}>
        {AVATAR_PREVIEWS_ENABLED && activityPreview.active ? (
          <>
            {activityPreview.image
              ? <img className={s.browserPreview} src={activityPreview.image} alt="" draggable={false} />
              : <div className={s.browserPreviewLoading} />}
            <span className={s.browserPreviewIndicator} />
          </>
        ) : (
          <AvatarImage
            key={renderSrc === fallbackImageUrl ? 'prompt' : blinking ? `blink-${blinkKey}` : 'base'}
            src={renderSrc}
            alt={alt}
            pixelated={pixelated}
          />
        )}
      </div>
      <AnimatePresence>
      {AVATAR_PREVIEWS_ENABLED && sessionDockOpen && backgroundActivities.length > 0 && (
        <motion.div
          className={s.sessionDock}
          initial={{ width: 64, opacity: 0, y: 16, scale: 0.96 }}
          animate={{
            width: sessionDockExpanded ? 280 : 64,
            opacity: 1,
            y: 0,
            scale: 1,
          }}
          exit={{ width: 64, opacity: 0, y: 12, scale: 0.96 }}
          transition={{
            width: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
            opacity: { duration: 0.14 },
            y: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
            scale: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
          }}
          onMouseEnter={() => setSessionDockExpanded(true)}
          onMouseLeave={() => setSessionDockExpanded(false)}
        >
          <div className={s.sessionDockList}>
            {backgroundActivities.map((activity, index) => (
              <motion.button
                key={activity.id}
                type="button"
                className={s.sessionRow}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.16, delay: index * 0.045, ease: 'easeOut' }}
                onClick={() => openActivity(activity)}
              >
                <motion.span
                  className={s.sessionInfoCard}
                  animate={{ opacity: sessionDockExpanded ? 1 : 0, x: sessionDockExpanded ? 0 : 8 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                >
                  <span className={s.sessionMeta}>
                    <span className={s.sessionTitle}>
                      {activity.openTarget.type === 'app_tool'
                        ? activity.openTarget.title || activity.title || activity.openTarget.toolId
                        : activity.title}
                    </span>
                    <span className={`${s.sessionStatus} ${s[`sessionStatus_${activity.status}`]}`}>
                      <span className={s.sessionStatusDot} />
                      {sessionStatusLabel(activity.status)}
                    </span>
                  </span>
                  <span className={s.sessionActions}>
                    {activity.openTarget.type === 'browser_session' && (
                      <span
                        role="button"
                        tabIndex={0}
                        className={s.sessionStop}
                        title="Остановить"
                        onClick={(e) => {
                          e.stopPropagation();
                          stopActivity(activity);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.stopPropagation();
                            e.preventDefault();
                            stopActivity(activity);
                          }
                        }}
                      >
                        ✕
                      </span>
                    )}
                    <span className={s.sessionOpen}>↗</span>
                  </span>
                </motion.span>
                <span className={s.sessionThumbnail}>
                  {activity.image
                    ? <img src={activity.image} alt="" draggable={false} />
                    : <span>{(activity.openTarget.type === 'app_tool'
                      ? activity.openTarget.toolId
                      : activity.title).slice(0, 1).toUpperCase()}</span>}
                </span>
              </motion.button>
            ))}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}

// ── Convenience: dispatch helpers ───────────────────────────────────────────

export function dispatchAvatarState(payload: SetDisplayStatePayload) {
  window.dispatchEvent(new CustomEvent('pixel-avatar:state', { detail: payload }));
}

export function pushAvatarReaction(key: ReactionKey) {
  window.dispatchEvent(
    new CustomEvent<SetDisplayStatePayload>('pixel-avatar:state', {
      detail: { reactions: [key] },
    }),
  );
}

/** Start a looping reaction that plays until explicitly stopped. */
export function startAvatarLoop(key: ReactionKey) {
  window.dispatchEvent(
    new CustomEvent<SetDisplayStatePayload>('pixel-avatar:state', {
      detail: { loop_reaction: key },
    }),
  );
}

/** Stop the currently playing loop reaction. */
export function stopAvatarLoop() {
  window.dispatchEvent(
    new CustomEvent<SetDisplayStatePayload>('pixel-avatar:state', {
      detail: { clear_loop: true },
    }),
  );
}
