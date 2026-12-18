
import { parseRuntimeResourceEvent, type RuntimeResourceEvent } from '../../main/runtime-services-types';

type ResourceListener = (event: RuntimeResourceEvent) => void;

export function createRuntimeResourceEvents(captureSession: () => () => boolean) {
  const listeners = new Set<ResourceListener>();
  const publish = (event: RuntimeResourceEvent) => {
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { console.warn('[ws] runtime resource listener failed', error); }
    }
  };

  return {
    subscribe(listener: ResourceListener) {
      const currentSession = captureSession();
      const scoped: ResourceListener = event => {
        if (currentSession()) listener(event);
      };
      listeners.add(scoped);
      return () => { listeners.delete(scoped); };
    },
    relay(raw: unknown) {
      if ((raw as { type?: unknown } | null)?.type === 'connected') publish({ type: 'connected' });
      else {
        const event = parseRuntimeResourceEvent(raw);
        if (event) publish(event);
      }
    },
    connect(isCurrentSocket: () => boolean) {
      const currentSession = captureSession();
      let confirmed = false;
      return (message: unknown) => {
        if (!isCurrentSocket() || !currentSession()) return;
        const type = (message as { type?: unknown } | null)?.type;
        // The server only responds to a client ping after it has authenticated the socket.
        if (type === 'pong' && !confirmed) {
          confirmed = true;
          publish({ type: 'connected' });
        } else if (type === 'resource_changed' && confirmed) {
          const event = parseRuntimeResourceEvent(message);
          if (event) publish(event);
        }
      };
    },
  };
}


