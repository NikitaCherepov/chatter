import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NativeWidgetSpeechContext } from '../../main/native-widget-windows';
import type { WidgetInstance, WidgetSnapshot } from '../../main/widgets';
import type { WidgetSpeechSource } from '../lib/appearance-speech';
import { widgetPalette, widgetShellState } from '../lib/widget-shell-state';
import { THEME_CHANGE_EVENT } from '../lib/theme';
import { APPEARANCE_STYLE_EVENT } from '../lib/appearance-runtime';
import { EmbeddedWidget } from './EmbeddedWidget';
import s from '../NativeWidgetApp.module.scss';

// Desktop, taskbar and tray expose the same read-only speech state, without
// sharing the active conversation or workspace commands with the widget.
export function WindowWidgetContent({ instance, profile, scope, speech, speechSource }: {
  instance: WidgetInstance;
  profile: WidgetSnapshot['profiles'][number];
  scope: string;
  speech: Omit<NativeWidgetSpeechContext, 'level'> | null;
  speechSource?: WidgetSpeechSource;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: instance.width, height: instance.height });
  const [palette, setPalette] = useState(widgetPalette);
  const [failure, setFailure] = useState('');
  const { t } = useTranslation();
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const { clientWidth: width, clientHeight: height } = node;
      setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const read = () => setPalette(widgetPalette());
    window.addEventListener(THEME_CHANGE_EVENT, read);
    window.addEventListener(APPEARANCE_STYLE_EVENT, read);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, read);
      window.removeEventListener(APPEARANCE_STYLE_EVENT, read);
    };
  }, []);
  useEffect(() => setFailure(''), [profile.revision]);
  const state = useMemo(() => {
    const base = widgetShellState(scope, instance, size, palette);
    return speech ? { ...base, activeChatId: speech.chatId,
      conversation: { chatId: speech.chatId, viewId: speech.viewId }, speech: { ...speech.speech, canControl: false },
      dice: speech.dice ? { ...speech.dice, canControl: false } : undefined } : base;
  }, [scope, instance, size, palette, speech]);
  const project = useMemo(() => {
    const { entry, files, assets } = profile.shell!;
    return { entry, files, assets };
  }, [profile.id, profile.revision]);
  return (
    <section ref={ref} className={s.widget}>
      {failure
        ? <div className={s.recovery} role="alert">
            <span>{failure}</span>
            <button type="button" onClick={() => setFailure('')}>{t('widgets.restart')}</button>
          </div>
        : <EmbeddedWidget scope={scope} instanceId={instance.id} project={project} state={state} speechSource={speechSource}
            visible fillShape hostSize={size} onFailure={setFailure} />}
    </section>
  );
}
