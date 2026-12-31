import { db } from '../db.js';
import { adminAssistantModels, adminAssistantModel } from './ai.js';
import { withChatGptActor } from './chatgpt-connections.js';
import { currentModelActor, withModelActor } from './model-access.js';
import { getOverrideMap } from './token-quota.js';
import { runSubagent } from './subagents/runner.js';
import { consultation, type AssistantRequest } from './settings-assistant.js';
import { loadPrompt } from './subagents/registry.js';
import { adminModelTools, type AdminCard } from './subagents/tools/admin-model-tools.js';
import { adminStatisticsTools } from './subagents/tools/admin-statistics-tools.js';

function keyNames() {
  return db.prepare('SELECT id, name FROM api_keys ORDER BY id').all() as {id: number; name: string}[];
}

export function adminAssistantCatalog() {
  const providers = Object.fromEntries([...getOverrideMap()].filter(([, m]) => m.openrouter_provider_slug)
    .map(([id, m]) => [id, m.openrouter_provider_slug]));
  return { models: [{ id: 'auto', name: 'Auto' }, ...adminAssistantModels()], keys: keyNames(), providers };
}

export async function adminConsultation(body: AssistantRequest & { modelId: string; cards: AdminCard[] },
  signal: AbortSignal, keyUsage: (id: number) => string[]) {
  const chat = consultation(body, true, true);
  const selected = body.current === 'users' && body.selectedUserId && body.selectedUsage
    ? { userId: body.selectedUserId, from: body.selectedUsage.from, to: body.selectedUsage.to } : undefined;
  const manualModel = adminAssistantModel(body.modelId);
  if (!manualModel && body.modelId !== 'auto') throw new Error('assistant_model_unavailable');

  const { tools: modelTools, changes } = adminModelTools(body.cards, keyNames(), keyUsage, body.messages.at(-1)!.text);
  const tools = [...chat.tools, ...modelTools, ...adminStatisticsTools(body.timeZone, selected)];
  const systemPrompt = chat.systemPrompt + '\n' + loadPrompt('admin-assistant.md').body;
  // A manager session is not a desktop account. No user chats, quota or shared user tools.
  const result = await withModelActor(currentModelActor() ?? { isAdmin: true }, () => withChatGptActor(true, () => runSubagent({
    agent: { name: 'admin_assistant', description: 'Chatter admin assistant', systemPrompt, systemPromptText: systemPrompt,
      tools, maxLoops: 12, maxTokens: 4096 },
    task: chat.input,
    ctx: { userId: 0, timezoneOffset: 0, isDesktop: false, signal, restrictSharedTools: true,
      manualModel, subagentMode: manualModel ? 'manual' : 'auto' },
  })));
  return { ...chat.result(result.answer), changes };
}
