import { useState, useSyncExternalStore } from 'react';
import { readSidebarTool, subscribeToolsPanel, type getToolsPanelState } from '../lib/tools';
import { useTranslation } from 'react-i18next';
import type { useChatWorkspace } from '../lib/chat-workspace';
import type { PaneId } from '../lib/chat-windows';
import { Button } from './UiPrimitives';
import { Icon } from './Icon';
import s from './WindowPractice.module.scss';

export const startPractice = 'chatter:practice-windows';
export type Practice = {
  scope: string;
  before: Parameters<ReturnType<typeof useChatWorkspace>['restore']>[0];
  main: number | null;
  maximized: PaneId | null;
  shell: boolean;
  panel: ReturnType<typeof getToolsPanelState>;
  detached: PaneId[];
  resume: () => void;
  resized?: boolean;
  returned?: boolean;
};

export function WindowPractice({ step, browserLesson, finish }: {
  step: number; browserLesson: boolean; finish: (restore: boolean) => void;
}) {
  const { t } = useTranslation();
  const label = (name: string) => t('onboarding.tour.practice.' + name);
  const [skipped, setSkipped] = useState(false);
  const browserOpen = useSyncExternalStore(subscribeToolsPanel, readSidebarTool) === 'browser';
  const extra = step === 5 && browserLesson && !skipped;
  const done = step === 5 && !extra;
  const current = done ? 7 : extra && browserOpen ? 6 : step;
  return <aside className={s.bar} data-window-lesson={current}>
    <span>{Math.max(1, Math.min(current + 1, 7))} / 7</span>
    <strong aria-live="polite">{label(['open', 'move', 'add', 'resize', 'detach', 'dock', 'browser', 'placeBrowser', 'success'][current + 1])}</strong>
    {extra && <Button variant="ghost" onClick={() => setSkipped(true)}>{t('onboarding.tour.skip')}</Button>}
    {done && <Button variant="primary" onClick={() => finish(false)}>{label('keep')}</Button>}
    <Button variant="ghost" onClick={() => finish(true)} title={label('restore')} aria-label={label('restore')}>
      {done ? label('restore') : <Icon name="close" size={16} />}
    </Button>
  </aside>;
}

