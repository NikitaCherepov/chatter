import { useTranslation } from 'react-i18next';
import type { ModelCatalogEntry } from '../lib/api';
import type { SelectOption } from './Select';

export function useModelOptions(modelsCatalog: ModelCatalogEntry[], automaticSupportsVision = false, showTokens = false): SelectOption[] {
  const { t } = useTranslation();
  const automatic = t('chat.reasoning.auto');
  return [
    {
      value: '',
      label: automatic,
      hint: t('chat.model.automatic'),
      badge: automaticSupportsVision
        ? { text: 'Vision', color: 'success' as const }
        : undefined,
    },
    ...modelsCatalog.map((m) => {
      const tps = (m.avg_tokens_per_second ?? 0) > 0 ? m.avg_tokens_per_second! : 0;
      // Token display on -> exact t/s; off -> discrete scale, no numbers.
      // Scale thresholds: <20 t/s = slow, <60 = average, >=60 = fast.
      const speedTier =
        tps > 0 ? ((tps >= 60 ? 3 : tps >= 20 ? 2 : 1) as 1 | 2 | 3) : undefined;
      return {
        value: m.id,
        group: m.source ? t(m.source === 'pc' ? 'storageSwitch.local' : 'storageSwitch.server') : undefined,
        label: m.name,
        hint: m.description || undefined,
        badge: m.is_free
          ? { text: t('chat.model.freeBadge'), color: 'info' as const }
          : m.supports_vision
            ? { text: 'Vision', color: 'success' as const }
            : undefined,
        meta: {
          intel: m.intel_tier ?? undefined,
          speedTps: showTokens && tps > 0 ? tps : undefined,
          speed: !showTokens ? speedTier : undefined,
          price: m.price_tier ?? undefined,
        },
      };
    }),
  ];
}
