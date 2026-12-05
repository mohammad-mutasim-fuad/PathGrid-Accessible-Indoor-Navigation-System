/**
 * QR code helpers for the admin QR Code Generator: building the public
 * deep-link URL, choosing which nodes can carry a QR code, encoding the QR
 * matrix and rendering it as an SVG path or onto a canvas for PNG export.
 *
 * The URL format is read back by routeUtils.parseQrParams on the public map:
 *   /?building=<buildingId>&floor=<floorNumber>&start=<nodeId>
 */
import QRCode from 'qrcode';
import { buildMapUrl } from './routeUtils';

/** Node types that make sense as a physical "You are here" QR location. */
export const QR_NODE_TYPES = Object.freeze(['entrance', 'elevator', 'stairs', 'ramp', 'room', 'restroom']);

export const QR_TYPE_LABELS = Object.freeze({
  entrance: 'Entrance',
  elevator: 'Elevator',
  stairs: 'Stairs',
  ramp: 'Ramp',
  room: 'Room',
  restroom: 'Restroom',
});

/** Quiet zone (in modules) required around a QR code by the spec. */
export const QR_QUIET_ZONE = 4;

/** Pixels per module in the downloaded PNG (a ~33-module code -> ~650 px). */
export const QR_PNG_SCALE = 16;

/**
 * QR-eligible nodes of one floor, ordered by type (entrances first) then name.
 *
 * @param {{ id: string, name?: string, type: string }[]} nodes
 * @returns {{ id: string, name: string, type: string, typeLabel: string }[]}
 */
export const getQrNodeOptions = (nodes) => {
  if (!Array.isArray(nodes)) return [];
  return nodes
    .filter((node) => node && typeof node.id === 'string' && node.id && QR_NODE_TYPES.includes(node.type))
    .map((node) => ({
      id: node.id,
      name: typeof node.name === 'string' && node.name.trim() ? node.name.trim() : node.id,
      type: node.type,
      typeLabel: QR_TYPE_LABELS[node.type],
    }))
    .sort((a, b) => (QR_NODE_TYPES.indexOf(a.type) - QR_NODE_TYPES.indexOf(b.type))
      || a.name.localeCompare(b.name)
      || a.id.localeCompare(b.id));
};

/** QR code purposes: "you are here" (start) or "directions to" a place (to). */
export const QR_MODES = Object.freeze(['start', 'to']);

/**
 * Full public navigation URL for a QR code: opens the map at a building and
 * floor with the node as the start ("start" mode, the default) or as the
 * destination ("to" mode).
 *
 * @param {{ origin: string, basePath?: string, buildingId: string, floor: number, nodeId: string, mode?: 'start'|'to' }} target
 * @returns {string}
 */
export const buildNavigationUrl = ({
  origin, basePath = '', buildingId, floor, nodeId, mode = 'start',
}) => {
  if (!origin) throw new TypeError('origin is required.');
  if (!buildingId) throw new TypeError('buildingId is required.');
  if (!Number.isInteger(floor)) throw new TypeError('floor must be an integer.');
  if (!nodeId) throw new TypeError('nodeId is required.');
  if (!QR_MODES.includes(mode)) throw new TypeError('mode must be "start" or "to".');
  return buildMapUrl({
    origin, basePath, buildingId, floor, ...(mode === 'to' ? { to: nodeId } : { start: nodeId }),
  });
};

/** File-system-safe slug: letters, digits, "-" and "_" only. */
const slug = (value) => String(value)
  .trim()
  .replace(/[^A-Za-z0-9_-]+/g, '-')
  .replace(/^-+|-+$/g, '') || 'x';

/**
 * e.g. ("ENG_MAIN", 2, "N201") -> "pathgrid-qr-ENG_MAIN-fl2-N201.png";
 * "to" codes get "-to" ("pathgrid-qr-ENG_MAIN-fl2-to-N201.png").
 */
export const buildQrFilename = (buildingId, floor, nodeId, mode = 'start') => `pathgrid-qr-${slug(buildingId)}-fl${floor}-${mode === 'to' ? 'to-' : ''}${slug(nodeId)}.png`;

/**
 * Encodes `text` as a QR code.
 *
 * @returns {{ size: number, isDark: (row: number, col: number) => boolean }}
 */
export const createQrMatrix = (text, errorCorrectionLevel = 'M') => {
  if (!text) throw new TypeError('QR text is required.');
  const { modules } = QRCode.create(text, { errorCorrectionLevel });
  return {
    size: modules.size,
    isDark: (row, col) => Boolean(modules.get(row, col)),
  };
};

/**
 * One SVG path ("M x y h1 v1 h-1 z" per dark module) with the quiet zone
 * included, for a viewBox of `0 0 (size + 2*margin) (size + 2*margin)`.
 */
export const qrMatrixToSvgPath = (matrix, margin = QR_QUIET_ZONE) => {
  const parts = [];
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.isDark(row, col)) parts.push(`M${col + margin} ${row + margin}h1v1h-1z`);
    }
  }
  return parts.join('');
};

/**
 * Draws the QR code (black on white, with quiet zone) onto `canvas`, resizing
 * it to fit. Returns false when the browser cannot provide a 2D context.
 */
export const drawQrToCanvas = (canvas, matrix, { scale = QR_PNG_SCALE, margin = QR_QUIET_ZONE } = {}) => {
  const pixels = (matrix.size + margin * 2) * scale;
  // eslint-disable-next-line no-param-reassign
  canvas.width = pixels;
  // eslint-disable-next-line no-param-reassign
  canvas.height = pixels;
  const context = canvas.getContext('2d');
  if (!context) return false;

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, pixels, pixels);
  context.fillStyle = '#000000';
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.isDark(row, col)) {
        context.fillRect((col + margin) * scale, (row + margin) * scale, scale, scale);
      }
    }
  }
  return true;
};

/** Promise wrapper around canvas.toBlob (resolves null if unsupported). */
export const canvasToPngBlob = (canvas) => new Promise((resolve) => {
  if (typeof canvas.toBlob !== 'function') {
    resolve(null);
    return;
  }
  canvas.toBlob((blob) => resolve(blob ?? null), 'image/png');
});
