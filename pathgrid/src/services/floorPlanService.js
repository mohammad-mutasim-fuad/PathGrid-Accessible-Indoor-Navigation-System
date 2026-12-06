/**
 * Floor plan images (roadmap step 1).
 *
 * Uploaded plans are compressed in the browser and stored in Firestore
 * (collection `floor_plans`, one document per floor with the same id as the
 * floor document, e.g. ENG_MAIN_FL01). The floor document's existing
 * `floor_plan_image_url` field then holds a versioned pointer:
 *
 *     firestore:floor_plans/ENG_MAIN_FL01#1765000000000
 *
 * so replacing a plan changes the floor document and every open map reloads
 * it. Plain http(s) URLs in `floor_plan_image_url` keep working as before.
 *
 * Map coordinates are plan pixels: a plan is drawn at (0, 0) at its stored
 * width/height, and nodes placed on it use the same units.
 */
import { getCanvasSize } from './routeUtils';
import { MAX_LABEL_LINE, MAX_TEXT_LABELS } from './planText';

export const FLOOR_PLANS_COLLECTION = 'floor_plans';
/** Campus site plans (step 6b), one per campus: site_plans/{campus_id}. */
export const SITE_PLANS_COLLECTION = 'site_plans';
const PLAN_COLLECTIONS = [FLOOR_PLANS_COLLECTION, SITE_PLANS_COLLECTION];

export const ACCEPTED_PLAN_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
export const ACCEPTED_PLAN_EXTENSIONS = '.png,.jpg,.jpeg,.webp';
/** File picker filter when PDF import is offered (see pdfPlanImport.js). */
export const ACCEPTED_PLAN_EXTENSIONS_WITH_PDF = `${ACCEPTED_PLAN_EXTENSIONS},.pdf`;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
/** PDFs are rendered in the browser and never uploaded, so they may be larger. */
export const MAX_PDF_BYTES = 150 * 1024 * 1024;
/** Longest side of a stored plan, in pixels (= map units). */
export const MAX_PLAN_DIMENSION = 2400;
export const MIN_PLAN_DIMENSION = 200;
/**
 * Base64 budget for the stored image. Firestore documents are limited to
 * 1 MiB; this leaves room for the other fields.
 */
export const MAX_PLAN_DATA_CHARS = 900000;
/** JSON budget for room labels stored next to the image (text_labels). */
export const MAX_LABEL_CHARS = 60000;
export const STORED_PLAN_TYPES = Object.freeze(['image/webp', 'image/jpeg', 'image/png']);

/* ------------------------------------------------------------------------- */
/* Pointers                                                                   */
/* ------------------------------------------------------------------------- */

/** "firestore:floor_plans/<docId>#<version>" (or site_plans for campus site plans). */
export const floorPlanPointer = (docId, version, collection = FLOOR_PLANS_COLLECTION) => {
  if (!docId || typeof docId !== 'string') throw new TypeError('docId must be a non-empty string.');
  if (!PLAN_COLLECTIONS.includes(collection)) throw new TypeError(`Unknown plan collection "${collection}".`);
  return `firestore:${collection}/${docId}#${version}`;
};

