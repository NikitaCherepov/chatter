import type { QueryClient } from '@tanstack/react-query';
import type { ThemeSettingsSectionAdapter } from './theme-settings-controller';
import type { AuthResponse } from './api';
import type { ChatLayoutProfile } from './chat-layout-schema';
export type IntegrationContext = {
  client: QueryClient;
  base: string;
  userId: number | undefined;
  current: () => boolean;
  isAdmin?: boolean;
  reauthenticate: () => void;
  accountChanged?: (user: AuthResponse['user']) => void;
  chatCreated?: (id: number, open?: boolean) => void;
  layoutPreview?: (profile?: ChatLayoutProfile) => void;
};
export type IntegrationHandler = NonNullable<ThemeSettingsSectionAdapter['request']>;
export const integrationGuard = (context: IntegrationContext, current: () => boolean) => () => {
  if (!context.current() || !current() || context.userId == null)
    throw new Error('settings_scope_changed');
};
export function pickSettings<T>(value: unknown, keys: readonly string[]): T {
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    keys.filter((key) => source?.[key] !== undefined).map((key) => [key, source[key]]),
  ) as T;
}
export const requireSettingsEntity = <T extends { id: string | number }>(
  items: T[],
  id: unknown,
) => {
  const item = items.find((item) => item.id === id);
  if (!item) throw new Error('settings_entity_unavailable');
  return item;
};
export const openSettingsUrl = (url: string) => {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password)
    throw new Error('settings_invalid_url');
  window.open(parsed.href, '_blank', 'noopener,noreferrer');
};
