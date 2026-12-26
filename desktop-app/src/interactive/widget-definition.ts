import * as React from 'react';
import type { layerEvents } from './layer-events';

type Events = ReturnType<typeof layerEvents>;
type Definition = { controller(): object; view(props: Record<string, unknown>): React.ReactNode };
type Snapshot = { state: Record<string, unknown>; actions: string[] };
const actionEvent = 'chatter:widget-action';

// The same default export is loaded in both environments. Only SharedRuntime
// runs the controller, and only the mounted card calls the view.
export function widgetController(useEvent: Events['useEvent'], publish?: (value: Snapshot) => void) {
  return function defineWidget({ controller: useController }: Definition) {
    return function SharedRuntime() {
      const model = useController();
      if (!model || typeof model !== 'object' || Array.isArray(model) || model instanceof Promise)
        throw Error('defineWidget: controller must return an object with JSON data and actions');
      const state = Object.create(null);
      const actions = new Map<string, (...args: unknown[]) => unknown>();
      for (const [key, value] of Object.entries(model)) {
        if (typeof value === 'function') actions.set(key, value);
        else state[key] = value;
      }
      useEvent(actionEvent, (payload, source) => {
        if (source.layer !== 'Widget' || !Array.isArray(payload)) return;
        const [name, ...args] = payload;
        actions.get(name)?.(...args);
      });
      React.useLayoutEffect(() => publish?.({ state, actions: [...actions.keys()] }));
      return null;
    };
  };
}

export function widgetCard(useSnapshot: () => unknown, emit: Events['emit']) {
  return function defineWidget({ view }: Definition) {
    function View({ snapshot }: { snapshot: Snapshot }) {
      // Changing data or controller closures must not invalidate view effects
      // depending on an action. useEvent dispatches to the latest implementation.
      const actions = React.useMemo(() => Object.fromEntries(snapshot.actions.map(name => [
        name, (...args: unknown[]) => {
          // React supplies a SyntheticEvent to <button onClick={increment}>.
          if (args.length === 1 && typeof (args[0] as React.SyntheticEvent)?.preventDefault === 'function') args = [];
          void emit(actionEvent, [name, ...args]);
        },
      ])), [JSON.stringify(snapshot.actions)]);
      return view({ ...snapshot.state, ...actions });
    }
    return function WidgetCard() {
      const snapshot = useSnapshot() as Snapshot | null;
      return snapshot && React.createElement(View, { snapshot });
    };
  };
}
