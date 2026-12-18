import React, { useEffect, useState } from 'react';
import { useToolViewport } from '../lib/use-tool-viewport';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import s from './BrowserTool.module.scss';

type BrowserState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  visible: boolean;
};

const EMPTY_STATE: BrowserState = {
  url: '',
  title: '',
  canGoBack: false,
  canGoForward: false,
  isLoading: false,
  visible: false,
};

export function YouTubeMusicTool() {
  const { t } = useTranslation();
  const viewportRef = useToolViewport('youtube-music');
  const [state, setState] = useState<BrowserState>(EMPTY_STATE);

  useEffect(() => {
    const api = window.electronAPI;
    const unsubscribe = api.onYouTubeMusicState(setState);
    api.youtubeMusicGetState().then(setState).catch(() => {});
    return unsubscribe;
  }, []);

  const run = async (action: 'back' | 'forward' | 'reload' | 'open') => {
    try {
      const next = await window.electronAPI.youtubeMusicControl({
        action,
        ...(action === 'open' ? { url: 'https://music.youtube.com/' } : {}),
      });
      if (next && typeof next === 'object') setState(next);
    } catch (error: any) {
      toast.error(error?.message || t('tools.youtubeMusic.actionFailed'));
    }
  };

  return (
    <div className={s.browser}>
      <div className={s.toolbar}>
        <button type="button" className={s.navButton} disabled={!state.canGoBack} onClick={() => void run('back')} title={t('common.back')}>
          &larr;
        </button>
        <button type="button" className={s.navButton} disabled={!state.canGoForward} onClick={() => void run('forward')} title={t('tools.browser.forward')}>
          &rarr;
        </button>
        <button type="button" className={s.navButton} onClick={() => void run('reload')} title={t('tools.browser.reload')}>
          <span className={state.isLoading ? s.loading : ''}>&#x21bb;</span>
        </button>
        <button type="button" className={s.homeButton} onClick={() => void run('open')} title={t('tools.youtubeMusic.home')}>
          {t('tools.youtubeMusic.title')}
        </button>
      </div>
      <div className={s.pageTitle} title={state.title || state.url}>
        {state.title || t('tools.youtubeMusic.title')}
      </div>
      <div ref={viewportRef} className={s.viewport}>
        <div className={s.placeholder}>{t('tools.youtubeMusic.loading')}</div>
      </div>
    </div>
  );
}
