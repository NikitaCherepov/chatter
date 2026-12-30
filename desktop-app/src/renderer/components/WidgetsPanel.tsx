import { useExtensionSearch } from './ExtensionSearch';
import { useThemeLibrary } from '../lib/theme-library';
import { useThemePackageSettings } from '../lib/appearance-service';
import { ThemeLibrary, ThemeTransferProgress, ThemeActions, LibraryActions } from './ThemeLibrary';
import { ExtensionHeader, ExtensionPanel } from './ExtensionHeader';
import menuStyle from './TextContextMenu.module.scss';
import { Loader } from './Loader';
import { WIDGET_SHAPES } from "../../main/widget-shape";
import { widgetPlacementOptions } from "../lib/widget-arrangement";
import {
  WIDGET_ARRANGEMENT_STATE_EVENT,
  widgetArrangementActive,
  setWidgetArrangement,
} from '../lib/widget-arrangement';
import { WindowChoices } from "./ChatWindowPicker";
import { widgetPaneId } from "../lib/chat-windows";
import { useContext, useEffect, useRef, useState } from 'react';
import { APPEARANCE_ASSET_LIMITS } from '../../main/appearance-project';
import { useTranslation } from 'react-i18next';
import { useWidgets } from '../lib/widgets';
import { WidgetImage } from './WidgetImage';
import { starterCover } from '../assets/starter-widgets/covers';
import { openWidgetPreview } from '../lib/widget-preview';
import { Icon } from './Icon';
import { Button } from './UiPrimitives';
import { Select } from './Select';
import { ConfirmDialog } from './ConfirmDialog';
import a from './SettingsModal.module.scss';
import shared from './AppearancePanel.module.scss';
import s from './WidgetsPanel.module.scss';
export function WidgetsPanel({onArrange, initialProjectId, initialUpdates}:{initialUpdates?:boolean; onArrange?:()=>void; initialProjectId?:string}={}) {
  const { t } = useTranslation(),
    widgets = useWidgets();
  const workspace = useContext(WindowChoices);
  const [selected, setSelected] = useState(initialProjectId ?? ''),
    [localBusy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null),
    [arranging, setArranging] = useState(widgetArrangementActive);
  useEffect(() => {
    const changed = (event: Event) => setArranging((event as CustomEvent<boolean>).detail);
    window.addEventListener(WIDGET_ARRANGEMENT_STATE_EVENT, changed);
    return () => window.removeEventListener(WIDGET_ARRANGEMENT_STATE_EVENT, changed);
  }, []);
  const projects = widgets.data?.projects ?? [],
    instances = widgets.data?.instances ?? [];
  const library = useThemeLibrary(widgets.data, { kind: 'widget', scope: widgets.scope, select: setSelected });
  const search = useExtensionSearch(t('widgets.library'), projects.filter(p => library.updateFor(p)).map(p => p.id), initialUpdates);
  const visibleProjects = projects.filter(search.matches);
  const selectedId = visibleProjects.some((p) => p.id === selected) ? selected : visibleProjects[0]?.id;
  const project = projects.find((p) => p.id === selectedId),
    installed = instances.filter((i) => i.projectId === selectedId);
  const portrait = starterCover(project);
  const downloadsDisabled = useThemePackageSettings().data?.downloadsAllowed === false;
  const local = library.view === 'local';
  const busy = localBusy || library.busy;
  const update = project && library.updateFor(project);
  const publication = project && library.publicationFor(project);
  const fileInput = useRef<HTMLInputElement>(null);
  const selectedProject = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (local && selected) selectedProject.current?.scrollIntoView({ block: 'nearest' });
  }, [local, selected, selectedId]);
  async function perform(operation: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const run = (action: string, params: object) => perform(() => widgets.command(action, params));
  const importFile = (file: File) => perform(async () => {
    if (file.size > APPEARANCE_ASSET_LIMITS.archiveBytes)
      throw new Error(t('widgets.archiveTooLarge', { size: APPEARANCE_ASSET_LIMITS.archiveBytes / 1024 ** 2 }));
    try {
      const id = await widgets.importBundle(new Uint8Array(await file.arrayBuffer()));
      search.clear();
      setSelected(id);
    } catch (error) {
      console.error('Widget import failed', error);
      throw new Error(t('widgets.importFailed'));
    }
  });
  const exportFile = (projectId: string) => perform(async () => {
    const bytes = await window.electronAPI.localWidgets({ action: 'export-bundle', scope: widgets.scope, projectId });
    await window.electronAPI.saveFile(projectId + '.zip', new Uint8Array(bytes).buffer);
  });
  return (
    <ExtensionPanel section="widgets" className={s.panel}>
      <ExtensionHeader section="widgets" library={library} disabled={busy} onSwitch={() => { search.clear(); setError(''); }}>
        <input ref={fileInput} hidden type="file" accept=".zip,application/zip" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void importFile(file);
        }} />
        <button type="button" className={a.cancelBtn} disabled={busy} onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={15} />{t('widgets.importZip')}
        </button>
        <button type="button" className={a.saveBtn} title={t('widgets.dragHelp')}
          disabled={busy}
          onClick={() => {
            setArranging(!arranging);
            setWidgetArrangement(!arranging);
            if (!arranging) onArrange?.();
          }}
          aria-pressed={arranging}
        >
          <Icon name="widgets" size={15} />
          {t(arranging ? 'widgets.finishArrangement' : 'widgets.editArrangement')}
        </button>
      </ExtensionHeader>
      <ThemeLibrary library={library} downloadsDisabled={downloadsDisabled} />
      {local && <>
        {(error || widgets.error) && (
          <p className={s.error} role="alert">
            {error || String(widgets.error)}
          </p>
        )}
        {widgets.isLoading && <Loader>{t('common.loading')}</Loader>}
        {!widgets.isLoading && !widgets.error && !projects.length && <p className={shared.hint}>{t('widgets.noProjects')}</p>}
        {!!projects.length && search.input}
        {!!projects.length && !visibleProjects.length && <p role="status" className={shared.hint}>{t('common.nothingFound')}</p>}
        {project && <div className={s.workspace}>
          <aside className={s.library} aria-label={t('widgets.library')}>
            <div className={s.sectionHeading}>
              {t('widgets.library')}
              <span>{visibleProjects.length}</span>
            </div>
            {visibleProjects.map((item) => {
              const saved = instances.filter(i => i.projectId === item.id);
              const count = saved.filter(i => !i.collapsed).length;
              const cover = starterCover(item);
              return (
                <button
                  key={item.id}
                  ref={selectedId === item.id ? selectedProject : undefined}
                  className={s.project}
                  aria-pressed={selectedId === item.id}
                  disabled={library.busy}
                  onClick={() => setSelected(item.id)}
                >
                  <span className={s.projectIcon}>
                    <WidgetImage src={cover}><Icon
                      name={
                        item.id === 'clock'
                          ? 'calendar'
                          : item.id === 'smart-home'
                            ? 'monitor'
                            : 'avatar'
                      }
                      size={19}
                    /></WidgetImage>
                  </span>
                  <span className={s.projectInfo}>
                    <strong>{item.name}</strong>
                    <small className={library.updateFor(item) || item.installed && item.pending ? s.notice : undefined}>
                      {library.updateFor(item) ? t('appearance.library.newVersion') : item.installed && item.pending ? t('appearance.draftChanged') : saved.length ? t('widgets.instanceCount', { count }) : t(item.builtin ? 'skills.builtIn' : 'widgets.readyToAdd')}
                    </small>
                  </span>
                  <span className={s.chevron}>›</span>
                </button>
              );
            })}
          </aside>
          <div className={s.inspector}>
            <div className={s.projectHeader}>
              <div className={s.projectTitle}>
                <h3 className={s.projectHeading}>{project.name}</h3>
                {project.installed && project.pending && <span className={s.updateBadge}>{t('appearance.draftChanged')}</span>}
              </div>
              <div className={s.projectActions}>
                {project.installed && <Button variant="ghost" className={s.previewButton} disabled={busy}
                  onClick={() => openWidgetPreview({ projectId: project.id, scope: widgets.scope })}>
                  {t(project.pending ? 'appearance.library.reviewDraft' : 'appearance.preview')}
                </Button>}
                {publication && <Button variant="ghost" className={s.previewButton} disabled={busy}
                  onClick={() => library.confirm(publication)}>{t('appearance.library.publishUpdate')}</Button>}
                <ThemeActions label={t('common.actions') + ' · ' + project.name}>{() => <>
                  <LibraryActions library={library} profile={project} disabled={busy || (!project.installed && !!project.error)} />
                  <button type="button" className={menuStyle.item} disabled={busy} onClick={() => void exportFile(project.id)}>
                    {t(project.installed && project.pending ? 'widgets.exportInstalled' : 'widgets.exportZip')}
                  </button>
                  <button type="button" className={menuStyle.item} disabled={busy} onClick={() => setDeleting({ id: project.id, name: project.name })}>
                    {t('common.delete')}
                  </button>
                </>}</ThemeActions>
              </div>
            </div>
            {library.transfer?.id === project.id ? <ThemeTransferProgress {...library.transfer} /> : update &&
              <div className={s.serverUpdate}>
                <span className={shared.hint}>{t('appearance.library.newVersion')}</span>
                <Button disabled={busy} onClick={() => library.pull(project, update)}>{t('appearance.library.pull')}</Button>
              </div>}
            {project.error && <p className={s.error} role="alert">{project.error}</p>}
            {portrait && !installed.length && (!project.pending || !project.installed) && <WidgetImage className={s.portrait} src={portrait} />}
            <div className={s.addBar}>
              <p>{t('widgets.placementHelp')}</p>
              <button
                className={a.saveBtn}
                disabled={busy || (!project.installed && !!project.error)}
                onClick={() => project.installed ? void run('install', { projectId: selectedId, installedOnly: true }) : openWidgetPreview({ projectId: project.id, scope: widgets.scope })}
              >
                {project.installed ? <><span aria-hidden="true">＋</span> {t('widgets.add')}</> : t('appearance.preview')}
              </button>
            </div>
            {installed.length > 0 && (
              <div className={s.installed}>
                <div className={s.sectionHeading}>
                  {t('widgets.instances')}
                  <span>{installed.length}</span>
                </div>
                {installed.map((instance, index) => {
                  const id = widgetPaneId(instance.id);
                  const inPane = workspace?.openIds.includes(id);
                  return (
                  <div className={s.instance} key={instance.id}>
                    <span className={s.instanceMark}>
                      <Icon name="monitor" size={16} />
                    </span>
                    <div className={s.instanceName}>
                      <strong>
                        {instance.name}
                        {installed.length > 1 ? ' · ' + (index + 1) : ''}
                      </strong>
                      <small>{t(instance.collapsed ? 'widgets.hidden' : instance.overlayOnly ? 'themePermissions.activeWidget' : inPane ? 'workspace.inPane' : 'widgets.place.' + instance.placement)}</small>
                    </div>
                    <button
                      className={`${a.cancelBtn} ${s.iconButton}`}
                      title={t(instance.collapsed ? 'widgets.showInstance' : 'widgets.hideInstance')}
                      aria-label={t(instance.collapsed ? 'widgets.showInstance' : 'widgets.hideInstance')}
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
                    {!instance.overlayOnly && <>
                    <div className={s.placement}>
                      <Select
                        ariaLabel={t("widgets.placement")}
                        value={inPane ? 'workspace' : instance.placement}
                        onChange={value => {
                          if (value === 'workspace') workspace?.dockTool(id);
                          else if (inPane) workspace?.releaseWidget(id, { placement: value });
                          else void run('layout', { id: instance.id, patch: { placement: value } });
                        }}
                        options={[
                          ...(workspace?.widgets.has(id) && !instance.collapsed ? [{ value: 'workspace', label: t('workspace.inPane') }] : []),
                          ...widgetPlacementOptions(window.electronAPI.platform).map(value => ({ value, label: t('widgets.place.' + value) })),
                        ]}
                        disabled={busy}
                      />
                    </div>
                    <div className={s.placement}>
                      <Select
                        ariaLabel={t("widgets.shape")}
                        value={instance.shape ?? "auto"}
                        onChange={(shape) => void run("layout", { id: instance.id, patch: { shape } })}
                        options={WIDGET_SHAPES.map(value => ({ value, label: t("widgets.shapes." + value) }))}
                        disabled={busy || inPane}
                      />
                    </div>
                    </>}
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
                ); })}
              </div>
            )}
          </div>
        </div>}
        <details className={s.files}>
          <summary>
            <Icon name="code" size={14} />
            {t('widgets.projectFiles')}
          </summary>
          <p>{t('widgets.filesHelp')}</p>
          <code>{widgets.data?.directory}</code>
        </details>
      </>}
      {deleting && <ConfirmDialog open
        title={t('widgets.deleteProjectTitle', { name: deleting.name })}
        text={t('widgets.deleteProjectHelp')}
        confirmDisabled={busy}
        onCancel={() => { if (!busy) setDeleting(null); }}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          void perform(async () => {
            await widgets.command('delete-project', { projectId: target.id });
            library.forget(target.id);
          });
        }}
      />}
    </ExtensionPanel>
  );
}
