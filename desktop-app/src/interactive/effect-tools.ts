import { useThemeTools } from './custom-tools-sdk';

// Only the controller has a tool port. No Electron objects enter the effect document.
export function effectTools(port: MessagePort, enabled: boolean) {
  Object.assign(window, { useThemeTools });
  if (!enabled) return;
  type Handler = (name: string, args: unknown, ctx: { id: string; chatId?: number; cancelled?: boolean }) => Promise<unknown>;
  let handler: Handler | undefined;
  let revision = 0;
  function registerTools(definitions: unknown, execute: Handler) {
    const registrationId = String(++revision);
    handler = execute;
    port.postMessage({ registration: { registrationId, definitions } });
    return () => {
      if (handler !== execute) return;
      handler = undefined;
      port.postMessage({ registration: { registrationId, definitions: [] } });
    };
  }
  Object.assign((window as any).chatter, { registerTools });
  return async (call: { id: string; chatId: number; registrationId: string; name: string; args: unknown } | string) => {
    if (typeof call === 'string') return handler?.('', {}, { id: call, cancelled: true });
    const { id, chatId, registrationId, name, args } = call;
    try {
      if (!handler || registrationId !== String(revision)) throw Error('theme_tool_unavailable');
      const result = await handler(name, args, { id, chatId });
      port.postMessage({ toolResult: { id, result: result ?? null } });
    } catch (error) {
      port.postMessage({ toolResult: { id, error: String(error instanceof Error ? error.message : error).slice(0, 500) } });
    }
  };
}
