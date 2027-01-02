import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ServerDialog } from './ServerDialog';
import { AuthPage } from '../pages/AuthPage';
import { savedServerHost, storageSwitchError, switchLocal } from '../lib/api';
import { isTerminal, panes, windowAreas, type WindowLayout } from '../lib/chat-windows';
import { persistentWindows, widgetGeometry, type useChatWorkspace, type WorkspacePreset } from '../lib/chat-workspace';
import type { useWidgets } from '../lib/widgets';
import { ConfirmDialog } from './ConfirmDialog';
import { PopoverSurface } from './PopoverSurface';
import { Icon } from './Icon';
import s from './WorkspaceMenu.module.scss';

function Miniature({ tree }: { tree: WindowLayout }) {
  const { windows } = windowAreas(tree, 1800, 1200);
  return <svg viewBox="0 0 1800 1200" aria-hidden="true" width="32" height="22">
    {[...windows].map(([id, r]) => <rect key={id} x={r.x + 45} y={r.y + 45} width={r.width - 90} height={r.height - 90}
      rx="85" fill="currentColor" opacity={id === 'empty' ? .15 : id === 'main' ? .95 : .53} />)}
  </svg>;
}

type Edit = { action: 'save' } | { action: 'rename' | 'replace' | 'delete' | 'switch'; preset: WorkspacePreset };

function StorageSwitcher({ open, disabled, toggle, select }: {
  open: boolean; disabled: boolean; toggle: () => void; select: (local: boolean) => void;
}) {
  const { t } = useTranslation();
  const current = window.electronAPI.localSession ? 'local' : 'server';
  const host = current === 'local' ? savedServerHost() : null;
  const title = t('storageSwitch.title');
  return <div className={s.storage}>
    <button className={s.trigger} type="button" aria-expanded={open} aria-haspopup="dialog"
      title={title} disabled={disabled} onClick={toggle}>
      <Icon name={current === 'local' ? 'monitor' : 'server'} size={15} />
      <span>{t('storageSwitch.' + current)}</span><Icon name="next" size={12} />
    </button>
    <AnimatePresence>{open && <PopoverSurface role="dialog" aria-label={title} className={s.popup}>
      <strong>{title}</strong>
      <div className={s.list}>
        {['local', 'server'].map(id => <div key={id} className={s.row} data-current={id === current}>
          <button type="button" className={s.choose} aria-pressed={id === current} disabled={disabled}
            onClick={() => id === 'local' && id === current ? toggle() : select(id === 'local')}>
            <Icon name={id === 'local' ? 'monitor' : 'server'} size={16} />
            <span>{id === 'server' && current === 'local'
              ? host ? t('storageSwitch.server') + ' · ' + host : t('auth.start.server')
              : t('storageSwitch.' + id)}</span>
            {id === current && <Icon name="check" size={15} />}
          </button>
        </div>)}
      </div>
      <p>{t('storageSwitch.hint')}</p>
    </PopoverSurface>}</AnimatePresence>
  </div>;
}