/** Parses a pointer written by floorPlanPointer: { collection, docId, version }, or null. */
export const parseFloorPlanPointer = (url) => {
  const match = typeof url === 'string' ? /^firestore:([a-z_]+)\/([^#]+)(?:#(.*))?$/.exec(url) : null;
  if (!match || !PLAN_COLLECTIONS.includes(match[1])) return null;
  return { collection: match[1], docId: match[2], version: match[3] ?? '' };
};

export const isFloorPlanPointer = (url) => parseFloorPlanPointer(url) !== null;

/** data: URL for a stored plan document. */
export const planToDataUrl = (plan) => (plan?.data && plan?.mime_type ? `data:${plan.mime_type};base64,${plan.data}` : '');

/* ------------------------------------------------------------------------- */
/* Validation & sizing                                                        */
/* ------------------------------------------------------------------------- */

/** True for PDF files (by type, or by extension when the browser gives no type). */
export const isPdfFile = (file) => file?.type === 'application/pdf'
  || (!file?.type && /\.pdf$/i.test(file?.name ?? ''));

/** '' when the PDF can be imported, otherwise a user-facing reason. */
export const validatePdfFile = (file) => {
  if (!isPdfFile(file)) return 'Choose a PDF file.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_PDF_BYTES) return 'This PDF is larger than 150 MB. Save the floor pages as a separate PDF first.';
  return '';
};

/**
 * Room labels that may be stored with a plan: well-formed entries only,
 * trimmed to MAX_TEXT_LABELS and MAX_LABEL_CHARS of JSON.
 * @returns {{ x: number, y: number, lines: string[] }[]}
 */
export const sanitizeTextLabels = (labels) => {
  const result = [];
  let size = 2;
  (Array.isArray(labels) ? labels : []).some((label) => {
    if (result.length >= MAX_TEXT_LABELS) return true;
    const lines = Array.isArray(label?.lines)
      ? label.lines.filter((line) => typeof line === 'string' && line.trim()).slice(0, 8).map((line) => line.slice(0, MAX_LABEL_LINE))
      : [];
    if (!Number.isFinite(label?.x) || !Number.isFinite(label?.y) || lines.length === 0) return false;
    const entry = { x: Math.round(label.x), y: Math.round(label.y), lines };
    const entrySize = JSON.stringify(entry).length + 1;
    if (size + entrySize > MAX_LABEL_CHARS) return true;
    size += entrySize;
    result.push(entry);
    return false;
  });
  return result;
};

/** `{ text_labels }` to store with a plan document, or {} when it has none. */
export const planLabelFields = (plan) => {
  const labels = sanitizeTextLabels(plan?.text_labels);
  return labels.length > 0 ? { text_labels: labels } : {};
};

/** '' when the file can be used as a floor plan, otherwise a user-facing reason. */
export const validatePlanFile = (file) => {
  if (!file) return 'Choose an image file.';
  if (!ACCEPTED_PLAN_TYPES.includes(file.type)) {
    return 'Floor plans must be PNG, JPEG or WebP images, or PDF files. Export CAD drawings as PDF or PNG first.';
  }
  if (file.size > MAX_UPLOAD_BYTES) return 'This image is larger than 25 MB. Export it at a lower resolution.';
  if (file.size === 0) return 'This file is empty.';
  return '';
};

/** Scales (width, height) down so the longest side is at most `max`, keeping the aspect ratio. */
export const fitWithin = (width, height, max) => {
  if (!(width > 0) || !(height > 0)) throw new RangeError('Image dimensions must be positive.');
  const ratio = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
};

/**
 * Compression attempts, best quality first. The first one whose base64 fits
 * MAX_PLAN_DATA_CHARS is stored.
 */
export const ENCODING_ATTEMPTS = Object.freeze([
  { maxDimension: 2400, quality: 0.85 },
  { maxDimension: 2400, quality: 0.7 },
  { maxDimension: 2000, quality: 0.7 },
  { maxDimension: 1600, quality: 0.7 },
  { maxDimension: 1280, quality: 0.65 },
  { maxDimension: 1024, quality: 0.6 },
]);

/**
 * Canvas size for a building once `plan` is on one of its floors: large
 * enough for the plan and for every existing node (nothing is cropped).
 */
export const canvasSizeWithPlan = (building, floors, plan) => {
  const nodes = (floors ?? []).flatMap((floor) => floor?.graph_topology?.nodes ?? []);
  const current = getCanvasSize(building, nodes);
  return {
    canvas_width: Math.max(current.width, plan.width),
    canvas_height: Math.max(current.height, plan.height),
  };
};

/* ------------------------------------------------------------------------- */
/* Browser processing                                                         */
/* ------------------------------------------------------------------------- */

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(reader.error ?? new Error('Could not read the image.'));
  reader.readAsDataURL(blob);
});

