import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SkillEntry, SkillDraft, SkillChange } from '../../main/local-skills';
import { SkillChanges } from './SkillChanges';
import type { SkillFile, SkillPackage } from '../../main/skill-package';
import { captureDesktopRequestScope, localSkillScope, syncLocalSkills } from '../lib/api';
import { normalizeSettingsSearch } from '../lib/settings-navigation';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Loader } from './Loader';
import { Select } from './Select';
import shared from './SettingsModal.module.scss';
import toggle from './MemoryPopover.module.scss';
import s from './MacroSettings.module.scss';
import styles from './SkillSettings.module.scss';

function SkillPreview({ files }: { files: SkillFile[] }) {
  const { t } = useTranslation();
  const [path, setPath] = useState('SKILL.md');
  const file = files.find(item => item.path === path) ?? files[0];
  return <div className={`${s.result} ${styles.skill__preview}`}>
    {files.length > 1
      ? <div className={s.subhead}><Select value={file.path} ariaLabel={t('skills.files')} onChange={setPath} searchable={files.length > 6}
          options={files.map(item => ({ value: item.path, label: item.path }))} /></div>
      : <h4>SKILL.md</h4>}
    <pre key={file.path}>{file.text}</pre>
  </div>;
}

export function SkillSettings() {
  const { t } = useTranslation();
  const skills = window.electronAPI?.skills;
  const scope = skills && localSkillScope();
  return <div className={`${shared.panel} ${s.panel}`}>
    <div className={shared.panelTitle}>{t('settings.sections.skills')}</div>
    {!scope ? <p className={s.intro}>{t('skills.desktop')}</p>
      : <SkillCatalog key={scope} scope={scope} />}
  </div>;
}

