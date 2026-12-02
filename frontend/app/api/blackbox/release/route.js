import { runRelease } from '../../../../lib/blackbox/release-server.mjs';

export const runtime = 'nodejs';
let running = false;

export async function POST(request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (process.env.ARAN_ENABLE_RELEASE !== '1' || !/^(127\.0\.0\.1|localhost)(:[0-9]+)?$/.test(host || '')
    || origin !== 'http://' + host || request.headers.get('sec-fetch-site') !== 'same-origin') {
    return Response.json({error: 'Live release authorization is disabled here.'}, {status: 403});
  }
  if (running) return Response.json({error: 'Another release request is running.'}, {status: 409});
  running = true;
  try {
    const {requestId, scene, frame} = await request.json();
    return Response.json(await runRelease(requestId, scene, frame));
  } catch (error) {
    console.error('Release workflow:', error.shortMessage || error.code || error.name);
    return Response.json({error: 'Live release authorization is unavailable.'}, {status: 503});
  } finally {
    running = false;
  }
}
