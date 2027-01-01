import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceModels } from '../../main/appearance-shell-types';
import * as api from './api';
import { showNativeNotification } from './chat-notifications';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';

type Catalog = Awaited<ReturnType<typeof api.getModels>>;

function applyPreference(catalog: Catalog, change: api.ModelPreferenceChange): Catalog {
  if ('chat_id' in change) {
    return { ...catalog, chat_preferences: { ...catalog.chat_preferences, [change.chat_id]: change.preferences } };
  }
  return 'preferred_model' in change
    ? { ...catalog, preferred_model: change.preferred_model }
    : { ...catalog, reasoning_level: change.reasoning_level };
}

// One catalogue, subscription and write lock per account. Each pane derives its own selection.
export function useModelCatalog(scope: string, isPro: boolean, mounted: RefObject<boolean>) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [data, setData] = useState<Catalog>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [busy, setBusy] = useState(new Set<number | null>());
  const pending = useRef(new Set<number | null>());
  const version = useRef(0);
  const changesDuringLoad = useRef<api.ModelPreferenceChange[] | null>(null);

  const loadModelConfiguration = useCallback(async () => {
    const id = ++version.current;
    const current = () => mounted.current && id === version.current;
    const changes: api.ModelPreferenceChange[] = [];
    changesDuringLoad.current = changes;
    setLoading(true);
    try {
      const [catalog, context] = await Promise.all([
        api.getModels(true), api.getContextTokenLimit().catch(() => undefined),
      ]);
      // Keep native and linked choices in a stable order in both the selector and shells.
      if (catalog.models.some(model => model.source)) {
        catalog.models = [...catalog.models].sort((a, b) => Number(a.source === 'server') - Number(b.source === 'server'));
      }
      if (catalog.reasoning_level === undefined)
        catalog.reasoning_level = (await api.getReasoningLevel()).reasoning_level;
      if (!current()) return;
      if (context) setLimit(context.max_context_tokens);
      // The socket may have delivered newer preferences while the snapshot was loading.
      setData(changes.reduce(applyPreference, catalog));
      setError(null);
      if (catalog.model_selection_reset && catalog.model_selection_reset_notice) {
        toast.info(catalog.model_selection_reset_notice);
        showNativeNotification({ id: 'model-selection-reset:catalog', title: 'Chatter', body: catalog.model_selection_reset_notice });
      }
    } catch {
      if (current()) setError(t('chat.toasts.modelChangeFailed'));
    } finally {
      if (current()) {
        changesDuringLoad.current = null;
        setLoading(false);
      }
    }
  }, [scope, mounted, t]);

  const update = useCallback((change: api.ModelPreferenceChange) => {
    changesDuringLoad.current?.push(change);
    setData(previous => previous && applyPreference(previous, change));
  }, []);

  useEffect(() => {
    const refresh = () => {
      void loadModelConfiguration();
      for (const key of ['intuition', 'auto-confirmation'])
        void client.invalidateQueries({ queryKey: [key, api.API_BASE] });
    };
    void loadModelConfiguration();
    const disconnect = api.onWebSocketConnect(refresh);
    const unsubscribe = api.onModelCatalogUpdated(change => {
      if (change) update(change);
      else refresh();
    });
    return () => { version.current++; disconnect(); unsubscribe(); };
  }, [client, loadModelConfiguration, update]);

  const save = useCallback(async (chatId: number | null, field: keyof api.ChatModelPreferences, value?: string | null) => {
    if (pending.current.has(chatId) || !mounted.current) return;
    pending.current.add(chatId);
    setBusy(new Set(pending.current));
    try {
      const change = chatId !== null
        ? await api.setChatModel(chatId, field, value)
        : field === 'model_id'
          ? await api.setPreferredModel(value ?? null)
          : await api.setReasoningLevel((value ?? null) as api.ReasoningLevel | null);
      if (mounted.current) update(change);
      return true;
    } finally {
      pending.current.delete(chatId);
      if (mounted.current) setBusy(new Set(pending.current));
    }
  }, [mounted, update]);

  return { data, isPro, error, loading, busy, save, limit, loadModelConfiguration };
}