const canvasToBlob = (canvas, type, quality) => new Promise((resolve) => {
  canvas.toBlob((blob) => resolve(blob ?? null), type, quality);
});

/** Decodes an image file to something drawable plus its pixel size. */
const decodeImage = async (file) => {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This image could not be opened. It may be corrupt.'));
      img.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
};

const defaultDeps = {
  decodeImage,
  createCanvas: () => document.createElement('canvas'),
  canvasToBlob,
  blobToBase64,
};

/**
 * Compresses an uploaded image into a storable floor plan:
 * { mime_type, data (base64), width, height }.
 *
 * Draws onto a white background (transparent PNGs stay readable), encodes as
 * WebP (JPEG where the browser cannot write WebP) and steps down quality and
 * resolution until the result fits in a Firestore document.
 *
 * @param {File} file
 * @param {object} [deps] - injectable browser primitives (for tests)
 */
export const prepareFloorPlan = async (file, deps = {}) => {
  const error = validatePlanFile(file);
  if (error) throw new Error(error);
  const { decodeImage: decode } = { ...defaultDeps, ...deps };

  let decoded;
  try {
    decoded = await decode(file);
  } catch (cause) {
    throw new Error(cause?.message?.includes('could not be opened')
      ? cause.message
      : 'This image could not be opened. It may be corrupt or in an unsupported format.');
  }
  try {
    return await encodeFloorPlan(decoded, deps);
  } finally {
    decoded.release();
  }
};

/**
 * Same as prepareFloorPlan for an already drawn canvas (an imported PDF
 * page): { mime_type, data, width, height }.
 */
export const prepareFloorPlanFromCanvas = (canvas, deps = {}) => encodeFloorPlan(
  { source: canvas, width: canvas.width, height: canvas.height },
  deps,
);

/**
 * Encodes a decoded image ({ source, width, height }) as a storable plan,
 * stepping down quality and resolution until it fits a Firestore document.
 */
export async function encodeFloorPlan(decoded, deps = {}) {
  const { createCanvas, canvasToBlob: toBlob, blobToBase64: toBase64 } = { ...defaultDeps, ...deps };
  if (Math.max(decoded.width, decoded.height) < MIN_PLAN_DIMENSION) {
    throw new Error(`This image is too small (${decoded.width} × ${decoded.height} px). Use at least ${MIN_PLAN_DIMENSION} px on the longest side.`);
  }

  let outputType = 'image/webp';
  // eslint-disable-next-line no-restricted-syntax
  for (const attempt of ENCODING_ATTEMPTS) {
    const size = fitWithin(decoded.width, decoded.height, attempt.maxDimension);
    const canvas = createCanvas();
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot process images.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(decoded.source, 0, 0, size.width, size.height);

    // eslint-disable-next-line no-await-in-loop
    let blob = await toBlob(canvas, outputType, attempt.quality);
    // Browsers without a WebP encoder silently return PNG: switch to JPEG.
    if (blob && outputType === 'image/webp' && blob.type !== 'image/webp') {
      outputType = 'image/jpeg';
      // eslint-disable-next-line no-await-in-loop
      blob = await toBlob(canvas, outputType, attempt.quality);
    }
    if (blob) {
      // eslint-disable-next-line no-await-in-loop
      const data = await toBase64(blob);
      if (data.length <= MAX_PLAN_DATA_CHARS) {
        return {
          mime_type: STORED_PLAN_TYPES.includes(blob.type) ? blob.type : outputType,
          data,
          width: size.width,
          height: size.height,
        };
      }
    }
  }
  throw new Error('This floor plan is too detailed to store even after compression. Crop it or export it at a lower resolution.');
}