export function WorkspaceMenu({ workspace, mainId, widgets, restore }: {
  workspace: ReturnType<typeof useChatWorkspace>;
  mainId: number | null;
  widgets: ReturnType<typeof useWidgets>;
  restore: (preset: WorkspacePreset) => Promise<void>;
}) {
  const { t } = useTranslation();
  const slot = document.getElementById('workspace-menu');
  const root = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<'storage' | 'layouts' | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [name, setName] = useState('');
  const { presets, setPresets, tabs, tools, windows } = workspace;
  const snapshot = useMemo(() => ({ mainId, tabs, tools, windows: persistentWindows(windows),
    widgets: widgetGeometry(widgets.data?.instances) }), [mainId, tabs, tools, windows, widgets.data?.instances]);
  const active = useMemo(() => {
    const key = ({ mainId, windows, widgets, tools, tabs }: typeof snapshot) =>
      JSON.stringify([mainId, windows, widgets, tools, tabs.map(tab => [tab.id, tab.pinned])]);
    const current = key(snapshot);
    return presets.find(item => key(item) === current);
  }, [presets, snapshot]);

  useEffect(() => {
    if (!menu && !edit) return;
    const dismiss = (event: Event) => { if (!root.current?.contains(event.target as Node)) setMenu(null); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setMenu(null);
      setEdit(undefined);
      root.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, [menu, edit]);

  const [serverOpen, setServerOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  useEffect(() => {
    const open = () => {
      if (window.electronAPI.localSession && !savedServerHost()) setConnecting(true);
    };
    window.addEventListener('chatter:connect-server', open);
    return () => window.removeEventListener('chatter:connect-server', open);
  }, []);

  if (!slot) return null;
  const selectStorage = async (local: boolean) => {
    setMenu(null);
    if (!local) {
      setServerOpen(true);
      return;
    }
    setBusy(true);
    try { await switchLocal(local, true); }
    catch (error) { toast.error(t(storageSwitchError(error)), { duration: 8000 }); }
    finally { setBusy(false); }
  };
  const apply = async (item: WorkspacePreset) => {
    setMenu(null);
    setBusy(true);
    try { await restore(item); }
    catch (error) { toast.error(error instanceof Error ? error.message : t('common.error')); }
    finally { setBusy(false); }
  };
  const ask = (next: Edit) => {
    setMenu(null);
    setName(next.action === 'save' ? '' : next.preset.name);
    setEdit(next);
  };
  const activate = (item: WorkspacePreset) => {
    const next = panes(item.windows);
    const disconnect = panes(windows).some(id => isTerminal(id) && !next.includes(id) &&
      document.querySelector('[data-chat-pane="' + id + '"] [data-terminal-active]'));
    if (disconnect) ask({ action: 'switch', preset: item });
    else void apply(item);
  };
  const commit = () => {
    if (!edit) return;
    setEdit(undefined);
    if (edit.action === 'switch') return void apply(edit.preset);
    if (edit.action === 'save') return setPresets([...presets, { ...snapshot, name: name.trim() }]);
    if (edit.action === 'delete') return setPresets(presets.filter(item => item !== edit.preset));
    setPresets(presets.map(item => item !== edit.preset ? item :
      edit.action === 'replace' ? { ...snapshot, name: item.name } : { ...item, name: name.trim() }));
  };
  const naming = edit?.action === 'save' || edit?.action === 'rename';
  const duplicate = naming && presets.some(p => (edit.action === 'save' || p !== edit.preset) &&
    p.name.toLowerCase() === name.trim().toLowerCase());

  return <>
    <AnimatePresence>
      {serverOpen && <ServerDialog key="server" onClose={() => setServerOpen(false)} />}
    </AnimatePresence>
    {connecting && <AuthPage dialog={{
      onClose: () => setConnecting(false),
      onConnected: needsPassword => {
        setConnecting(false);
        if (needsPassword) toast.info(t('storageSwitch.passwordRequired'));
        else toast.success(t('storageSwitch.signedIn'));
      },
    }} />}
    {createPortal(<div className={s.root} ref={root}>
      {window.electronAPI?.localAvailable && <StorageSwitcher open={menu === 'storage'} disabled={busy || !!edit}
        toggle={() => setMenu(menu === 'storage' ? null : 'storage')} select={selectStorage} />}
      <button className={s.trigger} type="button" aria-expanded={menu === 'layouts'} aria-haspopup="dialog"
        title={t('workspace.title')} disabled={busy || !!edit} onClick={() => setMenu(menu === 'layouts' ? null : 'layouts')}>
        <Icon name="workspace" size={15} /><span>{active?.name ?? t('workspace.layouts')}</span><Icon name="next" size={12} />
      </button>
      <AnimatePresence>{menu === 'layouts' && <PopoverSurface role="dialog" aria-label={t('workspace.title')} className={s.popup}>
        <strong>{t('workspace.title')}</strong>
        {!!presets.length && <div className={s.list}>
          {presets.map(item => <div key={item.name} className={s.row} data-current={item === active}>
            <button type="button" className={s.choose} title={item.name} aria-pressed={item === active}
              onClick={() => activate(item)}><Miniature tree={item.windows} /><span>{item.name}</span>
              {item === active && <Icon name="check" size={15} />}</button>
            {(['replace','rename','delete'] as const).map((action, index) =>
              <button type="button" key={action} title={t('workspace.' + action)} aria-label={t('workspace.' + action)}
                onClick={() => ask({ action, preset: item })}><Icon name={['refresh','edit','trash'][index]} size={14} /></button>)}
          </div>)}
        </div>}
        {!presets.length && <p>{t('workspace.hint')}</p>}
        <button type="button" className={s.save} onClick={() => ask({ action: 'save' })}>
          <Icon name="plus" size={16} />{t('workspace.save')}
        </button>
      </PopoverSurface>}</AnimatePresence>
    </div>, slot)}
    {createPortal(<AnimatePresence>{edit && <ConfirmDialog key={edit.action} open title={t('workspace.' + edit.action)}
      text={naming ? (duplicate ? t('workspace.duplicate') : undefined) :
        t('workspace.' + edit.action + 'Hint', { name })}
      confirmLabel={edit.action === 'delete' ? undefined : t(edit.action === 'switch' ? 'workspace.switch' : 'workspace.confirm')}
      confirmTone={edit.action === 'delete' ? 'danger' : 'primary'}
      confirmDisabled={naming && (!name.trim() || duplicate)}
      input={naming ? { value: name, onChange: setName, maxLength: 60, placeholder: t('workspace.placeholder') } : undefined}
      onCancel={() => setEdit(undefined)} onConfirm={commit} />}</AnimatePresence>, document.body)}
  </>;
}
