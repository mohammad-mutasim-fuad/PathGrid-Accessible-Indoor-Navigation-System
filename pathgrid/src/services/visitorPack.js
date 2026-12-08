/**
 * Visitor packs: one compressed document holding everything visitors need
 * from a published version, so the map loads with a single read per
 * building instead of one per floor.
 *
 *   building_packs/{building_id}__v{n}
 *       { building_id, version, format, encoding, data, floor_count, created_at }
 *
 * `data` is the JSON of { format, building, floors } (the same content as
 * building_versions + building_version_floors), gzip-compressed and base64
 * encoded where the browser supports CompressionStream, plain JSON
 * otherwise. A pack is written in the same transaction as its version and,
 * like versions, never changes afterwards; that makes it safe to cache and
 * impossible to go stale. Anything wrong with a pack (missing, too large to
 * write, unreadable) simply means visitors load the version documents.
 *
 * Pure: no React, no Firebase.
 */
import { versionDocId } from './publishService';

export const PACKS_COLLECTION = 'building_packs';
export const PACK_FORMAT = 1;
export const PACK_ENCODINGS = Object.freeze(['gzip-base64', 'json']);
/** Firestore documents max out at 1 MiB; leave room for the other fields. */
export const MAX_PACK_CHARS = 900000;

export const packDocId = versionDocId;

const BASE64_CHUNK = 0x8000;

const toBase64 = (bytes) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
};

const fromBase64 = (text) => {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/** Pushes bytes through a (De)CompressionStream and collects the output. */
const pipeThrough = async (StreamClass, bytes) => {
  const stream = new StreamClass('gzip');
  const writer = stream.writable.getWriter();
  // Errors surface through the reader; avoid unhandled rejections here.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  chunks.forEach((chunk) => {
    out.set(chunk, offset);
    offset += chunk.length;
  });
  return out;
};

/**
 * Encodes pack content. Resolves to { encoding, data }.
 * @param {object} content
 * @param {{ compress?: boolean }} [options] compress defaults to "when supported"
 */
export const encodePackContent = async (content, { compress = typeof CompressionStream === 'function' } = {}) => {
  const json = JSON.stringify(content);
  if (!compress) return { encoding: 'json', data: json };
  const gz = await pipeThrough(CompressionStream, new TextEncoder().encode(json));
  return { encoding: 'gzip-base64', data: toBase64(gz) };
};

/** Decodes { encoding, data } back to the content object. Throws when it cannot. */
export const decodePackContent = async ({ encoding, data }) => {
  if (typeof data !== 'string') throw new TypeError('Pack data is missing.');
  if (encoding === 'json') return JSON.parse(data);
  if (encoding === 'gzip-base64') {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot read compressed packs.');
    const bytes = await pipeThrough(DecompressionStream, fromBase64(data));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  throw new Error(`Unknown pack encoding "${encoding}".`);
};

/**
 * The pack document for a version, or null when it would be too large to
 * store (visitors then read the version documents instead).
 *
 * @param {{ buildingId: string, version: number, building: object, floors: object[], createdAt: string }} input
 *   `building` holds the published building fields and `floors` the version
 *   floor documents (publishService.buildVersion output).
 * @param {{ compress?: boolean }} [options]
 */
export const buildPackDoc = async ({
  buildingId, version, building, floors, createdAt,
}, options) => {
  const { encoding, data } = await encodePackContent({ format: PACK_FORMAT, building, floors }, options);
  if (data.length > MAX_PACK_CHARS) return null;
  return {
    building_id: buildingId,
    version,
    format: PACK_FORMAT,
    encoding,
    data,
    floor_count: floors.length,
    created_at: createdAt,
  };
};

/**
 * Reads a pack document: { building, floors }, checked against the building
 * and version it should hold. Throws when it is not usable.
 */
export const readPackDoc = async (packDoc, buildingId, version) => {
  if (!packDoc || packDoc.building_id !== buildingId || packDoc.version !== version) {
    throw new Error('Pack does not match the published version.');
  }
  if (packDoc.format !== PACK_FORMAT) throw new Error(`Unsupported pack format ${packDoc.format}.`);
  const content = await decodePackContent(packDoc);
  if (!content || content.format !== PACK_FORMAT || typeof content.building !== 'object'
    || !Array.isArray(content.floors) || content.floors.length !== packDoc.floor_count) {
    throw new Error('Pack content is incomplete.');
  }
  const floors = content.floors.filter((floor) => floor?.building_id === buildingId && floor.version === version);
  if (floors.length !== content.floors.length) throw new Error('Pack holds floors of another version.');
  return { building: { ...content.building, building_id: buildingId }, floors };
};
