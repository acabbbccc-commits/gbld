import { spawn } from 'node:child_process';
import { access, cp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
if (!['win', 'apk', 'all', 'android-sync'].includes(target)) {
  console.error('Usage: node scripts/dist.mjs win|apk|all|android-sync');
  process.exit(1);
}
const windows = process.platform === 'win32';
const winOutput = path.join(root, 'release-exe');
const capCli = path.join(root, 'node_modules/@capacitor/cli/bin/capacitor');
const electronCli = path.join(root, 'node_modules/electron-builder/cli.js');
const wantsWindows = target === 'win' || target === 'all';
const wantsApk = target === 'apk' || target === 'all';
const wantsAndroid = target !== 'win';

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`)));
  });
}
async function exists(filename) {
  try { await access(filename); return true; } catch { return false; }
}
async function androidEnvironment() {
  const env = { ...process.env };
  // Prefer an explicitly configured JDK. Otherwise use Android Studio's runtime.
  if (!env.JAVA_HOME && windows) {
    const bundled = path.join(env.ProgramFiles || 'C:\\Program Files', 'Android/Android Studio/jbr');
    if (await exists(path.join(bundled, 'bin/java.exe'))) env.JAVA_HOME = bundled;
  }
  if (!env.JAVA_HOME) throw new Error('Set JAVA_HOME to JDK 21 or newer (Android Studio jbr).');
  const release = await readFile(path.join(env.JAVA_HOME, 'release'), 'utf8');
  const major = Number(release.match(/JAVA_VERSION="(\d+)/)?.[1]);
  if (!(major >= 21 && major <= 24)) throw new Error(`JAVA_HOME uses Java ${major}; set it to JDK 21 (Gradle 8.14.3 supports Java 21–24).`);
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT
    || (windows && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android/Sdk') : undefined);
  if (!sdk || !await exists(sdk)) throw new Error('Set ANDROID_HOME to the installed Android SDK.');
  env.ANDROID_HOME = sdk;
  if (windows) {
    // Windows Unix-domain sockets have a short path limit. The sandbox TEMP
    // path can exceed it and prevent Gradle's daemon connection from opening.
    const socketTemp = path.join(root, '.tmp-java');
    await mkdir(socketTemp, { recursive: true });
    env.JAVA_TOOL_OPTIONS = `${env.JAVA_TOOL_OPTIONS || ''} -Djdk.net.unixdomain.tmpdir="${socketTemp}"`.trim();
  }
  return env;
}
async function compileLauncher() {
  const source = path.join(root, 'tools/portable/PortableAclLauncher.cs');
  const output = path.join(root, 'tools/portable/PortableAclLauncher.exe');
  for (const framework of ['Framework64', 'Framework']) {
    const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', framework, 'v4.0.30319/csc.exe');
    if (await exists(compiler)) {
      await run(compiler, ['/nologo', '/target:winexe', `/out:${output}`, source]);
      return;
    }
  }
  throw new Error('.NET Framework csc.exe was not found. See HOW_TO_BUILD_EXE.md.');
}
async function syncAndroid() {
  // Capacitor serves assets over https://localhost; the file:// fallback would
  // duplicate all models as base64 and needlessly inflate the APK.
  const staging = path.join(root, 'build-capacitor');
  await rm(staging, { recursive: true, force: true });
  await cp(path.join(root, 'dist'), staging, {
    recursive: true,
    filter: filename => filename !== path.join(root, 'dist/assets/offline-assets.js'),
  });
  if (!await exists(path.join(root, 'android/gradlew'))) {
    await run(process.execPath, [capCli, 'add', 'android']);
  }
  await run(process.execPath, [capCli, 'sync', 'android']);
}
async function buildApk(env) {
  const android = path.join(root, 'android');
  if (windows) {
    await run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'gradlew.bat --no-daemon assembleDebug'], { cwd: android, env });
  } else {
    await run('sh', ['./gradlew', '--no-daemon', 'assembleDebug'], { cwd: android, env });
  }
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const destination = path.join(root, 'release-apk', `Aerial-Assault-${version}-debug.apk`);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(path.join(android, 'app/build/outputs/apk/debug/app-debug.apk'), destination);
  console.log(`APK: ${destination}`);
}

try {
  if (wantsWindows && !windows) throw new Error('EXE builds require Windows and .NET Framework.');
  const androidEnv = wantsApk ? await androidEnvironment() : undefined;
  if (wantsWindows) await compileLauncher();
  await run(process.execPath, [path.join(root, 'scripts/build.mjs')]);
  if (wantsAndroid) await syncAndroid();
  // Both packagers read the same completed Web build. Wait for both even if one
  // fails so the command never exits while the other is still writing files.
  const jobs = [];
  if (wantsWindows) jobs.push(run(process.execPath, [electronCli, '--win', 'portable', `--config.directories.output=${winOutput}`])
    .then(() => console.log(`EXE: ${winOutput}`)));
  if (wantsApk) jobs.push(buildApk(androidEnv));
  const results = await Promise.allSettled(jobs);
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map(result => result.reason), 'Packaging failed');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
