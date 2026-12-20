'use strict';
// A fresh QuickJS runtime per turn. Only JSON and entropy enter the guest.
// No module loader, host handles, Node bindings or pending promise jobs.
const { parentPort } = require('node:worker_threads');
const { randomFillSync } = require('node:crypto');
const { newQuickJSWASMModuleFromVariant } = require('quickjs-emscripten-core');
const variant = require('@jitl/quickjs-wasmfile-release-sync').default;
// Warm up the WASM execution path once, outside the first room's turn.
// run() creates and disposes a separate context, with the same limits as any turn.
const ready = newQuickJSWASMModuleFromVariant(variant).then(engine => {
  run(engine, 'exports.default = () => ({})', '{}');
  return engine;
});

function run(engine, code, input) {
  const context = engine.newContext();
  const runtime = context.runtime;
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const end = performance.now() + 40;
  runtime.setInterruptHandler(() => performance.now() >= end);
  try {
    const entropy = Array.from(randomFillSync(new Uint32Array(512)));
    const source = `(() => {
      'use strict';
      const exports = {};
      (function(exports) {\n${code}\n})(exports);
      const data = JSON.parse(${JSON.stringify(input)});
      const words = [${entropy}];
      data.randomInt = max => {
        if (!Number.isSafeInteger(max) || max < 1 || max > 0x100000000) throw Error();
        const cutoff = 0x100000000 - 0x100000000 % max;
        while (words.length) {
          const n = words.pop();
          if (n < cutoff) return n % max;
        }
        throw Error();
      };
      const result = exports.default(data);
      if (!result || typeof result !== "object" || typeof result.then === "function") throw Error();
      return JSON.stringify(result);
    })()`;
    const result = context.evalCode(source, 'server.js', { type: 'global' });
    // Do not dump guest objects/errors into Node or invoke guest conversions here.
    if (result.error) { result.error.dispose(); return null; }
    try {
      if (context.typeof(result.value) !== 'string') return null;
      const json = context.getString(result.value);
      return Buffer.byteLength(json) <= 65536 ? json : null;
    } finally { result.value.dispose(); }
  } finally { context.dispose(); }
}

parentPort.on('message', async ({ code, input }) => {
  const engine = await ready;
  parentPort.postMessage(run(engine, code, input));
});