const emptyModels: api.ModelCatalogEntry[] = [];
const defaultLevels: api.ReasoningLevel[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

export function useChatModels(catalog: ReturnType<typeof useModelCatalog>, target: number | null | 'account') {
  const { t } = useTranslation();
  const { data, isPro, save, loadModelConfiguration } = catalog;
  const chatId = target !== 'account' && data?.chat_preferences ? target : null;
  const scoped = chatId !== null;
  const overrides = scoped ? data?.chat_preferences?.[chatId] : undefined;
  const defaultId = data?.preferred_model ?? null;
  const inherited = scoped && overrides?.model_id === undefined;
  const preferredModel = overrides?.model_id === undefined ? defaultId : overrides.model_id;
  const modelsCatalog = data?.models ?? emptyModels;
  const selectedModel = modelsCatalog.find(model => model.id === preferredModel);
  const autoReasoningLevels = data?.auto_reasoning_levels ?? defaultLevels;
  const availableLevels = useMemo<(api.ReasoningLevel | null)[]>(() => [
    null, ...(preferredModel ? selectedModel?.reasoning_levels ?? [] : autoReasoningLevels),
  ], [preferredModel, selectedModel, autoReasoningLevels]);
  const defaultLevel = data?.reasoning_level ?? null;
  const reasoningInherited = scoped && overrides?.reasoning_level === undefined;
  const savedLevel = overrides?.reasoning_level === undefined ? defaultLevel : overrides.reasoning_level;
  const reasoningLevel = availableLevels.includes(savedLevel) ? savedLevel : null;
  const [failure, setFailure] = useState<{ target: typeof target; error: string }>();
  const active = useRef(target);
  active.current = target;
  const modelBusy = catalog.busy.has(chatId);
  const modelsLoading = catalog.loading || target === null;
  const modelError = catalog.error ?? (failure?.target === target ? failure.error : null);
  const configuredLimit = catalog.limit;
  const automaticSupportsVision = Boolean(data?.auto_supports_vision?.[isPro ? 'pro' : 'lite']);

  const choose = useCallback(async (field: keyof api.ChatModelPreferences, value?: string | null) => {
    if (modelsLoading || modelBusy || !data || active.current !== target || (value === undefined && !scoped)) return;
    const model = field === 'model_id';
    const entry = model && value ? modelsCatalog.find(item => item.id === value) : undefined;
    if (value != null && (model ? !entry : !availableLevels.some(level => level === value))) return;
    setFailure(undefined);
    try {
      const saved = await save(chatId, field, value);
      if (saved && active.current === target && entry?.context_length && configuredLimit && configuredLimit > entry.context_length)
        toast.info(t('chat.toasts.modelContextLimited', {
          selected: Math.round(configuredLimit / 1000), model: Math.round(entry.context_length / 1000),
        }));
    } catch {
      if (active.current !== target) return;
      const error = t(model ? 'chat.toasts.modelChangeFailed' : 'chat.toasts.reasoningChangeFailed');
      setFailure({ target, error });
      toast.error(error);
    }
  }, [target, chatId, scoped, data, modelsLoading, modelBusy, modelsCatalog, availableLevels, configuredLimit, save, t]);
  const selectPreferredModel = useCallback((id?: string | null) => choose('model_id', id), [choose]);
  const selectReasoningLevel = useCallback((level?: api.ReasoningLevel | null) => choose('reasoning_level', level), [choose]);

  const LEVEL_LABELS: Record<string, string> = useMemo(
    () => ({
      null: t('chat.reasoning.auto'),
      none: t('chat.reasoning.off'),
      minimal: t('chat.reasoning.minimalShort'),
      low: t('chat.reasoning.lowShort'),
      medium: t('chat.reasoning.mediumShort'),
      high: t('chat.reasoning.highShort'),
      xhigh: t('chat.reasoning.maxShort'),
    }),
    [t],
  );

  const modelsCurrent = !!data;
  const inheritedLabel = t('chat.model.inherit', {
    model: modelsCatalog.find(model => model.id === defaultId)?.name ?? t('chat.reasoning.auto'),
  });
  const modelContext = modelsCurrent ? (selectedModel?.context_length ?? null) : null;
  const contextLimit =
    configuredLimit && modelContext
      ? Math.min(configuredLimit, modelContext)
      : configuredLimit || modelContext;

  const shellModels = useMemo<AppearanceModels>(
    () => ({
      loading: modelsLoading || !modelsCurrent,
      busy: modelsCurrent && modelBusy,
      error: modelsCurrent ? modelError : null,
      selectedId: modelsCurrent ? preferredModel : null,
      ...(scoped ? { defaultId, inherited, inheritedLabel } : {}),
      automaticLabel: t('chat.reasoning.auto'),
      automaticSupportsVision: modelsCurrent && automaticSupportsVision,
      contextLimit: configuredLimit,
      reasoning: {
        label: t('chat.reasoning.label'),
        ...(scoped ? { defaultLevel, inherited: reasoningInherited } : {}),
        selectedLevel: modelsCurrent ? reasoningLevel : null,
        options: (modelsCurrent ? availableLevels : []).map((value) => ({
          value,
          label: LEVEL_LABELS[String(value)] || String(value),
        })),
      },
      items: (modelsCurrent ? modelsCatalog : []).map((model) => ({
        id: model.id,
        name: model.name,
        description: model.description,
        supportsVision: Boolean(model.supports_vision),
        isFree: Boolean(model.is_free),
        contextLength: model.context_length ?? null,
        averageTokensPerSecond: model.avg_tokens_per_second ?? null,
        intelligenceTier: model.intel_tier ?? null,
        priceTier: model.price_tier ?? null,
      })),
    }),
    [
      scoped, defaultId, inherited, inheritedLabel, defaultLevel, reasoningInherited,
      modelsCurrent,
      modelsCatalog,
      modelsLoading,
      modelBusy,
      modelError,
      preferredModel,
      t,
      automaticSupportsVision,
      configuredLimit,
      reasoningLevel,
      availableLevels,
      LEVEL_LABELS,
    ],
  );

  return {
    controls: {
      modelsCatalog,
      chatId, scoped, inherited, inheritedLabel, reasoningInherited, defaultLevel,
      selectedName: selectedModel?.name,
      preferredModel,
      automaticSupportsVision,
      disabled: !data || modelsLoading || modelBusy,
      selectPreferredModel,
      availableLevels,
      levelLabels: LEVEL_LABELS,
      reasoningLevel,
      selectReasoningLevel,
    },
    shellModels,
    contextLimit,
    loadModelConfiguration,
    serverSelection: !!data?.chat_preferences,
  };
}

/** Both atoms are retired on navigation, so late results cannot replace another chat's context. */
export function useChatContextTokens(view: ReturnType<typeof useDesktopChatView>) {
  const [contextTokens, setContextTokens] = useDesktopChatValue<api.ChatContextTokens | null>(
    view,
    'contextTokens',
    () => null,
  );
  const [contextSummary, setContextSummary] = useDesktopChatValue<api.ContextSummary | null>(
    view,
    'contextSummary',
    () => null,
  );

  const refreshContextTokens = useCallback(
    async (chatId: number) => {
      if (chatId !== view.chatId) return;
      try {
        const tokens = await api.getChatContextTokens(chatId);
        setContextTokens(tokens);
        setContextSummary(tokens.context_summary ?? null);
      } catch (err) {
        console.error('Failed to load context tokens:', err);
      }
    },
    [view.chatId, setContextTokens, setContextSummary],
  );

  return { contextTokens, contextSummary, setContextSummary, refreshContextTokens };
}
