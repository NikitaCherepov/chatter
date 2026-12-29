import * as React from 'react';
import type { layerEvents } from './layer-events';

type Events = ReturnType<typeof layerEvents>;
import type { controllerView } from './controller-view';
import { cardInput } from './card-tree';
type Definition = { render?: 'controller'; controller(): object; view(props: Record<string, unknown>): React.ReactNode };
type Snapshot = { state: Record<string, unknown>; actions: string[] };
const actionEvent = 'chatter:widget-action';

// A card spanning displays has one owner and additional visual copies.
export const WidgetReplica = React.createContext(false);

// The controller always owns actions. An isolated card also owns its React view.
export function widgetController(useEvent: Events['useEvent'], publish?: (value: Snapshot) => void, createView?: () => ReturnType<typeof controllerView>) {
  return function defineWidget({ controller: useController, render, view: View }: Definition) {
    const isolated = render === 'controller' ? createView?.() : undefined;
    function IsolatedView({ model }: { model: object }) {
      useEvent(cardInput, (payload, source) => {
        if (source.layer === 'Widget') isolated!.input(payload);
      });
      React.useLayoutEffect(() => { isolated!.render(React.createElement(View, model as Record<string, unknown>)); });
      React.useLayoutEffect(() => () => isolated!.render(null), []);
      return null;
    }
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
      return isolated ? React.createElement(IsolatedView, { model }) : null;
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
