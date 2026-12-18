import { Loader } from './Loader';
import { toast } from 'sonner';
import { useDndMonitor, useDraggable } from '@dnd-kit/core';
import { modalVariants } from '../lib/dialog-motion';
import { WindowGrip } from './ChatWindowPicker';
import floating from './FloatingWidget.module.scss';
import { useEffect, useId, useRef, useState, type CSSProperties, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import Slider from './Slider';
import { Icon } from './Icon';
import rows from './RestrictionsSettings.module.scss';
import { SegmentedControl } from './SegmentedControl';
import { Select } from './Select';
import { ConfirmDialog } from './ConfirmDialog';
import { ConfirmationCard } from './ConfirmationCard';
import {
  CHAT_LAYOUT_OPTIONS, CHAT_LAYOUT_SIDEBAR_WIDTH, DEFAULT_CHAT_LAYOUT, MAX_CHAT_LAYOUT_PROFILES,
  type ChatLayout, type ChatLayoutProfile, type ChatLayoutCommand,
} from '../lib/chat-layout-schema';
import type { ChatLayouts } from '../lib/chat-layout-service';
import s from './ChatLayoutPanel.module.scss';
import settings from './SettingsModal.module.scss';

export type ChatLayoutProposal = { proposal_id: string; profile: ChatLayoutProfile };

const templates = {
  classic: DEFAULT_CHAT_LAYOUT,
  workspace: { ...DEFAULT_CHAT_LAYOUT, chatSide: 'top', tools: 'toolbar' },
  reading: {
    ...DEFAULT_CHAT_LAYOUT, tools: 'header', column: 'reading',
    chatList: 'compact', headerDetails: 'minimal',
  },
  wide: {
    ...DEFAULT_CHAT_LAYOUT, chatSide: 'right', composer: 'docked', column: 'wide', messages: 'bubbles',
  },
} satisfies Record<string, ChatLayout>;

const fields = Object.keys(CHAT_LAYOUT_OPTIONS) as (keyof ChatLayout)[];
const groups = {
  list: ['chatSide', 'sidebarWidth', 'chatList'],
  conversation: ['column', 'messages', 'composer'],
  interface: ['headerDetails', 'tools'],
} as const;
const standardId = '@standard';

function sameLayout(first: ChatLayoutProfile, second: ChatLayoutProfile) {
  return first.name.trim() === second.name && first.sidebarWidth === second.sidebarWidth
    && fields.every(key => first[key] === second[key]);
}

function LayoutSample({ layout }: { layout: ChatLayout & { sidebarWidth?: number } }) {
  const width = layout.sidebarWidth ?? CHAT_LAYOUT_SIDEBAR_WIDTH.default;
  return (
    <div aria-hidden="true" className={s.sample}
      data-side={layout.chatSide} data-tools={layout.tools} data-composer={layout.composer}
      data-column={layout.column} data-list={layout.chatList} data-messages={layout.messages}
      data-header={layout.headerDetails}
      style={{ '--sample-side': `${width / 14}%` } as CSSProperties}>
      <div className={s.sampleList}><i /><i /><i /><i /><i /></div>
      <div className={s.sampleChat}>
        <div className={s.sampleHeader}><i /><i /><i /><b /><b /></div>
        <div className={s.sampleThread}>
          <div className={s.sampleExchange}><i /><i /><i /></div>
          <div className={s.sampleExchange}><i /><i /></div>
          <div className={s.sampleInput}><i /><b /></div>
        </div>
      </div>
      <div className={s.sampleTools}><i /><i /><i /></div>
    </div>
  );
}

export function ChatLayoutPanel({ layouts, onEdit, initialProfileId }: {
  layouts: ChatLayouts;
  initialProfileId?: string;
  onEdit: (profile: ChatLayoutProfile) => void;
}) {
  const { t } = useTranslation();
  const { state, saving } = layouts;
  const [selection, setSelection] = useState(initialProfileId);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  function create(template: keyof typeof templates) {
    onEdit({
      ...templates[template], id: crypto.randomUUID(), revision: 0,
      name: t(`chatLayout.templates.${template}`), sidebarWidth: CHAT_LAYOUT_SIDEBAR_WIDTH.default,
    });
  }

  async function change(command: ChatLayoutCommand) {
    setError('');
    try {
      await layouts.change(command);
      setSelection(undefined);
      setDeleting(false);
    } catch {
      setError(t('chatLayout.failed'));
    }
  }

  if (!state) return layouts.failed
    ? <div className={s.section}>
        <p role="alert" className={s.error}>{t('chatLayout.loadFailed')}</p>
        <button type="button" className={settings.cancelBtn} onClick={() => void layouts.retry()}>{t('chatLayout.retry')}</button>
      </div>
    : <Loader>{t('chatLayout.loading')}</Loader>;

  const saved = state.profiles.find(item => item.id === (selection ?? state.activeId));
  const active = (saved?.id ?? null) === state.activeId;
  const atLimit = state.profiles.length >= MAX_CHAT_LAYOUT_PROFILES;
  const profiles = [
    { value: standardId, label: t('chatLayout.standard') },
    ...state.profiles.map(item => ({
      value: item.id, label: item.name,
      hint: item.id === state.activeId ? t('chatLayout.active') : undefined,
    })),
  ];

  return (
    <div className={s.section}>
      <div className={s.picker}>
        <Select options={profiles} value={saved?.id ?? standardId} ariaLabel={t('chatLayout.profiles')}
          disabled={saving} onChange={value => { setSelection(value); setError(''); }} />
        <button type="button" data-settings-editor="chatLayout" className={settings.cancelBtn} disabled={saving || (!saved && atLimit)}
          onClick={() => saved ? onEdit(saved) : create('classic')}>
          {t('chatLayout.configure')}
        </button>
        <button type="button" className={settings.saveBtn} disabled={saving || active}
          onClick={() => void change({ action: 'activate', id: saved?.id ?? null, revision: state.revision })}>
          {t('chatLayout.apply')}
        </button>
        {saved && <button type="button" className={`${settings.cancelBtn} ${s.delete}`} disabled={saving}
          title={t('common.delete')} aria-label={t('common.delete')} onClick={() => setDeleting(true)}>
          <Icon name="trash" size={16} />
        </button>}
      </div>
      {active && <p className={s.hint} role="status">{t('chatLayout.active')}</p>}
      {error && !deleting && <p role="alert" className={s.error}>{error}</p>}
      <section className={rows.group}>
        <h3>{t('chatLayout.newProfile')}</h3>
        <div className={s.templates}>
          {Object.entries(templates).map(([key, template]) => (
            <button type="button" className={s.template} key={key} disabled={saving || atLimit}
              onClick={() => create(key as keyof typeof templates)}>
              <LayoutSample layout={template} />
              <span>{t(`chatLayout.templates.${key}`)}</span>
            </button>
          ))}
        </div>
      </section>
      {atLimit && <p className={s.hint}>{t('chatLayout.limit')}</p>}
      <AnimatePresence>
        {deleting && saved && (
          <ConfirmDialog open title={t('chatLayout.deleteTitle', { name: saved.name })}
            text={error || (active ? t('chatLayout.deleteActive') : undefined)} confirmDisabled={saving}
            onCancel={() => { setDeleting(false); setError(''); }}
            onConfirm={() => void change({ action: 'delete', id: saved.id, revision: state.revision })} />
        )}
      </AnimatePresence>
    </div>
  );
}

export function ChatLayoutEditor({ layouts, draft, onChange, onClose }: {
  layouts: ChatLayouts;
  draft: ChatLayoutProfile;
  onChange: (draft: ChatLayoutProfile) => void;
  onClose: (profileId?: string) => void;
}) {
  const { t } = useTranslation();
  const { state, saving } = layouts;
  const [error, setError] = useState('');
  const nameId = useId();
  const [closing, setClosing] = useState<{ profileId?: string }>();
  const dragId = useId();
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const { attributes, listeners, setNodeRef, isDragging, transform } = useDraggable({
    id: dragId, data: { floating: true },
  });
  useDndMonitor({
    onDragEnd({ active, delta }) {
      const rect = active.rect.current.initial;
      if (active.id === dragId && rect) setPosition({ x: rect.left + delta.x, y: rect.top + delta.y });
    },
  });
  const saved = state?.profiles.find(item => item.id === draft.id);
  const cancel = () => setClosing({ profileId: saved?.id });
  const active = state?.activeId === draft.id;
  const stale = (saved?.revision ?? 0) !== draft.revision;
  const dirty = !saved || !sameLayout(draft, saved);
  const atLimit = (state?.profiles.length ?? 0) >= MAX_CHAT_LAYOUT_PROFILES;
  const disabled = !state || saving || stale || !draft.name.trim() || (!saved && atLimit);
  const widthLabel = t(draft.chatSide === 'top' ? 'chatLayout.libraryWidth' : 'chatLayout.width');

  async function save(apply: boolean) {
    if (!state || disabled) return;
    setError('');
    try {
      const profile = !apply && active ? {
        ...draft, id: crypto.randomUUID(), revision: 0,
        name: draft.name.trim() === saved?.name ? t('chatLayout.copyOf', { name: draft.name }).slice(0, 80) : draft.name,
      } : draft;
      await layouts.change(apply && !dirty
        ? { action: 'activate', id: draft.id, revision: state.revision }
        : { action: 'save', profile, apply });
      if (!apply) toast.success(t('chatLayout.saved', { name: profile.name.trim() }));
      setClosing({ profileId: profile.id });
    } catch {
      setError(t('chatLayout.failed'));
    }
  }

  return (
    <motion.div ref={setNodeRef} className={`${floating.floating} ${s.editor}`} data-native-overlay
      role="dialog" aria-label={t('chatLayout.title')} inert={!!closing}
      variants={modalVariants} initial="hidden" animate={closing ? 'exit' : 'visible'}
      onAnimationComplete={phase => { if (phase === 'exit' && closing) onClose(closing.profileId); }}
      style={{
        '--editor-x': position && `${position.x}px`,
        '--editor-y': position && `${position.y}px`,
        translate: transform ? `${transform.x}px ${transform.y}px` : undefined,
      } as CSSProperties}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || isDragging || saving) return;
        event.stopPropagation();
        cancel();
      }}>
      <div className={floating.header}>
        <div className={floating.dragHandle} {...attributes} {...listeners}>
          <WindowGrip />
          <span className={floating.headerTitle}>{t('chatLayout.title')}</span>
        </div>
        <div className={floating.headerBtns}>
          <button type="button" className={floating.modeBtn} disabled={saving} onClick={cancel} aria-label={t('common.close')}>
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>
      <div className={s.editorBody}>
        <p className={s.hint}>{t('chatLayout.livePreview')}</p>
        <label className={s.field} htmlFor={nameId}>
          <span className={rows.label}>{t('chatLayout.name')}</span>
          <input autoFocus className={settings.fieldInput} id={nameId} value={draft.name} maxLength={80}
            disabled={saving} onChange={event => onChange({ ...draft, name: event.target.value })} />
        </label>
        {Object.entries(groups).map(([group, keys]) => (
          <section key={group} className={rows.group}>
            <h3>{t('chatLayout.groups.' + group)}</h3>
            {keys.map(key => {
              const label = key === 'sidebarWidth' ? widthLabel : t('chatLayout.fields.' + key);
              return (
                <div key={key} className={s.field} data-settings-field={key}>
                  <span className={rows.label}>{label}</span>
                  {key === 'sidebarWidth' ? (
                    <div className={s.width}>
                      <Slider mode="numeric" layout="standalone" label={label} disabled={saving}
                        min={CHAT_LAYOUT_SIDEBAR_WIDTH.min} max={CHAT_LAYOUT_SIDEBAR_WIDTH.max} step={1}
                        value={draft.sidebarWidth} onChange={value => onChange({ ...draft, sidebarWidth: value ?? draft.sidebarWidth })} />
                      <output>{draft.sidebarWidth} px</output>
                    </div>
                  ) : (
                    <SegmentedControl accent label={label} disabled={saving} value={draft[key]}
                      options={CHAT_LAYOUT_OPTIONS[key].map(value => ({ value, label: t('chatLayout.options.' + value) }))}
                      onChange={value => onChange({ ...draft, [key]: value })} />
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <footer className={s.editorFooter}>
        {(stale || error || (!saved && atLimit)) && <p role="alert" className={s.error}>
          {stale ? t('chatLayout.stale') : error || t('chatLayout.limit')}
        </p>}
        <div className={s.actions}>
          <button type="button" className={settings.cancelBtn} disabled={saving} onClick={cancel}>
            {t('common.cancel')}
          </button>
          <button type="button" className={settings.cancelBtn} disabled={disabled || !dirty || (active && atLimit)}
            onClick={() => void save(false)}>{t(active ? 'chatLayout.copy' : 'chatLayout.save')}</button>
          <button type="button" className={settings.saveBtn} disabled={disabled || (active && !dirty)}
            onClick={() => void save(true)}>{t(dirty ? 'chatLayout.saveApply' : 'chatLayout.apply')}</button>
        </div>
      </footer>
    </motion.div>
  );
}

export function ChatLayoutConfirmation({ proposal, layouts, onPreview, onResolved, ...queueProps }: {
  proposal: ChatLayoutProposal;
  layouts: ChatLayouts;
  onPreview: () => void;
  onResolved: () => void;
} & Pick<ComponentProps<typeof ConfirmationCard>, 'queueControl' | 'onBusyChange'>) {
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const { profile } = proposal;
  const active = profile.id === layouts.state?.activeId;
  const stale = (layouts.state?.profiles.find(item => item.id === profile.id)?.revision ?? 0) !== profile.revision;

  async function save(apply: boolean) {
    setError('');
    try {
      const variant = !apply && active ? { ...profile, id: crypto.randomUUID(), revision: 0 } : profile;
      await layouts.change({ action: 'save', profile: variant, apply });
      onResolved();
    } catch {
      setError(t('chatLayout.failed'));
    }
  }

  return (
    <ConfirmationCard {...queueProps} id={proposal.proposal_id} title={t('chatLayout.proposal')} actions={
      <>
        <button type="button" className={settings.cancelBtn} onClick={onPreview} disabled={layouts.saving || stale || !layouts.state}>{t('chatLayout.preview')}</button>
        <button type="button" className={settings.cancelBtn} disabled={layouts.saving || stale || !layouts.state}
          onClick={() => void save(false)}>{t(active ? 'chatLayout.copy' : 'chatLayout.save')}</button>
        <button type="button" className={settings.saveBtn} disabled={layouts.saving || stale || !layouts.state}
          onClick={() => void save(true)}>{t('chatLayout.saveApply')}</button>
        <button type="button" className={settings.cancelBtn} disabled={layouts.saving}
          onClick={onResolved}>{t('chatLayout.dismiss')}</button>
      </>
    }>
      <div className={s.section}>
        <strong>{profile.name}</strong>
        <LayoutSample layout={profile} />
        {(error || (stale && layouts.state)) && <p role="alert" className={s.error}>{error || t('chatLayout.stale')}</p>}
      </div>
    </ConfirmationCard>
  );
}

export function ChatLayoutPreviewBar({ profile, layouts, onApply, onClose, fromSettings }: {
  profile: ChatLayoutProfile;
  layouts: ChatLayouts;
  onApply: () => void;
  onClose: () => void;
  fromSettings: boolean;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState('');
  const bar = useRef<HTMLElement>(null);
  useEffect(() => { bar.current?.focus({ preventScroll: true }); }, []);
  const state = layouts.state;
  const saved = state?.profiles.find(item => item.id === profile.id);
  const stale = (saved?.revision ?? 0) !== profile.revision;
  const unchanged = Boolean(saved && sameLayout(profile, saved));
  const active = unchanged && state?.activeId === profile.id;

  return (
    <aside ref={bar} className={s.previewBar} tabIndex={-1} aria-label={t('chatLayout.previewTitle')}
      onKeyDown={event => {
        if (event.key !== 'Escape' || layouts.saving) return;
        event.stopPropagation();
        onClose();
      }}>
      <div className={s.previewText}>
        <small>{t('chatLayout.previewTitle')}</small>
        <strong>{profile.name}</strong>
      </div>
      <div className={s.actions}>
        <button type="button" className={settings.cancelBtn} disabled={layouts.saving} onClick={onClose}>
          {t(fromSettings ? 'chatLayout.backToEditor' : 'chatLayout.endPreview')}
        </button>
        <button type="button" className={settings.saveBtn} disabled={layouts.saving || stale || !state || active}
          onClick={async () => {
            if (!state) return;
            setError('');
            try {
              await layouts.change(unchanged
                ? { action: 'activate', id: profile.id, revision: state.revision }
                : { action: 'save', profile, apply: true });
              onApply();
            } catch {
              setError(t('chatLayout.failed'));
            }
          }}>{t(unchanged ? 'chatLayout.apply' : 'chatLayout.saveApply')}</button>
      </div>
      {(error || (stale && layouts.state)) && <p className={s.error} role="alert">{error || t('chatLayout.stale')}</p>}
    </aside>
  );
}
