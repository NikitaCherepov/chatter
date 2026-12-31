'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

// Keep the regular server client usable on platforms without the Windows runtime.
if (process.platform === 'win32' && process.arch === 'x64') {
  const run = script => execFileSync(process.execPath, [process.env.npm_execpath, 'run', script], { stdio: 'inherit' });
  try {
    run('prepare:local');
    if (!fs.existsSync('dist/admin/index.html')) run('build:admin');
  } catch {
    console.warn('Local preparation failed. Continuing with the available desktop components.');
  }
}
