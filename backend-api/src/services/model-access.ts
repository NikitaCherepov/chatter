import { currentModelActor } from './model-actor.js';
export { currentModelActor, withModelActor, type ModelActor } from './model-actor.js';
import { allModels, getModelSettings } from './model-settings.js';
import { canUseChatGptConnection } from './chatgpt-connections.js';

const clients = new WeakMap<object, { cardId: string; route: string }>();
export const registerModelAccessClient = (client: object, cardId: string, route: string) => clients.set(client, { cardId, route });
export function canUseModel(uniqueId: string | null | undefined, actor = currentModelActor(), client?: object): boolean {
  if (!uniqueId) return true;
  const settings = getModelSettings();
  const ref = client && clients.get(client);
  const candidates = ref ? ref.route === 'manual' ? settings.manualModels : ref.route === 'pro' ? settings.proModels : ref.route === 'lite' ? settings.liteModels : ref.route === 'vision-pro' ? [settings.visionModel] : [] : allModels(settings);
  const matching = candidates.filter(model => model.model && (ref ? model.id === ref.cardId : model.uniqueId === uniqueId));
  const entries = matching.filter(model => !model.paused);
  if ((ref || matching.length) && !entries.length) return false;
  return entries.every(model => {
    const mode = model.accessMode || (model.adminOnly ? 'admins' : 'all');
    if (mode === 'admins' && !actor?.isAdmin) return false;
    if (mode === 'selected' && (!actor?.userId || !model.allowedUserIds?.includes(actor.userId))) return false;
    if (model.auth === 'chatgpt') {
      try { if (!canUseChatGptConnection(model.chatGptConnectionId!, actor)) return false; }
      catch { return false; }
    }
    return true;
  });
}
export function assertModelAccess(uniqueId: string | null | undefined, client?: object) {
  if (!canUseModel(uniqueId, undefined, client)) throw new Error('model_access_denied');
}
