import { Loader } from './Loader';
import { useEffect, useState, type ComponentType, type ComponentProps, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './UiPrimitives';
import s from './LazyView.module.scss';

function Pending({ onClose, retry }: { onClose?: () => void; retry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className={onClose ? s.overlay : s.inline} role={retry ? 'alert' : undefined}>
      {retry ? <Button onClick={retry}>{t('common.tryAgain')}</Button> : <Loader inline>{t('common.loading')}</Loader>}
      {onClose && <Button onClick={onClose}>{t('common.close')}</Button>}
    </div>
  );
}

/** Hover and open share one import. A warm view mounts synchronously.
 * Keep loading local so a slow panel never suspends the chat or the dialog. */
export function lazyView<T extends ComponentType<any>>(load: () => Promise<T>) {
  type Props = NonNullable<ComponentProps<T>>;
  let ready: ComponentType<Props> | undefined;
  let request: Promise<ComponentType<Props> | null> | undefined;

  function preload() {
    return request ??= load().then(component => {
      ready = component;
      return component;
    }).catch(error => {
      request = undefined;
      console.error('Failed to load view', error);
      return null;
    });
  }

  function Deferred(props: Props) {
    const [View, setView] = useState<ComponentType<Props> | null | undefined>(() => ready);
    useEffect(() => {
      if (View !== undefined) return;
      let active = true;
      void preload().then(component => {
        if (active) setView(() => component);
      });
      return () => { active = false; };
    }, [View]);

    if (View) return <View {...props} />;
    const { onClose, onCancel } = props as { onClose?: () => void; onCancel?: () => void };
    return <Pending onClose={onClose ?? onCancel} retry={View === null ? () => setView(undefined) : undefined} />;
  }

  return Object.assign(Deferred, { preload });
}

export function preloadOnIntent(preload?: () => void) {
  if (!preload) return;
  return {
    onFocus: preload,
    onPointerEnter({ currentTarget, pointerType }: PointerEvent<HTMLElement>) {
      if (pointerType === 'touch') return;
      const timer = window.setTimeout(() => {
        currentTarget.removeEventListener('pointerleave', cancel);
        if (currentTarget.isConnected) preload();
      }, 100);
      const cancel = () => window.clearTimeout(timer);
      currentTarget.addEventListener('pointerleave', cancel, { once: true });
    },
  };
}
