const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../admin-panel/node_modules/typescript');
const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const ast = ts.createSourceFile('server.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const code = ['listOpenRouterDecisionModels', 'handleRequest'].map(name =>
  ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name).getText(ast)).join('\n');

test('Decision catalog reuses authenticated proxy, filters modality and retains pricing', async () => {
  const calls = [];
  const context = vm.createContext({ URL, console, requireSession: () => true, sameOrigin: () => true,
    secretRotation: { blocked: () => false },
    sendJson: (res, status, body) => Object.assign(res, { status, body }),
    openRouterAuthenticatedFetch: async (url, key) => {
      calls.push({ url, key });
      return { data: [
        { id: 'google/gemini-decision-1', architecture: { output_modalities: ['decisions'] }, pricing: { prompt: '0.0000001' } },
        { id: 'google/chat', architecture: { output_modalities: ['text'] } },
        { id: 'other/decision', architecture: { output_modalities: ['decisions'] } },
      ] };
    },
  });
  vm.runInContext(code, context);
  const res = {};
  await context.handleRequest({ method: 'GET', url: '/api/openrouter/decision-models?q=google&apiKeyId=7' }, res);
  assert.equal(res.status, 200);
  assert.deepEqual(calls, [{ url: '/models?output_modalities=decisions', key: '7' }]);
  assert.equal(res.body.data.length, 1);
  assert.equal(res.body.data[0].pricing.prompt, '0.0000001');
  context.requireSession = () => false;
  await context.handleRequest({ method: 'GET', url: '/api/openrouter/decision-models?q=google&apiKeyId=7' }, {});
  assert.equal(calls.length, 1, 'unauthenticated requests cannot read model keys or catalog');
});
