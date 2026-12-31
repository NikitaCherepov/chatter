'use strict';
const fs = require('node:fs');
const path = require('node:path');
const panel = path.resolve(__dirname, '../../admin-panel');
const out = path.resolve(__dirname, '../dist/admin');
// The home route is pre-rendered. Never ship .next/server or the Node runtime for Next.
const entry = path.join(panel, '.next/server/app/index.html');
fs.accessSync(entry);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(entry, path.join(out, 'index.html'));
fs.cpSync(path.join(panel, '.next/static'), path.join(out, '_next/static'), { recursive: true });
for (const name of ['favicon.ico', 'boosty.svg']) fs.copyFileSync(path.join(panel, 'public', name), path.join(out, name));
