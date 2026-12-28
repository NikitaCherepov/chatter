import * as React from 'react';
import { cardAttribute, cardControls, cardEvents, cardInput, CardTree, type CardUpdate } from '../../interactive/card-tree';
import type { layerEvents } from '../../interactive/layer-events';

type Emit = ReturnType<typeof layerEvents>['emit'];
type Input = [number, string, Record<string, unknown>];

// Never interpret a module, HTML string, event handler or arbitrary component
// name received over a controller port in the application document.
export function cardProjection(emit: Emit, fail: (error: unknown) => void) {
  let tree = new CardTree();
  const watchers = new Map<number, Set<() => void>>();
  const pending = new Map<string, Input>();
  let frame = 0;
  function flush() {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const payload of pending.values()) void emit(cardInput, payload).catch(fail);
    pending.clear();
  }
  function dispatch(id: number, name: string, e: React.SyntheticEvent<HTMLInputElement>) {
    const field = e.currentTarget;
    const { value, checked } = field;
    const { key, altKey, shiftKey, ctrlKey, metaKey } = e as React.KeyboardEvent<HTMLInputElement>;
    const { pointerId, clientX, clientY, buttons, button } = e as React.PointerEvent<HTMLInputElement>;
    const payload: Input = [id, name, { value, checked, key, altKey, shiftKey, ctrlKey, metaKey,
      pointerId, clientX, clientY, buttons, button }];
    if ((name === 'onChange' || name === 'onInput') &&
      (field.tagName === 'TEXTAREA' || (field.tagName === 'INPUT' && !['checkbox','radio'].includes(field.type))) &&
      !(e.nativeEvent as InputEvent).isComposing) {
      pending.set(id + name, payload);
      frame ||= requestAnimationFrame(flush);
      return;
    }
    flush();
    void emit(cardInput, payload).catch(fail);
  }
  function watch(id: number, notify: () => void) {
    const group = watchers.get(id) ?? new Set();
    group.add(notify);
    watchers.set(id, group);
    return () => { group.delete(notify); if (!group.size) watchers.delete(id); };
  }
  function notify(id: number) { watchers.get(id)?.forEach(fn => fn()); }
  function available() { return tree.rows.has(0); }
  return {
    reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      pending.clear();
      tree = new CardTree();
      notify(0);
    },
    update(update: CardUpdate) {
      try {
        tree.apply(update);
        if (update.full) {
          const seen = new Set<number>();
          const check = (id: number, depth: number) => {
            if (seen.has(id) || depth > 128 || !tree.rows.has(id)) throw Error('Invalid controller view hierarchy');
            seen.add(id);
            tree.rows.get(id)![3].forEach(child => check(child, depth + 1));
          };
          check(0, 0);
          if (seen.size !== tree.rows.size) throw Error('Disconnected controller view node');
        }
        for (const [id] of update.rows) notify(id);
      } catch (error) { fail(error); }
    },
    Content({ children }: React.PropsWithChildren) {
      return React.useSyncExternalStore(fn => watch(0, fn), available) ? children : null;
    },
    component(ui: Record<string, React.ElementType>, useWidget: () => unknown) {
      const controls = new Map<string, React.ElementType>(cardControls.map(name => [name, ui[name]]));
      function Node({ id }: { id: number }): React.ReactNode {
        const row = React.useSyncExternalStore(fn => watch(id, fn), () => tree.rows.get(id));
        if (!row) return null;
        const [, tag, attrs, children] = row;
        if (tag === '#') return attrs.hidden ? null : String(attrs.text ?? '');
        const elements = children.map(child => React.createElement(Node, { key: child, id: child }));
        if (tag === 'root') return elements;
        const props: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(attrs)) {
          if (cardEvents.has(name) && value === true) props[name] = (e: React.SyntheticEvent<HTMLInputElement>) => dispatch(id, name, e);
          else if (name === 'style' && value && typeof value === 'object') props.style =
            Object.fromEntries(Object.entries(value).filter(([key, v]) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(key) &&
              (typeof v === 'number' || typeof v === 'string' && !/url\s*\(|\\|image-set/i.test(v))));
          else if (cardAttribute.test(name) && ['string','boolean','number'].includes(typeof value)) props[name] = value;
        }
        if (tag === 'input' && props.type === 'file') throw Error('File inputs are unavailable in controller views');
        // The browser owns typing and selection while waiting for the controller.
        if (['input','textarea','select'].includes(tag)) {
          const { value, checked } = props;
          if (value !== undefined) { props.defaultValue = value; delete props.value; }
          if (checked !== undefined) { props.defaultChecked = checked; delete props.checked; }
          props.ref = (field: HTMLInputElement | null) => {
            if (!field) return;
            if (value !== undefined && field.value !== String(value) && !pending.has(id + 'onChange') &&
              !pending.has(id + 'onInput')) field.value = String(value);
            if (typeof checked === 'boolean') field.checked = checked;
          };
        }
        return React.createElement(controls.get(tag) ?? tag, props, ...elements);
      }
      return function ControllerCard() {
        const widget = useWidget();
        const layout = JSON.stringify(widget);
        React.useLayoutEffect(() => {
          if (layout) void emit(cardInput, [0, 'layout', widget]).catch(fail);
        }, [layout]);
        return React.createElement(Node, { id: 0 });
      };
    },
  };
}
