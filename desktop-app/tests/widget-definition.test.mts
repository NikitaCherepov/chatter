import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const React = require('react');
const { flushSync } = require('react-dom');
const { createRoot } = require('react-dom/client');
const { widgetController, widgetCard } = require('../src/interactive/widget-definition');
const { layerEvents } = require('../src/interactive/layer-events');

test('defineWidget exposes only own actions and dispatches stable callbacks to the latest controller', () => {
  // Both components render null. Only the React commit and subscription lifecycle are needed here.
  const ownerDocument = { nodeType: 9, addEventListener() {}, defaultView: { HTMLIFrameElement: class {} } };
  Object.assign(globalThis, { window: ownerDocument.defaultView });
  const host = () => createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  const control = host(), card = host();
  let snapshot: any, props: any, channel: string;
  const events = layerEvents({ postMessage: ({ listen }: any) => { channel = listen; } });
  const send = (name: string, payload: unknown, layer = 'Widget') =>
    events.receive({ layerEvent: { name, json: JSON.stringify(payload), source: { surface: 1, layer } } });
  const definition = {
    controller() {
      const [count, set] = React.useState(0);
      const [text, setText] = React.useState('');
      return Object.assign(Object.create({ inherited: () => assert.fail() }), {
        count, text, setText,
        increment(...args: unknown[]) { assert.deepEqual(args, []); set(count + 1); },
      });
    },
    view(model: object) { props = model; return null; },
  };
  const Controller = widgetController(events.useEvent, (state: object) => {
    snapshot = JSON.parse(JSON.stringify(state));
  })(definition);
  const Card = widgetCard(() => snapshot, send)(definition);
  try {
    flushSync(() => control.render(React.createElement(Controller)));
    flushSync(() => card.render(React.createElement(Card)));
    assert.deepEqual(snapshot.actions, ['setText', 'increment']);
    const { increment } = props;
    flushSync(() => {
      for (const key of ['__proto__', 'constructor', 'inherited', 'count']) send(channel, [key]);
      send(channel, ['increment'], 'WindowOverlay');
    });
    assert.equal(snapshot.state.count, 0);
    flushSync(() => increment({ preventDefault() {} }));
    flushSync(() => card.render(React.createElement(Card)));
    assert.equal(props.increment, increment);
    flushSync(() => { increment(); props.setText('updated'); });
    assert.deepEqual(snapshot.state, { count: 2, text: 'updated' });
  } finally { control.unmount(); card.unmount(); }
});
