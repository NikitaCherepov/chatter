import type express from 'express';
import { getUserById } from './chats.js';
import {
  getAvailableToolDefinitions,
  runTool,
  runCompletion,
  normalizeTokenUsage,
  ensureUtilityAiQuota,
  resolveSubagentModelPolicy,
} from './ai.js';
import { getEnabledMacros } from './macros.js';
import { sendToDesktop } from '../ws-clients.js';
import { canReadChatMessages } from './chat-rooms.js';
import { applyRoleplayRestrictions, isRoleplayToolAllowed } from './chat-roleplay.js';
import { getChatMemorySettings } from './memory-foundation.js';
import { withModelActor } from './model-access.js';
import { withChatGptActor } from './chatgpt-connections.js';
import { getPlanLimits } from './plan-limits.js';
import { chargeTokens, checkQuota, isModelFree } from './token-quota.js';
import type { DirectToolImage } from './tools/image-input.js';
import type { TokenUsageCall, DesktopActionPayload, MapUpdatePayload } from '../types.js';

function owner(userId: number) {
  const user = getUserById(userId);
  if (!user || (user.status !== 'approved' && user.is_admin !== 1))
    throw Error('user_not_approved');
  return user;
}
export function runtimeToolCatalog(userId: number, chatId?: number) {
  const user = owner(userId);
  if (
    chatId !== undefined &&
    (!Number.isSafeInteger(chatId) || chatId <= 0 || !canReadChatMessages(userId, chatId))
  )
    throw Error('runtime_chat_unavailable');
  let flags = {};
  try {
    flags = JSON.parse(user.feature_flags || '{}');
  } catch {}
  const roleplay = chatId ? getChatMemorySettings(userId, chatId).roleplay_mode === 1 : false;
  return getAvailableToolDefinitions(userId, {
    desktop: true,
    agents: true,
    flags: applyRoleplayRestrictions(flags, roleplay),
  }).filter((tool) => isRoleplayToolAllowed(tool.function.name, roleplay));
}

