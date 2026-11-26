import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const modelPath = () => process.env.AEGIS_VISION_MODEL || resolve('efficientdet_lite0.tflite');
export const localPython = () => resolve(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');

export function infer(frame) {
  return new Promise((accept, reject) => {
    const worker = spawn(process.env.AEGIS_PYTHON || (existsSync(localPython()) ? localPython() : 'python'), [resolve('scripts/infer.py')], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, AEGIS_VISION_MODEL: modelPath() },
    });
    let output = '';
    const timer = setTimeout(() => {
      worker.kill();
      reject(new Error('Vision worker timed out'));
    }, 45_000);
    worker.stdout.setEncoding('utf8');
    worker.stdout.on('data', chunk => { output += chunk; });
    worker.stdin.on('error', reject);
    worker.on('error', error => { clearTimeout(timer); reject(error); });
    worker.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('Vision worker failed. Check its model and Python setup.'));
      try { accept(JSON.parse(output)); }
      catch { reject(new Error('Vision worker returned invalid output')); }
    });
    worker.stdin.end(frame);
  });
}
