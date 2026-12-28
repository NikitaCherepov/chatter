import * as React from 'react';
import Reconciler from 'react-reconciler';
import { cardAttribute, cardEvents, cardTags, type CardProps, type CardRow, type CardUpdate } from './card-tree';

type Node = { id: number; tag: string; props: CardProps; children: Node[]; sent?: string; hidden?: boolean };
const noop = () => {};
const nil = () => null;
const no = () => false;

// Only host elements cross the frame boundary. Components, hooks, callbacks
// and their closures belong to this React root for the instance's lifetime.
export function controllerView(port: MessagePort, report: (error: unknown) => void) {
  let widget: unknown;
  const subscribers = new Set<() => void>();
  const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };
  const snapshot = () => widget;
  let sequence = 0, priority = 0, full = true;
  const nodes = new Map<number, Node>();
  const changed = new Set<Node>();
  function create(tag: string, props: CardProps): Node {
    if (!cardTags.has(tag)) throw Error('Unsupported controller view element: ' + tag);
    return { id: sequence++, tag, props, children: [] };
  }
  const root = create('root', {});
  function remove(parent: Node, child: Node) {
    const index = parent.children.indexOf(child);
    if (index >= 0) parent.children.splice(index, 1);
    full = true;
  }
  function insert(parent: Node, child: Node, before?: Node) {
    remove(parent, child);
    parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, child);
  }
  function commit() {
    try {
      if (full) {
        nodes.clear();
        const visit = (item: Node) => { nodes.set(item.id, item); item.children.forEach(visit); };
        visit(root);
      }
      const rows: CardRow[] = [];
      for (const item of full ? nodes.values() : changed) {
        const attrs: CardProps = {};
        for (const [key, value] of Object.entries(item.props)) {
          if (key === 'ref' && value != null) throw Error('DOM refs are unavailable in controller views');
          if (cardEvents.has(key) && typeof value === 'function') attrs[key] = true;
          else if (cardAttribute.test(key) || key === 'style') attrs[key] = value;
          else if (key !== 'children' && value != null) throw Error('Unsupported controller view prop: ' + key);
        }
        if (item.hidden) attrs.hidden = true;
        const row: CardRow = [item.id, item.tag, attrs, item.children.map(n => n.id)];
        const json = JSON.stringify(row);
        if (full || json !== item.sent) rows.push(row);
        item.sent = json;
      }
      if (rows.length) {
        const card = JSON.stringify({ full, rows } satisfies CardUpdate);
        if (card.length > 65536) throw Error('Controller view exceeds 65536 JSON characters');
        port.postMessage({ card });
      }
      full = false;
    } catch (error) { report(error); }
    finally { changed.clear(); }
  }
  function hide(item: Node) { item.hidden = true; changed.add(item); }
  function show(item: Node) { item.hidden = false; changed.add(item); }
  // The installed DefinitelyTyped declarations still describe the React 18
  // host contract. Keep the React 19 reconciler boundary private.
  const renderer = Reconciler({
    supportsMutation: true, isPrimaryRenderer: false,
    getRootHostContext: () => ({}), getChildHostContext: (context: object) => context,
    getPublicInstance: nil, prepareForCommit: nil, resetAfterCommit: commit,
    createInstance: create, createTextInstance: (text: string) => create('#', { text }),
    appendInitialChild: insert, appendChild: insert, appendChildToContainer: insert,
    insertBefore: insert, insertInContainerBefore: insert, removeChild: remove, removeChildFromContainer: remove,
    finalizeInitialChildren: no, shouldSetTextContent: no,
    commitUpdate(node: Node, _tag: string, _prev: CardProps, next: CardProps) {
      node.props = next; changed.add(node);
    },
    commitTextUpdate(node: Node, _prev: string, text: string) { node.props = { text }; changed.add(node); },
    clearContainer() { root.children.length = 0; full = true; },
    hideInstance: hide, hideTextInstance: hide, unhideInstance: show, unhideTextInstance: show,
    scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, noTimeout: -1,
    resolveUpdatePriority: () => priority || 32, getCurrentUpdatePriority: () => priority,
    setCurrentUpdatePriority: (p: number) => { priority = p; },
    maySuspendCommit: no, maySuspendCommitOnUpdate: no, maySuspendCommitInSyncRender: no,
    preloadInstance: no, getInstanceFromNode: nil, preparePortalMount: noop, detachDeletedInstance: noop,
    trackSchedulerEvent: noop, resolveEventType: nil, resolveEventTimeStamp: () => -1,
    requestPostPaintCallback: noop, NotPendingTransition: null,
    HostTransitionContext: React.createContext(null), getSuspendedCommitReason: nil,
  } as any);
  const container = (renderer.createContainer as any)(root, 1, null, false, null, '', report, report, report, noop);
  return {
    useWidget() { return React.useSyncExternalStore(subscribe, snapshot); },
    render(element: React.ReactNode) { renderer.updateContainer(element, container, null, null); },
    input(payload: unknown) {
      if (!Array.isArray(payload)) return;
      const [id, name, data] = payload;
      if (id === 0 && name === 'layout') {
        widget = data;
        subscribers.forEach(fn => fn());
        return;
      }
      if (!cardEvents.has(name)) return;
      const handler = nodes.get(id)?.props[name];
      if (typeof handler === 'function') handler({ ...data, target: data, currentTarget: data });
    },
  };
}
