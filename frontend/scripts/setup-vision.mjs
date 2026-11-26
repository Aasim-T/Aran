import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { localPython, modelPath } from '../lib/blackbox/infer.mjs';

const modelUrl = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';
const expectedDigest = '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb';

function run(program, args) {
  const result = spawnSync(program, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(program + ' exited with status ' + result.status);
}

try {
  if (!existsSync(localPython())) {
    run(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'venv', '.venv']);
  }
  run(localPython(), ['-m', 'pip', 'install', '-r', 'scripts/requirements-blackbox.txt']);

  const file = modelPath();
  if (!existsSync(file) || createHash('sha256').update(readFileSync(file)).digest('hex') !== expectedDigest) {
    const response = await fetch(modelUrl, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error('Model download returned HTTP ' + response.status);
    const weights = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(weights).digest('hex') !== expectedDigest) {
      throw new Error('Downloaded model failed its checksum');
    }
    writeFileSync(file, weights);
  }
  console.log('Vision ready. Start AEGIS with npm run dev.');
} catch (error) {
  console.error('Vision setup failed. Check that Python 3.11 or 3.12 is installed. ' + error.message);
  process.exitCode = 1;
}