function SkillCatalog({ scope }: { scope: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const api = window.electronAPI.skills;
  const key = ['skills', scope];
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<SkillPackage | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<SkillEntry | SkillDraft | null>(null);
  const list = useQuery({ queryKey: key, queryFn: () => api.list(scope), retry: false });
  const saved = useQuery({ queryKey: [...key, 'drafts'], queryFn: () => api.drafts(scope), retry: false });
  useEffect(() => {
    const refresh = () => {
      // The applied/discarded draft no longer exists. Only refetch the two lists.
      void client.invalidateQueries({ queryKey: ['skills', scope], exact: true });
      void client.invalidateQueries({ queryKey: ['skills', scope, 'drafts'], exact: true });
    };
    window.addEventListener('skills-changed', refresh);
    return () => window.removeEventListener('skills-changed', refresh);
  }, [scope, client]);
  const entries = list.data ?? [];
  const search = normalizeSettingsSearch(query);
  const visible = entries.filter(item => normalizeSettingsSearch(item.name + ' ' + item.description).includes(search));
  const drafts = (saved.data ?? []).filter(item => normalizeSettingsSearch(item.name).includes(search));
  const active = drafts.find(item => item.id === selectedId) ?? (!visible.length ? drafts[0] : undefined);
  const selected = active ? undefined : visible.find(item => item.id === selectedId) ?? visible[0];
  const pending = saved.data?.find(d => d.replaceId === selected?.id);
  const review = useQuery({
    queryKey: [...key, 'review', active?.id], enabled: !!active && !draft, gcTime: 0, retry: false,
    queryFn: () => api.review(scope, active!.id),
  });
  const previous = draft && entries.find(item => item.name.toLowerCase() === draft.name.toLowerCase());
  const preview = useQuery({
    queryKey: [...key, selected?.id, selected?.revision], enabled: !!selected && !draft, gcTime: 0, retry: false,
    queryFn: () => api.preview(scope, selected!.id),
  });

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await action(); }
    catch (error) {
      const code = /skill_(invalid|size|missing|multiple|changed|draft_exists)\b/.exec(String(error))?.[1];
      if (code === 'changed') void client.invalidateQueries({ queryKey: key });
      toast.error(t('skills.' + (code || 'failed')));
    } finally { setBusy(false); }
  }
  const choose = (folder: boolean) => perform(async () => {
    const picked = await api.choose(folder);
    if (picked) setDraft(picked);
  });
  const change = (request: SkillChange) => perform(async () => {
    const current = captureDesktopRequestScope();
    const updated = await api.change(scope, request);
    if (!current()) return;
    client.setQueryData(key, updated);
    if (request.action === 'save' || request.action === 'stage') {
      setQuery('');
      const items = request.action === 'stage' ? (await saved.refetch()).data : updated;
      setSelectedId(items?.find(item => item.name === request.name)?.id ?? '');
      setDraft(null);
    } else if (request.action === 'apply' || request.action === 'discard') {
      setSelectedId(updated.find(item => item.name === active?.name)?.id ?? '');
    }
    setDeleting(null);
    window.dispatchEvent(new CustomEvent('skills-changed', { detail: { scope, id: 'id' in request ? request.id : undefined } }));
    await syncLocalSkills();
  });
  const edit = (entry: SkillEntry) => perform(async () => {
    const { result } = await api.manage(scope, { action: 'edit', id: entry.id });
    await saved.refetch();
    setQuery('');
    setSelectedId(String(result.draft_id));
  });
  const folder = (id: string) => perform(() => api.folder(scope, id));

  if (list.isPending) return <Loader>{t('common.loading')}</Loader>;
  if (list.isError) return <div className={s.empty}>{t('skills.failed')} <button className={shared.cancelBtn} onClick={() => void list.refetch()}>{t('skills.retry')}</button></div>;
  return <>
    <p className={s.intro}>{t('skills.help')}</p>
    <div className={s.workspace}>
      <aside className={s.catalog} aria-label={t('settings.sections.skills')}>
        <button type="button" className={shared.saveBtn} disabled={busy || !!draft} onClick={() => void choose(false)}>{t('skills.import')}</button>
        <button type="button" className={shared.cancelBtn} disabled={busy || !!draft} onClick={() => void choose(true)}>{t('skills.folder')}</button>
        {!!(entries.length || saved.data?.length) && <input type="search" className={shared.fieldInput} aria-label={t('skills.search')} placeholder={t('skills.search')} value={query} onChange={event => setQuery(event.target.value)} />}
        <div className={s.list}>
          {saved.isError && <button className={shared.cancelBtn} onClick={() => void saved.refetch()}>{t('skills.retry')}</button>}
          {!!drafts.length && <div className={styles.skill__group}>{t('skills.drafts')}</div>}
          {drafts.map(item => <button type="button" key={item.id} disabled={busy || !!draft}
            aria-pressed={active === item && !draft} className={`${s.item} ${active === item && !draft ? s.active : ''}`}
            onClick={() => setSelectedId(item.id)}>
            <Icon name="edit" size={17} />
            <span><strong title={item.name}>{item.name}</strong><span className={s.meta}>{t(item.replaceId ? 'skills.update' : 'skills.new')}</span></span>
          </button>)}
          {!!drafts.length && !!visible.length && <div className={styles.skill__group}>{t('skills.installed')}</div>}
          {visible.map(item => <button type="button" key={item.id} disabled={busy || !!draft}
            aria-pressed={selected === item && !draft} className={`${s.item} ${selected === item && !draft ? s.active : ''}`}
            onClick={() => setSelectedId(item.id)}>
            <Icon name="book" size={17} />
            <span><strong title={item.name}>{item.name}</strong><span className={s.meta}>
              {t(item.enabled ? 'skills.on' : 'skills.off')}{item.builtinHash && ` · ${t('skills.builtIn')}`}
            </span></span>
          </button>)}
          {!!query && !visible.length && !drafts.length && <p className={s.empty}>{t('common.nothingFound')}</p>}
        </div>
      </aside>
      <section className={`${s.detail} ${styles.skill}`} key={draft ? 'draft' : active?.id ?? selected?.id}>
        {draft ? <>
          <h3 className={s.title}>{draft.name}</h3>
          <p className={s.description}>{draft.description}</p>
          <p className={s.description}>{t(previous ? 'skills.replaceHint' : 'skills.review')}</p>
          {!!draft.skipped && <p className={s.description}>{t('skills.skipped', { count: draft.skipped })}</p>}
          <div className={s.actions}>
            <button type="button" className={shared.saveBtn} disabled={busy} onClick={() => void change({ action: 'save', name: draft.name, files: draft.files, replaceId: previous?.id })}>{t(previous ? 'skills.replace' : 'skills.save')}</button>
            <button type="button" className={shared.cancelBtn} disabled={busy} onClick={() => void change({ action: 'stage', name: draft.name, files: draft.files, skipped: draft.skipped, replaceId: previous?.id })}>{t('skills.stage')}</button>
            <button type="button" className={shared.cancelBtn} disabled={busy} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
          </div>
          <SkillPreview files={draft.files} />
        </> : active ? <>
          <h3 className={s.title}>{active.name}</h3>
          <p className={s.description}>{t(active.replaceId ? 'skills.draftHint' : 'skills.review')}</p>
          <div className={s.actions}>
            <button type="button" className={shared.saveBtn} disabled={busy || !review.data || review.isFetching || review.isError || review.data.conflict || !review.data.changed}
              onClick={() => review.data && void change({ action: 'apply', id: active.id, version: review.data.version })}>{t('appearance.apply')}</button>
            <button type="button" className={shared.cancelBtn} disabled={busy} onClick={() => void folder(active.id)}>{t('skills.open')}</button>
            <button type="button" className={shared.cancelBtn} disabled={busy || review.isFetching} onClick={() => void review.refetch()}>{t('skills.refresh')}</button>
          </div>
          {review.isPending ? <Loader>{t('common.loading')}</Loader> : review.isError ? <p role="alert">{t('skills.draftError')}</p>
            : <SkillChanges review={review.data} source={active.source} />}
          <div className={s.delete}><button type="button" disabled={busy} onClick={() => setDeleting(active)}>{t('skills.discard')}</button></div>
        </> : selected ? <>
          <h3 className={s.title}>{selected.name}</h3>
          <p className={s.description}>{selected.description}</p>
          <div className={s.option}>
            <div><span>{t('skills.enable')}</span><p>{t('skills.example', { name: selected.name })}</p></div>
            <button type="button" role="switch" aria-label={t('skills.enable')} aria-checked={selected.enabled}
              disabled={busy || (!selected.enabled && !preview.data)}
              className={`${toggle.toggle} ${selected.enabled ? toggle.toggleActive : ''}`}
              onClick={() => void change({ action: 'toggle', id: selected.id, enabled: !selected.enabled })}><span /></button>
          </div>
          <div className={s.actions}>
            <button type="button" className={shared.cancelBtn} disabled={busy} onClick={() => void edit(selected)}>{t(pending ? 'skills.resume' : 'skills.edit')}</button>
            <button type="button" className={shared.cancelBtn} disabled={busy} onClick={() => void folder(selected.id)}>{t('skills.open')}</button>
          </div>
          {preview.isError ? <p className={s.empty}>{t('skills.failed')}</p>
            : preview.data ? <SkillPreview files={preview.data} /> : <Loader>{t('common.loading')}</Loader>}
          <div className={s.delete}><button type="button" disabled={busy} onClick={() => setDeleting(selected)}>{t('common.delete')}</button></div>
        </> : !entries.length && <div className={s.emptyDetail}><h3>{t('skills.empty')}</h3>{t('skills.formats')}</div>}
      </section>
    </div>
    {deleting && <ConfirmDialog open title={t('enabled' in deleting ? 'skills.delete' : 'skills.askDiscard', { name: deleting.name })} text={t('enabled' in deleting ? 'skills.original' : 'skills.discardHint')}
      confirmDisabled={busy} onCancel={() => { if (!busy) setDeleting(null); }}
      onConfirm={() => void change('enabled' in deleting ? { action: 'delete', id: deleting.id, revision: deleting.revision } : { action: 'discard', id: deleting.id })} />}
  </>;
}
