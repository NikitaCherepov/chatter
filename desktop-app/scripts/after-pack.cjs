const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Arch } = require('builder-util');
const { preparePython } = require('./prepare-python.cjs');
const { enableCookieEncryption } = require('./electron-cookie-encryption.cjs');

function getExecutablePath(context) {
  const productFilename = context.packager.appInfo.productFilename;

  if (context.electronPlatformName === 'win32') {
    return path.join(context.appOutDir, `${productFilename}.exe`);
  }
  if (context.electronPlatformName === 'darwin') {
    return path.join(context.appOutDir, `${productFilename}.app`, 'Contents', 'MacOS', productFilename);
  }

  const linuxExecutable = context.packager.executableName || productFilename;
  return path.join(context.appOutDir, linuxExecutable);
}

module.exports = async function afterPack(context) {
  const executablePath = getExecutablePath(context);
  if (context.electronPlatformName === 'win32') {
    await preparePython(context);
    // Both NSIS and ZIP consume this directory. Qdrant is pinned to Windows x64.
    if (context.arch === Arch.x64) {
      const asar = require('@electron/asar');
      const archive = path.join(context.appOutDir, 'resources', 'app.asar');
      // Keep package.json in win.files. Exclusions alone make builder include the whole project.
      const { files } = asar.getRawHeader(archive).header;
      if (files.release || files['.env'] || files.src) throw Error('Unexpected project files in app.asar');
      if (!files.dist?.files?.admin?.files?.['index.html']?.size) throw Error('Missing admin panel in app.asar');
      execFileSync(process.execPath, [path.join(__dirname, 'prepare-local.cjs'), context.appOutDir],
        { stdio: 'inherit', windowsHide: true });
    }
  }
  await enableCookieEncryption(executablePath);

  console.log(`[security] Electron cookieEncryption fuse enabled: ${executablePath}`);
};
