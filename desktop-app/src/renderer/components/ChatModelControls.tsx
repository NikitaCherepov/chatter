import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatContextTokens, ReasoningLevel } from '../lib/api';
import { useChatModels, type useModelCatalog } from '../lib/use-chat-models';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { ModelSettingsPopover } from './ModelSettingsPopover';
import { Select } from './Select';
import { useModelOptions } from './useModelOptions';
import Slider from './Slider';
import s from '../pages/ChatPage.module.scss';

type ModelControlsProps = ReturnType<typeof useChatModels>['controls'] & { showTokens: boolean };

const INHERIT = '__inherit__';

export function AccountModelControls({ catalog }: { catalog: ReturnType<typeof useModelCatalog> }) {
  const { controls } = useChatModels(catalog, 'account');
  return <ModelSelection {...controls} showTokens={false} />;
}

export const ChatModelControls = memo(function ChatModelControls(props: ModelControlsProps) {
  const { t } = useTranslation();
  return (
    <ModelSettingsPopover className={s.modelSettings} label={props.selectedName || t('chat.reasoning.auto')}>
      <ModelSelection key={props.chatId} {...props} inline />
    </ModelSettingsPopover>
  );
});

function ModelSelection({
  modelsCatalog, preferredModel, automaticSupportsVision, disabled, showTokens, selectPreferredModel,
  availableLevels, levelLabels, reasoningLevel, selectReasoningLevel, scoped, inherited,
  inheritedLabel, reasoningInherited, defaultLevel, inline = false,
}: ModelControlsProps & { inline?: boolean }) {
  const { t } = useTranslation();
  const options = useModelOptions(modelsCatalog, automaticSupportsVision, showTokens);
  const [draft, setDraft] = useState<string | null>();
  const inheritedLevel = levelLabels[String(availableLevels.includes(defaultLevel) ? defaultLevel : null)];
  const defaultLabel = `${inheritedLevel} (${t('chat.model.default').toLocaleLowerCase()})`;
  const selected = reasoningInherited ? INHERIT : reasoningLevel;
  return (
    <div className={s.modelControls}>
      <div className={s.modelSelector}>
        <label className={s.modelLabel}>{t('chat.model.default')}</label>
        <div className={s.modelSelectWrap}>
          <Select
            inline={inline}
            ariaLabel={t(inline ? 'chat.model.label' : 'chat.model.default')}
            maxVisibleItems={5}
            options={scoped ? [{ value: INHERIT, label: inheritedLabel }, ...options] : options}
            value={inherited ? INHERIT : preferredModel || ''}
            disabled={disabled}
            onChange={value => void selectPreferredModel(value === INHERIT ? undefined : value || null)}
          />
        </div>
      </div>
      <AnimatedCollapse open={availableLevels.length > 1}>
        <div className={s.reasoningControl} data-inheritable={scoped || undefined} title={scoped ? defaultLabel : undefined}>
          <Slider
            mode="discrete"
            label={t('chat.reasoning.label')}
            values={scoped ? [INHERIT, ...availableLevels] : availableLevels}
            labels={{ ...levelLabels, [INHERIT]: defaultLabel }}
            value={draft === undefined ? selected : draft}
            onChange={setDraft}
            disabled={disabled}
            onCommit={() => {
              if (draft === undefined) return;
              void selectReasoningLevel(draft === INHERIT ? undefined : draft as ReasoningLevel | null)
                .finally(() => setDraft(undefined));
            }}
          />
        </div>
      </AnimatedCollapse>
    </div>
  );
}

export const ChatContextUsage = memo(function ChatContextUsage({
  contextTokens,
  locale,
}: {
  contextTokens: ChatContextTokens | null;
  locale: string;
}) {
  const { t } = useTranslation();
  const cachePercent =
    contextTokens && contextTokens.latest_prompt_tokens > 0 && contextTokens.latest_cache_usage_reported !== false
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
      data-appearance-part="context-usage"
      title={
        !contextTokens
          ? undefined
          : contextTokens.latest_total_tokens > 0
            ? t('chat.context.providerTooltip', {
                input: contextTokens.latest_prompt_tokens.toLocaleString(locale),
                cacheHit: cachePercent === null ? '—' : contextTokens.latest_cache_hit_tokens.toLocaleString(locale),
                cacheMiss: cachePercent === null ? '—' : contextTokens.latest_cache_miss_tokens.toLocaleString(locale),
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
          data-appearance-part="cache-track"
          role="progressbar"
          aria-label={t('chat.context.cache')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={cachePercent ?? undefined}
        >
          <span data-appearance-part="cache-fill" style={{ width: `${cachePercent ?? 0}%` }} />
        </span>
        <span className={s.contextCachePercent}>{cachePercent === null ? '—' : `${cachePercent}%`}</span>
      </span>
    </div>
  );
});
