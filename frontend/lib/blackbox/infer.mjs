import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

export function infer(frame) {
  return new Promise((accept, reject) => {
    const worker = spawn(process.env.AEGIS_PYTHON || 'python', [resolve('scripts/infer.py')], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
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
