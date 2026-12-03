import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceFingerprint } from './test-bot.mjs';

test('watch fingerprints detect same-size edits and deleted source', async t => {
  const root = await mkdtemp(join(tmpdir(), 'aran-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  const file = join(root, 'src', 'Contract.sol');
  await writeFile(file, 'first');
  const before = await sourceFingerprint(root);
  await writeFile(file, 'other');
  assert.notEqual(await sourceFingerprint(root), before);
  await rm(file);
  assert.notEqual(await sourceFingerprint(root), before);
});

test('watch fingerprints ignore generated outputs and catch new source', async t => {
  const root = await mkdtemp(join(tmpdir(), 'aran-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const before = await sourceFingerprint(root);
  await mkdir(join(root, 'frontend', '.next'), { recursive: true });
  await writeFile(join(root, 'frontend', '.next', 'output'), 'generated');
  assert.equal(await sourceFingerprint(root), before);
  await mkdir(join(root, 'frontend', 'scripts'), { recursive: true });
  await writeFile(join(root, 'frontend', 'scripts', 'new.mjs'), 'export {};');
  assert.notEqual(await sourceFingerprint(root), before);
});

test('a missing Forge executable fails closed before any evidence tests run', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./test-bot.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 10000,
    env: { ...process.env, ARAN_FORGE: join(tmpdir(), 'aran-nonexistent-forge', 'forge') },
    windowsHide: true,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Contract checks failed/);
  assert.doesNotMatch(result.stdout, /PASS: all requested checks passed/);
});

test('discovers app, library, and worker tests without including generated copies', async t => {
  const { discoverJsTests } = await import('./test-bot.mjs');
  const root = await mkdtemp(join(tmpdir(), 'aran-discover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const expected = [
    ['app', 'drone', 'cockpit.test.mjs'],
    ['lib', 'blackbox', 'takeoff.test.mjs'],
    ['scripts', 'workers', 'worker.test.mjs'],
  ];
  for (const file of [
    ...expected,
    ['app', '.next', 'duplicate.test.mjs'],
    ['lib', 'node_modules', 'vendor.test.mjs'],
    ['scripts', 'build.mjs'],
  ]) {
    await mkdir(join(root, ...file.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...file), '');
  }

  assert.deepEqual(await discoverJsTests(root), expected.map(file => join(...file)));
});
