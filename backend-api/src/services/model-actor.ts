import { AsyncLocalStorage } from 'node:async_hooks';

export type ModelActor = { userId?: number; isAdmin: boolean };
const actors = new AsyncLocalStorage<ModelActor>();
export const withModelActor = <T>(actor: ModelActor, action: () => T): T => actors.run(actor, action);
export const currentModelActor = () => actors.getStore();
