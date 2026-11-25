export function renderFrame(canvas, scene) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;

  ctx.fillStyle = '#273630';
  ctx.fillRect(0, 0, width, height);
  const gravel = ['#313f36', '#2e3b31', '#3b483b', '#46503f', '#44493c'];
  for (let index = 0; index < 14500; index++) {
    ctx.fillStyle = gravel[index % gravel.length];
    ctx.fillRect((index * 53793) % width, (index * 3660131 + (index >> 4) * 71) % height, 3, 2);
  }

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-0.13);
  ctx.fillStyle = '#61655b';
  ctx.fillRect(-186, -186, 372, 372);
  ctx.fillStyle = '#474f49';
  ctx.fillRect(-174, -174, 348, 348);
  ctx.strokeStyle = '#c0c7a8';
  ctx.lineWidth = 2;
  ctx.setLineDash([11, 9]);
  ctx.strokeRect(-145, -145, 290, 290);
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(0, 0, 83, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(-27, -37);
  ctx.lineTo(-27, 37);
  ctx.moveTo(27, -37);
  ctx.lineTo(27, 37);
  ctx.moveTo(-27, 0);
  ctx.lineTo(27, 0);
  ctx.stroke();
  ctx.restore();

  if (scene === 'occupied') {
    ctx.fillStyle = '#262720';
    ctx.fillRect(width / 2 + 81, height / 2 - 22, 17, 39);
    ctx.fillStyle = '#df8a53';
    ctx.fillRect(width / 2 + 84, height / 2 - 17, 12, 18);
    ctx.strokeStyle = '#ff9b5a';
    ctx.lineWidth = 2;
    ctx.strokeRect(width / 2 + 69, height / 2 - 34, 41, 63);
  }

  if (scene === 'fog') {
    const fog = ctx.createLinearGradient(0, 0, width, height);
    fog.addColorStop(0, '#cad0cdda');
    fog.addColorStop(0.6, '#c2caccad');
    fog.addColorStop(1, '#a2abaeb5');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, width, height);
  }
}

export async function hashFrame(canvas) {
  const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!image) throw new Error('Frame encoding failed');
  const bytes = await image.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
