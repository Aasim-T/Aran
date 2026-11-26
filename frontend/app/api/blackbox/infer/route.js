import { existsSync } from 'node:fs';
import { infer, localPython, modelPath } from '../../../../lib/blackbox/infer.mjs';

export const runtime = 'nodejs';
const maxBytes = 1_048_576;
let running = false;

export async function POST(request) {
  if (!existsSync(modelPath()) || (!process.env.AEGIS_PYTHON && !existsSync(localPython()))) {
    return Response.json({ error: 'Vision setup is missing. Run npm run setup:vision from the frontend folder.' }, { status: 503 });
  }
  if (request.headers.get('content-type') !== 'image/png') {
    return Response.json({ error: 'Send a PNG frame.' }, { status: 415 });
  }
  if (running) return Response.json({ error: 'Vision worker is busy.' }, { status: 429 });
  running = true;
  const reader = request.body?.getReader();
  try {
    let size = 0;
    const chunks = [];
    if (!reader) return Response.json({ error: 'Send a PNG frame.' }, { status: 400 });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return Response.json({ error: 'PNG exceeds 1 MB.' }, { status: 413 });
      }
      chunks.push(value);
    }
    return Response.json(await infer(Buffer.concat(chunks, size)));
  } catch {
    return Response.json({ error: 'Vision inference failed.' }, { status: 503 });
  } finally {
    running = false;
    reader?.releaseLock();
  }
}
