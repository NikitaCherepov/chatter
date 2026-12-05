import {
  WIDGET_ARRANGEMENT_STATE_EVENT,
  widgetArrangementActive,
  setWidgetArrangement,
} from '../lib/widget-arrangement';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWidgets } from '../lib/widgets';
import type { AppearanceProfile } from '../lib/appearance-schema';
import { WidgetSample } from './WidgetSample';
import { Icon } from './Icon';
import { Select } from './Select';
import a from './SettingsModal.module.scss';
import shared from './AppearancePanel.module.scss';
import s from './WidgetsPanel.module.scss';
export function WidgetsPanel({onArrange}:{onArrange?:()=>void}={}) {
  const { t } = useTranslation(),
    widgets = useWidgets();
  const [selected, setSelected] = useState(''),
    [profile, setProfile] = useState<AppearanceProfile>(),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [sampleError, setSampleError] = useState(''),
    [mode, setMode] = useState<'standard' | 'header' | 'side'>('standard'),
    [refresh, reload] = useState(0),
    [arranging, setArranging] = useState(widgetArrangementActive);
  useEffect(() => {
    const changed = (event: Event) => setArranging((event as CustomEvent<boolean>).detail);
    window.addEventListener(WIDGET_ARRANGEMENT_STATE_EVENT, changed);
    return () => window.removeEventListener(WIDGET_ARRANGEMENT_STATE_EVENT, changed);
  }, []);
  const projects = widgets.data?.projects ?? [],
    instances = widgets.data?.instances ?? [];
  const selectedId = projects.some((p) => p.id === selected) ? selected : projects[0]?.id;
  const project = projects.find((p) => p.id === selectedId),
    installed = instances.filter((i) => i.projectId === selectedId);
  useEffect(() => {
    if (!selectedId) return;
    let disposed = false;
    setLoading(true);
    setProfile(undefined);
    setError('');
    setSampleError('');
    window.electronAPI
      .localWidgets({ action: 'read-draft', id: selectedId, scope: widgets.scope })
      .then((value) => {
        if (!disposed) setProfile(value);
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [selectedId, widgets.scope, widgets.dataUpdatedAt, refresh]);
  async function run(action: string, params: object) {
    setBusy(true);
    setError('');
    try {
      await widgets.command(action, params);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function reloadList() {
    setError('');
    try {
      await widgets.refetch();
      reload((n) => n + 1);
    } catch (e: any) {
      setError(e.message);
    }
  }
  return (
    <section className={`${a.panel} ${s.panel}`}>
      <header className={s.header}>
        <div>
          <h2 className={a.panelTitle}>{t('widgets.title')}</h2>
          <p className={shared.hint}>{t('widgets.galleryHelp')}</p>
        </div>
        <button
          className={`${a.cancelBtn} ${s.iconButton}`}
          title={t('widgets.refresh')}
          aria-label={t('widgets.refresh')}
          onClick={() => void reloadList()}
          disabled={widgets.isFetching || busy}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M20 7v5h-5M4 17v-5h5M5 8a7 7 0 0 1 12-3l3 4M4 15l3 4a7 7 0 0 0 12-3" />
          </svg>
        </button>
      </header>
      {(error || widgets.error) && (
        <p className={s.error} role="alert">
          {error || String(widgets.error)}
        </p>
      )}
      <div className={s.arrangeRow}>
        <button
          className={a.cancelBtn}
          onClick={() => {
            setArranging(!arranging);
            setWidgetArrangement(!arranging);if(!arranging)onArrange?.();
          }}
          aria-pressed={arranging}
        >
          {t(arranging ? 'widgets.finishArrangement' : 'widgets.editArrangement')}
        </button>
        <span>{t('widgets.dragHelp')}</span>
      </div>
      <div className={s.workspace}>
        <aside className={s.library} aria-label={t('widgets.library')}>
          <div className={s.sectionHeading}>
            {t('widgets.library')}
            <span>{projects.length}</span>
          </div>
          {widgets.isLoading ? (
            <p className={shared.hint}>{t('common.loading')}</p>
          ) : (
            projects.map((item) => {
              const count = instances.filter((i) => i.projectId === item.id).length;
              return (
                <button
                  key={item.id}
                  className={s.project}
                  aria-pressed={selectedId === item.id}
                  onClick={() => setSelected(item.id)}
                >
                  <span className={s.projectIcon}>
                    <Icon
                      name={
                        item.id === 'clock'
                          ? 'calendar'
                          : item.id === 'smart-home'
                            ? 'monitor'
                            : 'avatar'
                      }
                      size={19}
                    />
                  </span>
                  <span className={s.projectInfo}>
                    <strong>{item.name}</strong>
                    <small>
                      {count ? t('widgets.instanceCount', { count }) : t('widgets.readyToAdd')}
                    </small>
                  </span>
                  <span className={s.chevron}>›</span>
                </button>
              );
            })
          )}
          {!widgets.isLoading && !projects.length && (
            <p className={shared.hint}>{t('widgets.noProjects')}</p>
          )}
        </aside>
        <div className={s.inspector}>
          {project ? (
            <>
              <div className={s.previewHeading}>
                <div>
                  <h3>{project.name}</h3>
                  <span className={s.previewLabel}>
                    <i />
                    {t('widgets.livePreview')}
                  </span>
                </div>
                <div className={s.modes} aria-label={t('widgets.previewSize')}>
                  {(['standard', 'header', 'side'] as const).map((value) => (
                    <button
                      key={value}
                      aria-pressed={mode === value}
                      onClick={() => setMode(value)}
                    >
                      {t('widgets.' + value)}
                    </button>
                  ))}
                </div>
              </div>
              <div className={s.stage} data-mode={mode} aria-label={t('widgets.livePreview')}>
                {loading ? (
                  <span className={shared.hint}>{t('common.loading')}</span>
                ) : profile?.shell && !sampleError ? (
                  <WidgetSample
                    key={selectedId + ':' + refresh + ':' + widgets.dataUpdatedAt}
                    profile={profile}
                    mode={mode}
                    onFailure={setSampleError}
                  />
                ) : (
                  <div className={s.previewError}>
                    <Icon name="code" />
                    <p>{sampleError || project.error || t('widgets.previewUnavailable')}</p>
                  </div>
                )}
              </div>
              <p className={s.sampleNote}>
                <Icon name="shield" size={14} />
                {t('widgets.sampleNote')}
              </p>
              <div className={s.addBar}>
                <p>{t('widgets.placementHelp')}</p>
                <button
                  className={a.saveBtn}
                  disabled={busy || loading || !!project.error || !profile?.shell}
                  onClick={() => void run('install', { projectId: selectedId })}
                >
                  <span aria-hidden="true">＋</span> {t('widgets.add')}
                </button>
              </div>
              {installed.length > 0 && (
                <div className={s.installed}>
                  <div className={s.sectionHeading}>
                    {t('widgets.instances')}
                    <span>{installed.length}</span>
                  </div>
                  {installed.map((instance, index) => (
                    <div className={s.instance} key={instance.id}>
                      <span className={s.instanceMark}>
                        <Icon name="monitor" size={16} />
                      </span>
                      <div className={s.instanceName}>
                        <strong>
                          {instance.name}
                          {installed.length > 1 ? ' · ' + (index + 1) : ''}
                        </strong>
                        <small>{t('widgets.' + (instance.collapsed ? 'hidden' : 'visible'))}</small>
                      </div>
                      <button
                        className={`${a.cancelBtn} ${s.iconButton}`}
                        title={t('widgets.collapse')}
                        aria-label={t('widgets.collapse')}
                        disabled={busy}
                        onClick={() =>
                          void run('layout', {
                            id: instance.id,
                            patch: { collapsed: !instance.collapsed },
                          })
                        }
                      >
                        {instance.collapsed ? '+' : '−'}
                      </button>
                      <div className={s.placement}>
                        <Select
                          value={instance.placement}
                          onChange={(value) =>
                            void run('layout', { id: instance.id, patch: { placement: value } })
                          }
                          options={(
                            ['floating', 'panel', 'top', 'composer-left', 'composer-right'] as const
                          ).map((value) => ({ value, label: t('widgets.place.' + value) }))}
                          disabled={busy}
                        />
                      </div>
                      <button
                        className={`${a.cancelBtn} ${s.iconButton}`}
                        title={t('widgets.remove')}
                        aria-label={t('widgets.remove')}
                        disabled={busy}
                        onClick={() => void run('remove', { id: instance.id })}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        >
                          <path d="M6 6l12 12M6 18 18 6" />
                        </svg>
                      </button>
                    </div>
                  ))}
                  <button
                    className={`${a.cancelBtn} ${s.update}`}
                    disabled={busy || loading || !!project.error}
                    onClick={() => void run('install', { projectId: selectedId, updateOnly: true })}
                  >
                    {t('widgets.update')}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className={s.empty}>
              <Icon name="avatar" size={32} />
              <p>{t('widgets.selectWidget')}</p>
            </div>
          )}
        </div>
      </div>
      <details className={s.files}>
        <summary>
          <Icon name="code" size={14} />
          {t('widgets.projectFiles')}
        </summary>
        <p>{t('widgets.filesHelp')}</p>
        <code>{widgets.data?.directory}</code>
      </details>
    </section>
  );
}
