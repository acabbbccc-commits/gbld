import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check_english_sources.py', import.meta.url));

// Keep one implementation in Python. All build entry points use this adapter.
export function checkEnglishSources(args = []) {
  const candidates = process.env.PYTHON
    ? [[process.env.PYTHON, []]]
    : [['python', []], ['python3', []], ...(process.platform === 'win32' ? [['py', ['-3']]] : [])];
  for (const [command, prefix] of candidates) {
    const result = spawnSync(command, [...prefix, script, ...args], { stdio: 'inherit' });
    if (result.error?.code === 'ENOENT') continue;
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`English source audit failed (${result.signal || result.status}). Build stopped.`);
    return;
  }
  throw new Error('Python 3 is required for the English source audit. Install Python 3 or set PYTHON to its executable path.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { checkEnglishSources(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
