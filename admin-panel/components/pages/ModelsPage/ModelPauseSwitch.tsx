import { useTranslation } from 'react-i18next';
import type { ProviderModelConfig } from '../../../lib/types';
import { Toggle } from '../../ui/Toggle/Toggle';

export function ModelPauseSwitch({
  model,
  onChange,
  disabled,
}: {
  model: ProviderModelConfig;
  onChange: (paused: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return <Toggle checked={Boolean(model.paused)} onChange={onChange} label={t('assistant.paused')} disabled={disabled} />;
}
