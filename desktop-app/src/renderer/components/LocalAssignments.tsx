import { useTranslation } from 'react-i18next';
import { assignLocalModel, type LocalModel, type LocalModelSettings, type LocalConnection } from '../lib/local-models';
import { Select } from './Select';
import { LocalServiceSelect } from './LocalServicePackages';
import { Button } from './UiPrimitives';
import s from './LocalAdmin.module.scss';

export type Provider = LocalConnection & { name: string; subtitle: string };
export function primaryRoles(settings: LocalModelSettings) {
  return {
    pro: settings.proModels.find(card => !card.paused && card.hasApiKey),
    lite: settings.liteModels.find(card => !card.paused && card.hasApiKey),
    vision: settings.visionModel.model && settings.visionModel.hasApiKey && !settings.visionModel.paused
      ? settings.visionModel : undefined,
  };
}

export function LocalAssignments({ settings, providers, busy, onSave, onModels }: {
  settings: LocalModelSettings;
  providers: Provider[];
  busy: boolean;
  onSave: (next: LocalModelSettings) => void;
  onModels: () => void;
}) {
  const { t } = useTranslation();
  const active = primaryRoles(settings);
  const choices = providers.flatMap(provider => provider.models
    .filter(model => !model.manualOnly && !model.paused && model.card.hasApiKey)
    .map(model => ({
      value: model.key, label: model.card.name || model.card.model,
      hint: providers.some(other => other !== provider && other.name === provider.name) ? provider.subtitle : provider.name,
      model,
    })));
  const currentVision = providers.flatMap(p => p.models).find(m => m.vision);
  const onlyVision = currentVision && !(currentVision.manual || currentVision.lite || currentVision.pro);
  return <>
    <div className={s.manager__row}>
      <strong>{t('modelManager.auto')}</strong>
      <Button variant="ghost" onClick={onModels} disabled={busy}>{t('modelManager.defaults')} →</Button>
    </div>
    <p>{t('modelManager.priority')}</p>
    <div className={s.manager__group}>
      {(['pro', 'lite', 'vision'] as const).map(role => {
        const label = t('localModelSetup.' + (role === 'pro' ? 'main' : role));
        // The ChatGPT model list doesn't supply modality flags. As in setup, let the owner choose Vision explicitly.
        const options = choices.filter(({ model }) => role !== 'vision' || model.card.supportsVision || model.vision || model.card.auth === 'chatgpt');
        const current = options.find(o => o.model[role] === active[role] && !!active[role]);
        const clear = role === 'vision' && currentVision;
        const pick = (model: LocalModel | null) => {
          if (role === 'vision' && onlyVision && !window.confirm(t('modelManager.onlyVision'))) return;
          onSave(assignLocalModel(settings, role, model));
        };
        return <div key={role} className={s.manager__assignment}>
          <div className={s.manager__copy}><strong>{label}</strong>
            <small>{current?.hint || t('modelManager.emptyRole')}</small></div>
          <Select floating searchable ariaLabel={label} disabled={busy || (!options.length && !clear)}
            value={current?.value ?? ''} placeholder={t('localModelSetup.choose')}
            options={clear ? [{ value: 'none', label: t('modelManager.clearVision') }, ...options] : options}
            onChange={value => {
              if (value !== current?.value) pick(options.find(o => o.value === value)?.model ?? null);
            }} />
        </div>;
      })}
    </div>
    {!choices.length && <p>{t('modelManager.noAuto')}</p>}
    {window.electronAPI.localSession && <>
      <strong>{t('modelManager.services')}</strong>
      <div className={s.manager__group}>
        <LocalServiceSelect role="decision" disabled={busy} compact />
        <LocalServiceSelect role="embeddings" disabled={busy} compact />
      </div>
    </>}
  </>;
}
