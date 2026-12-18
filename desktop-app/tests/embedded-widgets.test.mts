import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url),
  { EmbeddedWidgets } = require("../src/main/embedded-widgets.ts"),
  { ThemeStorage } = require("../src/main/theme-storage.ts");
class Owner extends EventEmitter {
  isDestroyed = () => false;
  messages: any[] = [];
  send = (...args: any[]) => this.messages.push(args);
}
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "chatter-embedded-unit-"),
);
const manager = new EmbeddedWidgets(new ThemeStorage(directory), () => ({
  data: new Uint8Array([1, 2]),
  mimeType: "image/png",
}));
const a = new Owner(),
  b = new Owner();
const project = {
  entry: "App.tsx",
  files: {
    "App.tsx":
      "import React from 'react';import './styles.css';export default function App(){return <b>Widget</b>}",
    "styles.css": "body{color:red}",
  },
};
const first = manager.prepare(a, project, "test-a"),
  second = manager.prepare(a, project, "test-b");
assert.notEqual(first.token, second.token);
assert.equal(
  first.url,
  second.url,
  "same code reuses one compiled ES module, state stays per factory call",
);
assert.equal(manager.response(first.url).status, 200);
const source = await manager.response(first.url).text();
assert(!source.includes("new Function("));
assert(!source.includes("eval("));
const mount = (
  await import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  )
).default;
const styles: string[] = [];
const rendered = mount(
  {},
  {},
  {
    module: () => ({
      __esModule: true,
      default: { createElement: () => null },
    }),
    style: (s: string) => styles.push(s),
  },
);
assert.equal(typeof rendered.Component, "function");
assert.equal(styles[0], "body{color:red}");
manager.storageRequest(a, first.token, {
  operation: "set",
  key: "count",
  value: 3,
});
assert.equal(
  manager.storageRequest(a, second.token, { operation: "read" }).values.count,
  undefined,
);
assert.throws(() =>
  manager.storageRequest(b, first.token, { operation: "read" }),
);
assert.equal(a.messages.at(-1)[1].token, first.token);
manager.setVisibility(a, false);
assert.equal(a.messages.at(-1)[1].visible, false);
manager.release(b, first.token);
assert.equal(manager.response(first.url).status, 200);
a.emit("did-start-navigation", {}, "file:///app", true, true);
assert.equal(
  manager.response(first.url).status,
  200,
  "hash navigation retains the instance",
);
a.emit("did-start-navigation", {}, "file:///app", false, true);
assert.equal(
  manager.response(first.url).status,
  404,
  "reload releases old instances",
);
assert.throws(() =>
  manager.prepare(a, {
    entry: "App.tsx",
    files: { "App.tsx": "import fs from 'node:fs';export default ()=>null" },
  }),
);
for (const source of [
  '<p onclick="let broken =">bad handler</p>',
  "<script>let broken =</script>",
  '<script src="https://invalid.example/module.js"></script>',
]) {
  assert.throws(() =>
    manager.prepare(a, { entry: "index.html", files: { "index.html": source } }),
  );
}
const html = manager.prepare(a, {
  entry: "index.html",
  files: {
    "index.html":
      '<p id="x" onclick="window.clicked=++count">Hello</p><script>var count=2;window.ready=true</script>',
  },
});
const htmlMount = (
  await import(
    "data:text/javascript;base64," +
      Buffer.from(await manager.response(html.url).text()).toString("base64")
  )
).default;
const scoped: any = {};
const value = htmlMount(scoped, {}, {});
let handler: Function | undefined;
value.run.call(scoped, {
  hasAttribute: () => false,
  querySelectorAll: () => [
    {
      addEventListener: (_event: string, callback: Function) => {
        handler = callback;
      },
    },
  ],
});
assert.equal(scoped.ready, true);
assert.match(value.html, /Hello/);
handler?.call({}, {});
assert.equal(scoped.clicked, 3);

// Previews use the same storage engine, with a separate backing namespace.
const previewStorage = new ThemeStorage(path.join(directory, 'preview'));
const isolated = manager.prepare(a, project, 'test-a', undefined, previewStorage);
manager.storageRequest(a, isolated.token, { operation: 'set', key: 'previewOnly', value: true });
assert.equal(manager.storageRequest(a, isolated.token, { operation: 'read' }).values.previewOnly, true);
assert.equal(new ThemeStorage(directory).read('test-a').values.previewOnly, undefined);
manager.release(a, isolated.token);
manager.releaseOwner(a);
console.log(
  "PASS embedded modules: executable without eval, CSS imports, HTML, owner/instance storage isolation, notifications and navigation cleanup",
);