/** Same authenticated user's tool path as chat: feature flags and native per-tool confirmations. */
export async function callRuntimeTool(
  userId: number,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  chatId?: number,
) {
  const user = owner(userId),
    defs = runtimeToolCatalog(userId, chatId);
  if (!defs.some((tool) => tool.function.name === name)) throw Error('runtime_tool_unavailable');
  const isAdmin = user.is_admin === 1 || user.role === 'admin';
  const charge = (usage: TokenUsageCall) =>
    chargeTokens({
      userId,
      route: 'runtime-tool:' + name,
      modelId: usage.uniqueId || usage.model || null,
      modelName: usage.model,
      providerName: usage.provider,
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
      totalTokens: usage.total_tokens,
      cacheHitTokens: usage.cache_hit_tokens,
      cacheMissTokens: usage.cache_miss_tokens,
      reasoningTokens: usage.reasoning_tokens,
      upstreamProviderSlug: usage.upstreamProviderSlug,
      actualCostUsd: usage.actualCostUsd,
    });
  const images: Array<{ image_base64: string; image_url?: string; prompt_used: string }> = [],
    directImages: { items: DirectToolImage[] } = { items: [] };
  const desktopAction: { value: DesktopActionPayload | null } = { value: null },
    mapUpdate: { value: MapUpdatePayload | null } = { value: null };
  return withModelActor({ userId, isAdmin }, () =>
    withChatGptActor(isAdmin, async () => {
      signal.throwIfAborted();
      const subagentPolicy = name === 'spawn_subagent' || name === 'invoke_subagent'
        ? resolveSubagentModelPolicy(user)
        : undefined;
      if (subagentPolicy) ensureUtilityAiQuota(userId, subagentPolicy.manualModel?.id, 'pro');
      const shouldStopForQuota = subagentPolicy ? (latestUsage: TokenUsageCall) =>
        !isModelFree(latestUsage.uniqueId || latestUsage.model) &&
        !checkQuota(userId, user.is_admin === 1, getPlanLimits(user.plan).billing_mode).ok : undefined;
      const result = await runTool(
        user,
        Number(user.timezone_offset) || 0,
        name,
        JSON.stringify(args),
        async (payload) => {
          ensureUtilityAiQuota(userId, user.preferred_model, 'pro');
          const completion = await runCompletion('pro', payload, undefined, signal);
          charge({
            ...normalizeTokenUsage(completion.response?.usage),
            model: completion.usedModel || 'unknown',
            provider: completion.usedProvider || 'unknown',
            uniqueId: completion.usedUniqueId,
            actualCostUsd: completion.actualCostUsd,
            upstreamProviderSlug: completion.upstreamProviderSlug,
          });
          return completion;
        },
        images,
        undefined,
        desktopAction,
        mapUpdate,
        getEnabledMacros(userId),
        signal,
        {
          chatId,
          manualModel: subagentPolicy?.manualModel,
          subagentMode: subagentPolicy?.subagentMode,
          subagentReasoningLevel: subagentPolicy?.subagentReasoningLevel,
          availableToolDefs: defs,
          onVisionUsageCall: charge,
          onSubagentUsageCall: (_name, usage) => charge(usage),
          shouldStopForQuota,
          currentModelSupportsVision: true,
          directImageSink: directImages,
        },
      );
      signal.throwIfAborted();
      if (desktopAction.value)
        sendToDesktop(userId, { type: 'desktop_action', ...desktopAction.value, chat_id: chatId });
      if (mapUpdate.value) sendToDesktop(userId, { type: 'map_update', ...mapUpdate.value });
      let value: unknown;
      try {
        value = JSON.parse(result);
      } catch {
        value = result;
      }
      // Preserve the existing media side channels for interfaces, without a vision-model detour.
      if (images.length || directImages.items.length)
        return { result: value, images, directImages: directImages.items };
      return value;
    }),
  );
}
export function registerRuntimeServices(
  app: ReturnType<typeof express>,
  accountId: (req: any) => number,
  invoke = callRuntimeTool,
  catalog = runtimeToolCatalog,
) {
  app.get('/api/v1/runtime/tools', (req, res) => {
    try {
      res.set('Cache-Control', 'no-store').json({ tools: catalog(accountId(req)) });
    } catch (error: any) {
      res.status(403).json({ error: error.message });
    }
  });
  app.post('/api/v1/runtime/invoke', async (req, res) => {
    const cancel = new AbortController(),
      close = () => cancel.abort();
    res.once('close', close);
    try {
      const { operation, params = {}, chatId } = req.body ?? {},
        userId = accountId(req);
      if (
        typeof operation !== 'string' ||
        !params ||
        typeof params !== 'object' ||
        Array.isArray(params) ||
        JSON.stringify(params).length > 65536
      )
        throw Error('runtime_bad_params');
      const definitions = catalog(userId, chatId);
      if (operation === 'tools.list') {
        res.json({ tools: definitions });
        return;
      }
      if (!definitions.some((tool) => tool.function.name === operation))
        throw Error('runtime_tool_unavailable');
      const result = await invoke(userId, operation, params, cancel.signal, chatId);
      if (!res.destroyed) res.json(result);
    } catch (error: any) {
      if (!cancel.signal.aborted)
        console.warn('[runtime-tool] failed', {
          userId: accountId(req),
          operation: req.body?.operation,
          error: error?.message,
        });
      if (!res.destroyed)
        res
          .status(400)
          .json({
            error:
              error?.message?.startsWith('runtime_') || error?.message === 'user_not_approved' ||
                error?.message === 'model_access_denied' || error?.message === 'quota_exceeded'
                ? error.message
                : 'runtime_tool_failed',
          });
    } finally {
      res.removeListener('close', close);
    }
  });
}
