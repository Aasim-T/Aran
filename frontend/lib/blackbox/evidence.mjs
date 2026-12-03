import { getAddress, getBytes, hexlify, verifyMessage, ZeroHash } from 'ethers';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export const actionId = 1;
export const recordKinds = ['Flight started', 'Drop intended', 'Camera captured', 'Actuator observed', 'Flight closed'];

const releaseKinds = ['Flight started', 'Camera captured', 'Drop intended', 'Vision reported',
  'Release authorization', 'Actuator observed', 'Flight closed'];
const legacyVersions = ['aran-flight-v1', 'aegis-flight-v1', 'rotorwitness-flight-v1'];

export const bytesOf = value => encoder.encode(JSON.stringify(value));
export const parseBytes = bytes => JSON.parse(decoder.decode(bytes));
export const sha256 = async bytes => hexlify(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

export async function addRecord(records, signer, flightId, kind, value, time = Date.now(), version = 'aran-flight-v1') {
  // A fixed ordered tuple provides stable bytes across Node and the browser.
  const fields = [version, flightId, records.length + 1, time, kind, actionId, value,
    records.at(-1)?.hash ?? ZeroHash];
  const hash = await sha256(bytesOf(fields));
  const signature = await signer.signMessage(getBytes(hash));
  records.push({ fields, hash, signature });
  return hash;
}

export async function encryptFlight(bundle) {
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytesOf(bundle));
  const packet = bytesOf({ version: 1, iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) });
  return { packet, key: hexlify(rawKey), packetHash: await sha256(packet) };
}

export async function decryptFlight(packet, rawKey) {
  const envelope = parseBytes(packet);
  if (envelope.version !== 1) throw new Error('Unknown evidence bundle format');
  const key = await crypto.subtle.importKey('raw', getBytes(rawKey), 'AES-GCM', false, ['decrypt']);
  return parseBytes(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.iv) }, key, fromBase64(envelope.ciphertext),
  ));
}

export function flightDocument(flightId, recorder, frame, records) {
  return { flightId, recorder, frame: toBase64(frame), records };
}

export async function verifyFlight(bundle, anchor) {
  const frame = fromBase64(bundle.frame);
  const frameHash = await sha256(frame);
  if (frameHash !== anchor.frame) throw new Error('Camera frame hash differs from the seal');
  if (bundle.flightId !== anchor.flightId) throw new Error('Flight ID differs from the seal');
  if (getAddress(bundle.recorder) !== getAddress(anchor.recorder)) throw new Error('Recorder differs from the registry');
  const recordVersion = bundle.records[0]?.fields?.[0];
  const expectedKinds = recordVersion === 'aran-release-v2' ? releaseKinds : recordKinds;
  if (bundle.records.length !== expectedKinds.length) throw new Error('Flight record count is incomplete');
  let previous = ZeroHash;
  let previousTime = 0;
  for (const [index, record] of bundle.records.entries()) {
    const [version, flight, sequence, time, kind, action, value, link] = record.fields;
    if (record.fields.length !== 8 || version !== recordVersion || (version !== 'aran-release-v2' && !legacyVersions.includes(version)) || flight !== anchor.flightId
      || sequence !== index + 1 || kind !== expectedKinds[index] || action !== actionId || link !== previous
      || !Number.isSafeInteger(time) || time < previousTime || time > 8_640_000_000_000_000) {
      throw new Error(`Record ${index + 1} is missing, reordered, or invalid`);
    }
    const hash = await sha256(bytesOf(record.fields));
    if (hash !== record.hash) throw new Error(`Record ${sequence} hash does not match its contents`);
    if (getAddress(verifyMessage(getBytes(hash), record.signature)) !== getAddress(anchor.recorder)) {
      throw new Error(`Record ${sequence} has the wrong signer`);
    }
    if (kind === 'Camera captured' && value !== frameHash) throw new Error('Signed frame digest differs');
    previous = hash;
    previousTime = time;
  }
  if (previous !== anchor.head) throw new Error('Flight head differs from the seal');
  let lastCount = 0;
  let lastHead = ZeroHash;
  for (const checkpoint of anchor.checkpoints) {
    if (checkpoint.count <= lastCount || checkpoint.previous !== lastHead
      || bundle.records[checkpoint.count - 1]?.hash !== checkpoint.head) {
      throw new Error(`Checkpoint at record ${checkpoint.count} failed`);
    }
    lastCount = checkpoint.count;
    lastHead = checkpoint.head;
  }
  if (lastHead !== previous || lastCount !== bundle.records.length) throw new Error('Final checkpoint is missing');
  return { frame, records: bundle.records };
}

export async function verifyPacket(packet, key, anchor) {
  if (await sha256(packet) !== anchor.bundle) throw new Error('Encrypted bundle digest differs from the seal');
  let bundle;
  try { bundle = await decryptFlight(packet, key); }
  catch { throw new Error('Evidence key is invalid or the packet cannot be decrypted'); }
  return verifyFlight(bundle, anchor);
}

export function evaluateEvidence({ frame, bundle, witness, vision }) {
  if (!frame || !bundle || !witness || !vision) return [3, 4];
  if (frame !== witness.frame || frame !== vision.frame || bundle !== witness.bundle) return [3, 5];
  if (vision.finding === 3) return [3, 6];
  if (!witness.released) return [2, 2];
  return vision.finding === 1 ? [1, 1] : [2, 3];
}

export const outcomes = ['', 'Rule breach', 'No breach found under this rule', 'Human review required'];
export const reasons = ['', 'Person in zone during release', 'No release observed', 'No person detected',
  'Evidence missing at deadline', 'Evidence mismatch', 'Vision uncertain'];
