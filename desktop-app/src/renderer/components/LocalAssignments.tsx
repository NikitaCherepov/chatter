import { useTranslation } from 'react-i18next';
import { assignLocalModel, type LocalModel, type LocalModelSettings, type LocalConnection } from '../lib/local-models';
import { Select } from './Select';
import { Icon } from './Icon';
import { LocalServicePackages } from './LocalServicePackages';
import { Button } from './UiPrimitives';
import s from './LocalAdmin.module.scss';

export type Integration = { enabled?: boolean; model: string; hasApiKey: boolean; provider?: string; source?: string };
export type Provider = LocalConnection & { name: string; subtitle: string };
export function primaryRoles(settings: LocalModelSettings) {
  return {
    pro: settings.proModels.find(card => !card.paused && card.hasApiKey),
    lite: settings.liteModels.find(card => !card.paused && card.hasApiKey),
    vision: settings.visionModel.model && settings.visionModel.hasApiKey && !settings.visionModel.paused
      ? settings.visionModel : undefined,
  };
}

export function LocalAssignments({ settings, providers, integrations, busy, onSave, onOpen, onModels, onUse }: {
  settings: LocalModelSettings;
  providers: Provider[];
  integrations: { decision: Integration | null; embeddings: Integration | null };
  busy: boolean;
  onSave: (next: LocalModelSettings) => void;
  onOpen: (target: 'decision' | 'embeddings' | 'models') => void;
  onModels: () => void;
  onUse: (id: 'd3-edge' | 'e5-small') => Promise<void>;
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
    <strong>{t('modelManager.services')}</strong>
    <div className={s.manager__group}>
      {(['decision', 'embeddings'] as const).map(role => {
        const info = integrations[role];
        const description = !info ? t('modelManager.unavailable') : info.enabled === false ? t('modelManager.disabled')
          : info.source === 'local' ? 'D3 Edge' : info.provider === 'local' ? 'Multilingual E5 Small'
          : info.hasApiKey && info.model ? info.model : t('modelManager.emptyRole');
        return <div key={role} className={s.manager__row}>
          <div className={s.manager__copy}><strong>{t('modelManager.' + role)}</strong><small>{description}</small></div>
          <Button onClick={() => onOpen(role)} disabled={busy}>{t('modelManager.configure')}<Icon name="external" size={14} /></Button>
        </div>;
      })}
    </div>
    {typeof window.electronAPI?.localModelPackageStatus === 'function' &&
      <LocalServicePackages integrations={integrations} busy={busy} onUse={onUse} />}
  </>;
}
