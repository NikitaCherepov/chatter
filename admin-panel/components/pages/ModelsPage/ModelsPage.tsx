import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { BillingPatch, ModelOverrideData, ProviderModelConfig, Settings } from '../../../lib/types';
import { fieldLabel, fieldValue } from '../../AdminAssistant/fields';
import { useModelCoefficients } from '../../../lib/useModelCoefficients';
import { usePersistentOpenState } from '../../../lib/usePersistentOpenState';
import { ActionBar } from '../../ui/ActionBar/ActionBar';
import grid from '../../ui/PageGrid/PageGrid.module.css';
import { ManualModelListEditor } from './ManualModelListEditor';
import { type CoefficientManager, ModelListEditor, ProviderModelFields } from './ModelListEditor';
import { OpenRouterMonitorPanel } from './OpenRouterMonitorPanel';
import { AnimatedDetails } from './AnimatedDetails';
import { ModelPauseSwitch } from './ModelPauseSwitch';
import styles from './ModelsPage.module.css';
import { ModelConfigTransfer } from './ModelConfigTransfer';

type Props = {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  saving: boolean;
  saveState: string;
  onSave: (event: FormEvent) => void;
};

export function ModelsPage({ settings, setSettings, saving, saveState, onSave }: Props) {
  const billing = useModelCoefficients();
  const drafts = settings.billingDrafts;
  const draft = (id?: string | null) => id ? drafts?.find(d => d.uniqueId === id) : undefined;
  // A proposal must stay local even for controls that normally persist on blur.
  function stage(id: string, patch: BillingPatch) {
    setSettings(current => ({ ...current, billingDrafts: current.billingDrafts?.map(d =>
      d.uniqueId === id ? { ...d, patch: { ...d.patch, ...patch } } : d) }));
  }
  const coefficientManager: CoefficientManager = {
    get: id => draft(id)?.patch.coefficient ?? billing.getCoefficient(id),
    set: (id, value) => draft(id) ? stage(id, { coefficient: value }) : billing.setCoefficient(id, value),
    save: (id, value) => draft(id) ? stage(id, { coefficient: value }) : billing.saveCoefficient(id, value),
    getOverride: id => {
      const pending = draft(id);
      const saved = billing.getOverride(id);
      return pending ? { ...saved, ...pending.before, ...pending.patch } as ModelOverrideData : saved;
    },
    pending: id => !!draft(id),
    saveOverride: (id, patch) => {
      if (!draft(id)) return billing.saveOverride(id, patch);
      const { pricingSource, selectedApiKeyId, ...fields } = patch;
      if (Object.keys(fields).length) stage(id, fields);
    },
  };
  const { t } = useTranslation();
  // Which top-level sections (Auto / Vision / Manual / Monitor) stay open — persisted.
  const { isOpen: isSectionOpen, setOpen: setSectionOpen } =
    usePersistentOpenState('models:sections');

  const updateVision = (patch: Partial<ProviderModelConfig>) => {
    setSettings((current) => ({
      ...current,
      visionModel: { ...current.visionModel, ...patch },
    }));
  };

  return (
    <form className={grid.stack} onSubmit={onSave} noValidate>
      <ModelConfigTransfer onImported={result => setSettings(current => ({ ...current, ...result, billingDrafts: undefined }))} />
      <AnimatedDetails
        section="auto"
        className={styles.section}
        open={isSectionOpen('auto', true)}
        onToggle={(next) => setSectionOpen('auto', next)}
        summary={
          <span>
            <strong>Auto</strong>
            <small>{t('models.auto.subtitle')}</small>
          </span>
        }
      >
        <div className={styles.sectionBody}>
          <ModelListEditor
            title="PRO"
            description={t('models.pro.description')}
            models={settings.proModels}
            onChange={(proModels) => setSettings((current) => ({ ...current, proModels }))}
            required
            coefficientManager={coefficientManager}
            storageKey="pro"
          />
          <div className={styles.divider} />
          <div className={styles.listHeading}>
            <div>
              <h3>LITE</h3>
              <p>{t('models.lite.description')}</p>
            </div>
          </div>
          <ModelListEditor
            models={settings.liteModels}
            onChange={(liteModels) => setSettings((current) => ({ ...current, liteModels }))}
            emptyText={t('models.lite.emptyText')}
            required
            coefficientManager={coefficientManager}
            storageKey="lite"
          />
          {billing.state && <p className={styles.empty}>{billing.state}</p>}
        </div>
      </AnimatedDetails>

      <AnimatedDetails
        section="vision"
        className={styles.section}
        open={isSectionOpen('vision')}
        onToggle={(next) => setSectionOpen('vision', next)}
        summary={
          <>
            <span>
              <strong>Vision</strong>
              <small>{t('models.vision.subtitle')}</small>
            </span>
            <ModelPauseSwitch
              model={settings.visionModel}
              onChange={(paused) => updateVision({ paused })}
              disabled={!settings.visionModel.model}
            />
          </>
        }
      >
        <div className={styles.sectionBody}>
          <div className={styles.singleModel}>
            <div className={styles.modelTitle}>
              <strong>{settings.visionModel.model || t('models.vision.fallbackModel')}</strong>
              <span>{settings.visionModel.baseUrl || t('models.vision.fallbackProvider')}</span>
            </div>
            <ProviderModelFields
              model={settings.visionModel}
              onChange={updateVision}
              required={false}
              coefficientManager={coefficientManager}
            />
          </div>
          {billing.state && <p className={styles.empty}>{billing.state}</p>}
        </div>
      </AnimatedDetails>

      <AnimatedDetails
        section="manual"
        className={styles.section}
        open={isSectionOpen('manual')}
        onToggle={(next) => setSectionOpen('manual', next)}
        summary={
          <span>
            <strong>{t('models.manual.title')}</strong>
            <small>{t('models.manual.subtitle')}</small>
          </span>
        }
      >
        <div className={styles.sectionBody}>
          <ManualModelListEditor coefficientManager={coefficientManager}
            models={settings.manualModels}
            onChange={(manualModels) => setSettings((current) => ({ ...current, manualModels }))}
          />
        </div>
      </AnimatedDetails>

      <AnimatedDetails
        section="monitor"
        className={styles.section}
        open={isSectionOpen('monitor')}
        onToggle={(next) => setSectionOpen('monitor', next)}
        summary={
          <span>
            <strong>{t('models.monitor.title') || 'OpenRouter monitoring'}</strong>
            <small>
              {t('models.monitor.subtitle') ||
                'Watch pinned providers, notify and switch automatically'}
            </small>
          </span>
        }
      >
        <OpenRouterMonitorPanel />
      </AnimatedDetails>

      {drafts?.map(d => (
        <div key={d.uniqueId} className={styles.listHeading}>
          <div>
            <strong>{t('models.providerFields.quotaId')} · {d.uniqueId}</strong>
            <p>{Object.entries(d.patch).map(([field, value]) => fieldLabel(t, field) + ' ' + fieldValue(t, field, String(value ?? '—'))).join(' · ')}</p>
          </div>
          <button type="button" className="buttonSecondary" onClick={() => setSettings(current => ({
            ...current, billingDrafts: current.billingDrafts?.filter(item => item.uniqueId !== d.uniqueId),
          }))}>{t('common.cancel')}</button>
        </div>
      ))}
      <ActionBar saving={saving} state={saveState} actionLabel={t('common.save')} />
    </form>
  );
}
