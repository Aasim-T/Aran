import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const scriptPath = fileURLToPath(import.meta.url);
const frontend = resolve(dirname(scriptPath), '..');
const repository = resolve(frontend, '..');
const ignored = new Set([
  'node_modules', '.next', '.git', '.venv', '__pycache__', 'out', 'cache', 'dist', 'coverage',
]);
const jsTestRoots = ['app', 'lib', 'scripts'];
const inputs = [
  'src', 'lib/reactive-lib-omni/src', 'foundry.toml',
  'frontend/app', 'frontend/lib', 'frontend/scripts', 'frontend/public',
  'frontend/package.json', 'frontend/package-lock.json',
];

// Hash content, not modification times, so an edit during a test run cannot be missed.
export async function sourceFingerprint(root = repository) {
  const hash = createHash('sha256');
  async function visit(relative) {
    const path = join(root, relative);
    let entry;
    try { entry = await lstat(path); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      hash.update(`missing:${relative}\0`);
      return;
    }
    if (entry.isSymbolicLink()) return;
    if (entry.isDirectory()) {
      const children = await readdir(path);
      for (const name of children.sort()) {
        if (!ignored.has(name)) await visit(join(relative, name));
      }
    } else if (entry.isFile()) {
      hash.update(relative + '\0');
      hash.update(await readFile(path));
      hash.update('\0');
    }
  }
  for (const input of inputs) await visit(input);
  return hash.digest('hex');
}

export async function discoverJsTests(root = frontend) {
  const tests = [];
  async function visit(relative) {
    const entries = await readdir(join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const path = join(relative, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && entry.name.endsWith('.test.mjs')) tests.push(path);
    }
  }
  for (const directory of jsTestRoots) await visit(directory);
  return tests.sort();
}

function run(command, args, cwd) {
  return new Promise(resolveResult => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', windowsHide: true });
    child.once('error', error => {
      console.error(`Could not start ${command}: ${error.message}`);
      resolveResult(false);
    });
    child.once('close', code => resolveResult(code === 0));
  });
}

export async function runTests({ build = false } = {}) {
  const before = await sourceFingerprint();
  console.log(`[${new Date().toISOString()}] Testing Aran`);
  const forge = process.env.ARAN_FORGE || 'forge';
  if (!await run(forge, ['test', '-vv'], repository)) {
    console.error('Contract checks failed. Set ARAN_FORGE to the Forge executable if it is not on PATH.');
    return false;
  }
  const jsTests = await discoverJsTests();
  if (jsTests.length === 0) {
    console.error('No JavaScript tests found.');
    return false;
  }
  if (!await run(process.execPath, ['--test', ...jsTests], frontend)) {
    console.error('Frontend, evidence, or worker checks failed.');
    return false;
  }
  if (build && !await run(process.execPath, ['node_modules/next/dist/bin/next', 'build'], frontend)) {
    console.error('Production build failed.');
    return false;
  }
  if (await sourceFingerprint() !== before) {
    console.error('Source changed during the checks. Run again before deploying.');
    return false;
  }
  console.log('PASS: all requested checks passed on unchanged source.');
  return true;
}

async function watchTests(options) {
  console.log('Watching contract, evidence, worker, frontend, and dependency inputs. Press Ctrl+C to stop.');
  let checked;
  while (true) {
    try {
      const current = await sourceFingerprint();
      if (current !== checked) {
        checked = current;
        await runTests(options);
        // If files changed while tests ran, the next iteration starts another complete cycle.
      }
    } catch (error) {
      console.error(`Test watcher error: ${error.message}`);
      checked = undefined;
    }
    await delay(1000);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--watch', '--build'].includes(arg))) {
    throw new Error('Usage: node scripts/test-bot.mjs [--watch] [--build]');
  }
  const options = { build: args.includes('--build') };
  if (args.includes('--watch')) await watchTests(options);
  else process.exitCode = await runTests(options) ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
