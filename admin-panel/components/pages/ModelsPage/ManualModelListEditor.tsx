import { useTranslation } from 'react-i18next';
import type { ManualModelConfig } from '../../../lib/types';
import { usePersistentOpenState } from '../../../lib/usePersistentOpenState';
import { AnimatedDetails } from './AnimatedDetails';
import { ModelPauseSwitch } from './ModelPauseSwitch';
import { DragGrip, ModelOverlaySummary, SortableModelsDnd } from './SortableModels';
import { type CoefficientManager, ModelCardOptions, modelBadges, ModelSummaryChips, ProviderModelFields, resolveProviderKind } from './ModelListEditor';
import styles from './ModelsPage.module.css';

const newManualModel = (): ManualModelConfig => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id: `manual-new-${suffix}`,
    uniqueId: `manual-${suffix}`,
    baseUrl: '',
    proxyUrl: '',
    model: '',
    apiKey: '',
    hasApiKey: false,
    name: '',
    description: '',
    supportsVision: false,
    supportsTools: true,
    adminOnly: false,
    coefficient: 1,
  };
};

export function ManualModelListEditor({
  models, coefficientManager,
  onChange,
}: {
  coefficientManager: CoefficientManager;
  models: ManualModelConfig[];
  onChange: (models: ManualModelConfig[]) => void;
}) {
  const { getOverride } = coefficientManager;
  const { t } = useTranslation();
  const { isOpen, setOpen, setAll } = usePersistentOpenState('cards:manual');
  const update = (index: number, patch: Partial<ManualModelConfig>) => {
    onChange(
      models.map((model, itemIndex) => (itemIndex === index ? { ...model, ...patch } : model)),
    );
  };
  // The quota ID is editable, so it cannot identify the React card itself.
  // Otherwise every keystroke remounts and collapses the card.
  const cardKey = (model: ManualModelConfig) => model.id;

  return (
    <div className={styles.modelList}>
      <div className={styles.listHeading}>
        <div>
          <h3>{t('models.manual.catalog')}</h3>
          <p>{t('models.manual.fallbackHint')}</p>
        </div>
      </div>
      {!models.length && <p className={styles.empty}>{t('models.manual.emptyText')}</p>}
      {models.length > 1 && (
        <div className={styles.listToolbar}>
          <button
            className="buttonSecondary"
            type="button"
            onClick={() => setAll(models.map(cardKey), true)}
          >
            {t('models.common.expandAll')}
          </button>
          <button
            className="buttonSecondary"
            type="button"
            onClick={() => setAll(models.map(cardKey), false)}
          >
            {t('models.common.collapseAll')}
          </button>
        </div>
      )}
      <SortableModelsDnd
        items={models}
        onReorder={onChange}
        keyOf={cardKey}
        renderOverlay={(model, order) => (
          <ModelOverlaySummary
            order={order}
            title={model.name || model.model || t('models.manual.newModel')}
            subtitle={model.model || t('models.manual.modelNotSet')}
          />
        )}
      >
        {(model, index, dragHandleProps) => {
          const key = cardKey(model);
          return (
            <div className={styles.modelSequence}>
              {index > 0 && (
                <span className={styles.nextLabel}>{t('models.common.nextModel')}</span>
              )}
              <AnimatedDetails cardId={model.id} group="manual"
                className={styles.modelCard}
                open={isOpen(key, index === 0)}
                onToggle={(next) => setOpen(key, next)}
                summary={
                  <>
                    <DragGrip
                      dragHandleProps={dragHandleProps}
                      title={t('models.common.dragToReorder')}
                    />
                    <span className={styles.order}>{index + 1}</span>
                    <span className={styles.modelTitle}>
                      <strong>{model.name || model.model || t('models.manual.newModel')}</strong>
                      <span>{model.model || t('models.manual.modelNotSet')}</span>
                    </span>
                    <ModelSummaryChips
                      providerKind={
                        getOverride?.(model.uniqueId)?.providerKind ||
                        resolveProviderKind(model.baseUrl)
                      }
                      prices={
                        getOverride?.(model.uniqueId)
                          ? {
                              input: getOverride?.(model.uniqueId)?.inputPricePerMillion,
                              output: getOverride?.(model.uniqueId)?.outputPricePerMillion,
                            }
                          : null
                      }
                      coefficient={coefficientManager.get?.(model.uniqueId)}
                      badges={modelBadges(model, t)}
                    />
                    <ModelPauseSwitch model={model} onChange={(paused) => update(index, { paused })} />
                  </>
                }
              >
                <div className={styles.modelBody}>
                  <ProviderModelFields
                    model={model}
                    onChange={(patch) => update(index, patch)}
                    coefficientManager={coefficientManager}
                  />
                  <ModelCardOptions model={model} onChange={(p) => update(index, p)} manual />
                  <div className={styles.modelActions}>
                    <button
                      className={styles.dangerButton}
                      type="button"
                      onClick={() => onChange(models.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      {t('models.manual.remove')}
                    </button>
                  </div>
                </div>
              </AnimatedDetails>
            </div>
          );
        }}
      </SortableModelsDnd>
      <button
        className="buttonSecondary"
        type="button"
        onClick={() => onChange([...models, newManualModel()])}
      >
        {t('models.manual.addModel')}
      </button>
    </div>
  );
}
