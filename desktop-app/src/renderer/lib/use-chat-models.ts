import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { AppearanceModels } from '../../main/appearance-shell-types';
import * as api from './api';
import { showNativeNotification } from './chat-notifications';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';

/** Shared by the native model selector, appearance shells and widgets in this view. */
export function useChatModels(
  modelScope: string,
  isPro: boolean,
  composerMountedRef: RefObject<boolean>,
) {
  const { t } = useTranslation();
  const [modelsCatalog, setModelsCatalog] = useState<api.ModelCatalogEntry[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const modelOperationRef = useRef<{ epoch: number } | null>(null);
  const modelSelectionVersionRef = useRef(0);
  const modelCatalogEpochRef = useRef(-1);
  const modelScopeRef = useRef({ scope: modelScope, epoch: 0 });
  if (modelScopeRef.current.scope !== modelScope)
    modelScopeRef.current = { scope: modelScope, epoch: modelScopeRef.current.epoch + 1 };
  const [preferredModel, setPreferredModel] = useState<string | null>(null);
  const [selectedContextLimit, setSelectedContextLimit] = useState<number | null>(null);
  const [reasoningLevel, setReasoningLevel] = useState<api.ReasoningLevel | null>(null);
  const savedReasoningLevelRef = useRef<api.ReasoningLevel | null>(null);
  const modelConfigurationVersionRef = useRef(0);
  const [autoReasoningLevels, setAutoReasoningLevels] = useState<api.ReasoningLevel[]>([
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  const [autoSupportsVision, setAutoSupportsVision] = useState<{ pro: boolean; lite: boolean }>({
    pro: false,
    lite: false,
  });

  const loadModelConfiguration = useCallback(async () => {
    const epoch = modelScopeRef.current.epoch,
      selection = modelSelectionVersionRef.current;
    const version = ++modelConfigurationVersionRef.current;
    const current = () =>
      composerMountedRef.current &&
      epoch === modelScopeRef.current.epoch &&
      version === modelConfigurationVersionRef.current;
    setModelsLoading(true);
    try {
      const res = await api.getModels();
      if (!current()) return;
      setModelError(null);
      modelCatalogEpochRef.current = epoch;
      setModelsCatalog(res.models);
      if (
        selection === modelSelectionVersionRef.current &&
        modelOperationRef.current?.epoch !== epoch
      )
        setPreferredModel(res.preferred_model);
      if (res.model_selection_reset && res.model_selection_reset_notice) {
        toast.info(res.model_selection_reset_notice);
        showNativeNotification({
          id: 'model-selection-reset:catalog',
          title: 'Chatter',
          body: res.model_selection_reset_notice,
        });
      }
      if (res.auto_reasoning_levels) setAutoReasoningLevels(res.auto_reasoning_levels);
      if (res.auto_supports_vision) setAutoSupportsVision(res.auto_supports_vision);
    } catch {
      if (!current()) return;
      modelCatalogEpochRef.current = epoch;
      setModelError(t('chat.toasts.modelChangeFailed'));
    }
    try {
      const res = await api.getReasoningLevel();
      if (!current()) return;
      if (
        selection === modelSelectionVersionRef.current &&
        modelOperationRef.current?.epoch !== epoch
      ) {
        savedReasoningLevelRef.current = res.reasoning_level;
        setReasoningLevel(res.reasoning_level);
      }
    } catch {
      if (!current()) return;
      setModelError(t('chat.toasts.reasoningChangeFailed'));
    }
    try {
      const res = await api.getContextTokenLimit();
      if (!current()) return;
      setSelectedContextLimit(res.max_context_tokens);
    } catch {}
    if (current()) setModelsLoading(false);
  }, [modelScope, composerMountedRef, t]);

  const selectPreferredModel = useCallback(
    async (modelId: string | null) => {
      const epoch = modelScopeRef.current.epoch;
      if (modelCatalogEpochRef.current !== epoch || modelOperationRef.current?.epoch === epoch)
        return;
      if (modelId !== null && !modelsCatalog.some((model) => model.id === modelId)) return;
      const operation = { epoch };
      modelOperationRef.current = operation;
      modelSelectionVersionRef.current++;
      const current = () => composerMountedRef.current && modelScopeRef.current.epoch === epoch;
      setModelBusy(true);
      setModelError(null);
      try {
        await api.setPreferredModel(modelId);
        if (!current()) return;
        setPreferredModel(modelId);
        let currentContextLimit = selectedContextLimit;
        try {
          const limit = await api.getContextTokenLimit();
          if (!current()) return;
          currentContextLimit = limit.max_context_tokens;
          setSelectedContextLimit(currentContextLimit);
        } catch {
          // Keep the previous limit if the server could not refresh it.
        }
        const modelContext = modelId
          ? modelsCatalog.find((model) => model.id === modelId)?.context_length
          : null;
        if (
          current() &&
          modelContext &&
          currentContextLimit &&
          currentContextLimit > modelContext
        ) {
          toast.info(
            t('chat.toasts.modelContextLimited', {
              selected: Math.round(currentContextLimit / 1000),
              model: Math.round(modelContext / 1000),
            }),
          );
        }
      } catch {
        if (!current()) return;
        const error = t('chat.toasts.modelChangeFailed');
        setModelError(error);
        toast.error(error);
      } finally {
        if (modelOperationRef.current === operation) modelOperationRef.current = null;
        if (current()) setModelBusy(false);
      }
    },
    [composerMountedRef, modelsCatalog, selectedContextLimit, t],
  );

  // Load models catalog and reasoning settings whenever this view changes account or server.
  useEffect(() => {
    setModelsCatalog([]);
    setPreferredModel(null);
    setSelectedContextLimit(null);
    setModelBusy(false);
    setModelError(null);
    setReasoningLevel(null);
    savedReasoningLevelRef.current = null;
  }, [modelScope]);

  useEffect(() => {
    const refreshModels = () => {
      void loadModelConfiguration();
    };
    refreshModels();
    const unsubscribeConnect = api.onWebSocketConnect(refreshModels);
    const unsubscribeCatalog = api.onModelCatalogUpdated(refreshModels);
    return () => {
      unsubscribeConnect();
      unsubscribeCatalog();
    };
  }, [loadModelConfiguration]);

  const selectedModel = modelsCatalog.find((model) => model.id === preferredModel);
  const availableLevels = useMemo<(api.ReasoningLevel | null)[]>(
    () => [
      null,
      ...(preferredModel ? (selectedModel?.reasoning_levels ?? []) : autoReasoningLevels),
    ],
    [preferredModel, selectedModel, autoReasoningLevels],
  );

  const selectReasoningLevel = useCallback(
    async (level: api.ReasoningLevel | null) => {
      const epoch = modelScopeRef.current.epoch;
      if (
        modelsLoading ||
        modelCatalogEpochRef.current !== epoch ||
        modelOperationRef.current?.epoch === epoch
      )
        return;
      if (!availableLevels.includes(level)) return;
      const operation = { epoch };
      modelOperationRef.current = operation;
      modelSelectionVersionRef.current++;
      const current = () => composerMountedRef.current && modelScopeRef.current.epoch === epoch;
      setModelBusy(true);
      setModelError(null);
      try {
        await api.setReasoningLevel(level);
        if (!current()) return;
        savedReasoningLevelRef.current = level;
        setReasoningLevel(level);
      } catch {
        if (!current()) return;
        setReasoningLevel(savedReasoningLevelRef.current);
        const error = t('chat.toasts.reasoningChangeFailed');
        setModelError(error);
        toast.error(error);
      } finally {
        if (modelOperationRef.current === operation) modelOperationRef.current = null;
        if (current()) setModelBusy(false);
      }
    },
    [composerMountedRef, modelsLoading, availableLevels, t],
  );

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

  const automaticSupportsVision = isPro ? autoSupportsVision.pro : autoSupportsVision.lite;
  const modelsCurrent = modelCatalogEpochRef.current === modelScopeRef.current.epoch;
  const configuredLimit = modelsCurrent ? selectedContextLimit : null;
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
      automaticLabel: t('chat.reasoning.auto'),
      automaticSupportsVision: modelsCurrent && automaticSupportsVision,
      contextLimit: configuredLimit,
      reasoning: {
        label: t('chat.reasoning.label'),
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
      selectedName: selectedModel?.name,
      preferredModel,
      automaticSupportsVision,
      disabled: modelsLoading || modelBusy,
      selectPreferredModel,
      availableLevels,
      levelLabels: LEVEL_LABELS,
      reasoningLevel,
      setReasoningLevel,
      selectReasoningLevel,
    },
    shellModels,
    contextLimit,
    loadModelConfiguration,
    setPreferredModel,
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
