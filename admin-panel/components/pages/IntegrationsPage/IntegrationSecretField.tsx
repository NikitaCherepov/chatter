import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { ApiKey } from '../../../lib/types';
import { Select } from '../../ui/Select/Select';
import { FormField } from '../../ui/FormField/FormField';
import { SecretState } from '../../ui/SecretState/SecretState';

export function IntegrationSecretField({
  label,
  value,
  configured,
  apiKeyId,
  unlink,
  onChange,
  placeholder,
  hint,
  required = false,
}: {
  label: string;
  value: string;
  configured: boolean;
  apiKeyId?: number | null;
  unlink: boolean;
  onChange: (value: string, apiKeyId?: number | null) => void;
  placeholder?: string;
  hint?: string;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const keys = useQuery({
    queryKey: ['integration-api-keys'],
    queryFn: ({ signal }) => api<ApiKey[]>('/api/api-keys', { signal }),
  });
  const selected = unlink ? 'unlink' : apiKeyId ? String(apiKeyId) : 'manual';
  return (
    <FormField
      label={label}
      state={<SecretState configured={!unlink && Boolean(configured || apiKeyId || value)} />}
      hint={hint || (selected === 'manual' && configured ? t('integrations.secretField.hint') : undefined)}
    >
      <Select
        value={selected}
        aria-label={label}
        options={[
          { value: 'manual', label: t('integrations.secretField.manual') },
          ...(keys.data ?? []).map(key => ({ value: String(key.id), label: key.name, hint: key.key_prefix })),
          ...(configured ? [{ value: 'unlink', label: t('integrations.secretField.unlink') }] : []),
        ]}
        onChange={id => onChange('', id === 'manual' ? undefined : id === 'unlink' ? null : Number(id))}
      />
      {keys.error && <span role="alert">{keys.error.message}</span>}
      {selected === 'manual' && <input
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        placeholder={configured ? t('integrations.secretField.placeholderExisting') : (placeholder || t('integrations.secretField.placeholderNew'))}
        required={required && !configured}
      />}
    </FormField>
  );
}
