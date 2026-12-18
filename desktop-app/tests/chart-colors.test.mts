import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseMessageChart } = require('../src/renderer/lib/message-accents.ts');
const {
  parseMessageChart: serverParse,
} = require('../../backend-api/src/services/message-accents.ts');
const data = {
  type: 'bar',
  labels: ['Nvidia', 'AMD'],
  series: [{ name: 'Price', color: 'blue', colors: ['green', 'red'], values: [100, 80] }],
};
for (const parse of [parseMessageChart, serverParse]) {
  const themed = parse(JSON.stringify({...data, series:[{...data.series[0],color:'accent',colors:['accent','red']}]}));
  assert.equal(themed.series[0].color, 'accent');
  assert.deepEqual(themed.series[0].colors, ['accent', 'red']);
  for (const type of ['bar', 'pie', 'donut'])
    assert.deepEqual(parse(JSON.stringify({ ...data, type })).series[0].colors, ['green', 'red']);
  for (const colors of [['blue'], ['blue', 'red', 'green'], ['#fff', 'red'], [], null, 'red'])
    assert.throws(() =>
      parse(JSON.stringify({ ...data, series: [{ ...data.series[0], colors }] })),
    );
  for (const type of ['line', 'area'])
    assert.throws(() => parse(JSON.stringify({ ...data, type })));
  const { colors, ...plain } = data.series[0];
  assert.equal(
    parse(JSON.stringify({ ...data, series: [plain] })).series[0].colors,
    undefined,
    'existing single-series colors remain valid',
  );
}
console.log(
  'PASS per-point chart colors: bars and slices, strict palette/length, mirrored schema, backward compatibility',
);
