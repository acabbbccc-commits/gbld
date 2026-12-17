const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const productFilename = context.packager.appInfo.productFilename;
  const appOutDir = context.appOutDir;
  const electronPath = path.join(appOutDir, `${productFilename}.exe`);
  const corePath = path.join(appOutDir, `${productFilename}-core.exe`);
  const launcherPath = path.resolve(
    context.packager.projectDir,
    'tools',
    'portable',
    'PortableAclLauncher.exe',
  );

  await fs.access(electronPath);
  await fs.access(launcherPath);
  await fs.rename(electronPath, corePath);
  await fs.copyFile(launcherPath, electronPath);
};
