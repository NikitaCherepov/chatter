import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatContextTokens, ReasoningLevel } from '../lib/api';
import type { useChatModels } from '../lib/use-chat-models';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { ModelSettingsPopover } from './ModelSettingsPopover';
import { Select } from './Select';
import Slider from './Slider';
import s from '../pages/ChatPage.module.scss';

type ModelControlsProps = ReturnType<typeof useChatModels>['controls'] & { showTokens: boolean };

export const ChatModelControls = memo(function ChatModelControls({
  modelsCatalog,
  selectedName,
  preferredModel,
  automaticSupportsVision,
  disabled,
  showTokens,
  selectPreferredModel,
  availableLevels,
  levelLabels,
  reasoningLevel,
  setReasoningLevel,
  selectReasoningLevel,
}: ModelControlsProps) {
  const { t } = useTranslation();
  const automatic = t('chat.reasoning.auto');
  return (
    <ModelSettingsPopover className={s.modelSettings} label={selectedName || automatic}>
      <div className={s.modelControls}>
        <div className={s.modelSelector}>
          {modelsCatalog.length > 0 && (
            <>
              <label className={s.modelLabel}>{t('chat.model.label')}</label>
              <div className={s.modelSelectWrap}>
                <Select
                  inline
                  maxVisibleItems={5}
                  options={[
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
                  ]}
                  value={preferredModel || ''}
                  disabled={disabled}
                  onChange={(val) => {
                    void selectPreferredModel(val || null);
                  }}
                  placeholder={automatic}
                />
              </div>
            </>
          )}
        </div>
        <AnimatedCollapse open={availableLevels.length > 1}>
          <div className={s.reasoningControl}>
            <Slider
              mode="discrete"
              label={t('chat.reasoning.label')}
              values={availableLevels}
              labels={levelLabels}
              value={reasoningLevel}
              onChange={(value) => setReasoningLevel(value as ReasoningLevel | null)}
              disabled={disabled}
              onCommit={() => {
                void selectReasoningLevel(reasoningLevel);
              }}
            />
          </div>
        </AnimatedCollapse>
      </div>
    </ModelSettingsPopover>
  );
});

export const ChatContextUsage = memo(function ChatContextUsage({
  contextTokens,
  locale,
}: {
  contextTokens: ChatContextTokens | null;
  locale: string;
}) {
  const { t } = useTranslation();
  const cachePercent =
    contextTokens && contextTokens.latest_prompt_tokens > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              (contextTokens.latest_cache_hit_tokens / contextTokens.latest_prompt_tokens) * 100,
            ),
          ),
        )
      : null;
  return (
    <div
      className={s.contextTokensCompact}
      title={
        !contextTokens
          ? undefined
          : contextTokens.latest_total_tokens > 0
            ? t('chat.context.providerTooltip', {
                input: contextTokens.latest_prompt_tokens.toLocaleString(locale),
                cacheHit: contextTokens.latest_cache_hit_tokens.toLocaleString(locale),
                cacheMiss: contextTokens.latest_cache_miss_tokens.toLocaleString(locale),
                output: contextTokens.latest_completion_tokens.toLocaleString(locale),
                reasoning: contextTokens.latest_reasoning_tokens.toLocaleString(locale),
                model: contextTokens.latest_model_name || t('chat.model.automatic'),
              })
            : t('chat.context.tooltip', {
                active: contextTokens.active_messages,
                archived: contextTokens.archived_messages,
                promptTokens: contextTokens.system_prompt_tokens.toLocaleString(locale),
                reasoning:
                  contextTokens.reasoning_tokens > 0
                    ? `\n${t('chat.context.reasoning')}: ${contextTokens.reasoning_tokens.toLocaleString(locale)} tk`
                    : '',
              })
      }
    >
      <span className={s.contextTokensValue}>
        {contextTokens?.current_context_tokens.toLocaleString(locale) ?? '—'}
      </span>
      <span className={s.contextTokensLabel}> tk</span>
      <span className={s.contextCacheTokens}>
        <span>{t('chat.context.cache')}</span>
        <span
          className={s.contextCacheTrack}
          role="progressbar"
          aria-label={t('chat.context.cache')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={cachePercent ?? undefined}
        >
          <span style={{ width: `${cachePercent ?? 0}%` }} />
        </span>
        <span className={s.contextCachePercent}>{cachePercent ?? '—'}%</span>
      </span>
    </div>
  );
});
