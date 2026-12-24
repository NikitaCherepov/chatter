import type { TFunction } from 'i18next';

const fields: Record<string, string> = {
  model: 'models.providerFields.modelName', baseUrl: 'models.providerFields.baseUrl',
  name: 'models.manual.nameLabel', description: 'models.manual.descriptionLabel',
  uniqueId: 'models.providerFields.quotaId', apiKeyId: 'security.apiKeySelect',
  providerKind: 'models.providerFields.providerKind', accessMode: 'models.access.label', allowedUserIds: 'models.access.users',
  supportsVision: 'models.manual.supportsVision', supportsTools: 'models.manual.noTools',
  contextLength: 'models.providerFields.contextLength', coefficient: 'models.providerFields.coefficient',
  isFree: 'models.providerFields.isFree', openrouterProviderSlug: 'models.billing.openrouterProvider',
  inputPricePerMillion: 'models.billing.inputPrice', outputPricePerMillion: 'models.billing.outputPrice',
  cacheReadPricePerMillion: 'models.billing.cacheReadPrice', intelTier: 'models.billing.intelTier',
  priceTier: 'models.billing.priceTier', pricingMode: 'models.billing.pricingSource', paused: 'assistant.paused',
};

export function fieldLabel(t: TFunction, key: string) {
  if (key === 'supportsTools') return 'Tools';
  return Object.hasOwn(fields, key) ? t(fields[key]) : key;
}

export function fieldValue(t: TFunction, field: string, value: string) {
  if (field === 'accessMode' && ['admins', 'all', 'selected'].includes(value)) return t('models.access.' + value);
  if (['supportsTools', 'supportsVision', 'isFree', 'paused'].includes(field)) {
    if (value === 'true') return t('common.on');
    if (value === 'false') return t('common.off');
  }
  return value;
}

export function fieldDocs(t: TFunction) {
  const hints: Record<string, string> = {
    allowedUserIds: 'models.access.hint',
    inputPricePerMillion: 'models.billing.priceHint', outputPricePerMillion: 'models.billing.priceHint',
  };
  return [
    ...Object.keys(fields).map(key => ({
      section: 'models', key, title: fieldLabel(t, key),
      detail: key === 'supportsTools' ? 'false = ' + t('models.manual.textOnly')
        : key === 'accessMode' ? ['all', 'admins', 'selected'].map(mode => mode + ' = ' + t('models.access.' + mode)).join(', ')
        : t(hints[key] ?? fields[key] + 'Hint', { defaultValue: '' }),
    })),
    ...['poolMiB', 'reserveMiB', 'fileMiB', 'analysisMiB'].map(key => ({
      section: 'storage', key, title: t('storage.' + key), detail: t('storage.' + key + 'Hint'),
    })),
  ];
}

// Nested sections mount their children only when opened.
export function revealField(t: TFunction, key: string, card?: { group: string; id: string }) {
  const label = fieldLabel(t, key);
  const expanded = (el: HTMLElement) => {
    if (el.dataset.expanded === 'true') return el.dataset.settled === 'true';
    el.querySelector('summary')?.click();
    return false;
  };
  const observer = new MutationObserver(locate);
  const timer = window.setTimeout(dispose, 3500);
  function dispose() { observer.disconnect(); window.clearTimeout(timer); }
  function locate() {
    let root: HTMLElement = document.body;
    if (card) {
      const section = ['pro','lite'].includes(card.group) ? 'auto' : card.group;
      const panel = document.querySelector<HTMLElement>('[data-model-section="' + section + '"]');
      if (!panel || !expanded(panel)) return;
      const row = card.group === 'vision' ? panel :
        Array.from(panel.querySelectorAll<HTMLElement>('[data-model-card]')).find(e =>
          e.dataset.modelCard === card.id && e.dataset.modelGroup === card.group);
      if (!row || !expanded(row)) return;
      root = row;
    }
    const field = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-label],[data-admin-field]')).find(el =>
      el.dataset.adminLabel === label || el.dataset.adminField === key ||
      (el.dataset.adminField === 'capabilities' && ['supportsVision','supportsTools'].includes(key)) ||
      (key === 'uniqueId' && el.dataset.adminLabel === t('models.manual.uniqueIdLabel')));
    if (!field && !card) return;
    dispose();
    const target = key === 'paused' ? root.querySelector('summary') ?? root : field ?? root;
    requestAnimationFrame(() => {
      if (!target.isConnected) return;
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      target.animate([{ outline: '3px solid currentColor', outlineOffset: '4px' },
        { outline: '3px solid transparent', outlineOffset: '4px' }], 2400);
    });
  }
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-expanded', 'data-settled'] });
  locate();
  return dispose;
}
