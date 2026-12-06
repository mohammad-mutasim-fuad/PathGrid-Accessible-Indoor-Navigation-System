/**
 * PDF floor plan import (browser only).
 *
 * Opens a PDF with pdf.js, renders page previews, and imports an area of a
 * page as a floor plan: the area is rendered sharply at MAX_PLAN_DIMENSION
 * pixels, compressed like an uploaded image, and the page's text inside the
 * area becomes room labels (`text_labels`, see planText.js), so scanned
 * rooms can be named from the plan itself.
 *
 * The PDF never leaves the browser. pdf.js (~1 MB) is loaded with a dynamic
 * import() only when an admin picks a PDF, and the module uses
 * `import.meta`, so tests mock it.
 */
import { MAX_PLAN_DIMENSION, prepareFloorPlanFromCanvas, sanitizeTextLabels } from './floorPlanService';
import { groupTextItems, toStoredLabels } from './planText';

/** Highest render scale (1 = 72 dpi), so a tiny crop cannot exhaust memory. */
const MAX_RENDER_SCALE = 10;

let pdfjsPromise = null;

/** Loads pdf.js once and starts its worker. */
const loadPdfjs = () => {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
      if (!pdfjs.GlobalWorkerOptions.workerPort) {
        pdfjs.GlobalWorkerOptions.workerPort = new Worker(
          new URL('pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url),
          { type: 'module' },
        );
      }
      return pdfjs;
    }).catch((error) => {
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
};

const createCanvas = (width, height) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

/** Renders `page` with `viewport` onto a new white canvas of the given size. */
const renderToCanvas = async (page, viewport, width, height) => {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw PDF pages.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvas, canvasContext: context, viewport, background: '#ffffff',
  }).promise;
  return canvas;
};

/**
 * Text pieces of a page in canvas pixels (axis-aligned boxes, so rotated
 * labels work too), keeping those whose centre lies on the canvas.
 */
const readTextItems = async (pdfjs, page, viewport, width, height) => {
  const content = await page.getTextContent();
  return content.items
    .filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => {
      const tx = pdfjs.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]);
      const length = Math.hypot(tx[0], tx[1]) || 1;
      const along = [(tx[0] / length) * item.width * viewport.scale, (tx[1] / length) * item.width * viewport.scale];
      // Text-space "up" (one font size) in canvas pixels.
      const up = [tx[2], tx[3]];
      const corners = [
        [tx[4], tx[5]],
        [tx[4] + along[0], tx[5] + along[1]],
        [tx[4] + up[0], tx[5] + up[1]],
        [tx[4] + along[0] + up[0], tx[5] + along[1] + up[1]],
      ];
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      // Horizontal text: the box height is the font size; vertical text keeps
      // its long side as the width so lines still stack sensibly.
      const vertical = Math.abs(tx[1]) > Math.abs(tx[0]);
      return {
        text: item.str,
        x,
        y,
        width: Math.max(...xs) - x,
        height: vertical ? Math.max(1, fontHeight) : Math.max(...ys) - y,
      };
    })
    .filter((item) => {
      const cx = item.x + item.width / 2;
      const cy = item.y + item.height / 2;
      return cx >= 0 && cy >= 0 && cx <= width && cy <= height;
    });
};

/**
 * Opens a PDF file.
 *
 * @param {File} file
 * @returns {Promise<{
 *   pageCount: number,
 *   renderPreview: (pageNumber: number, maxDimension?: number) => Promise<{ src: string, width: number, height: number }>,
 *   importArea: (pageNumber: number, area?: { x, y, width, height }) => Promise<object>,
 *   destroy: () => void,
 * }>}
 */
export const openPdfPlan = async (file) => {
  const pdfjs = await loadPdfjs();
  let loadingTask;
  let pdfDocument;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    loadingTask = pdfjs.getDocument({ data });
    pdfDocument = await loadingTask.promise;
  } catch (error) {
    loadingTask?.destroy?.();
    if (error?.name === 'PasswordException') throw new Error('This PDF is password protected. Remove the password and try again.');
    throw new Error('This PDF could not be opened. It may be damaged.');
  }

  return {
    pageCount: pdfDocument.numPages,

    /** A preview image of a page, longest side `maxDimension` px. */
    async renderPreview(pageNumber, maxDimension = 1000) {
      const page = await pdfDocument.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const scale = maxDimension / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });
      const canvas = await renderToCanvas(page, viewport, viewport.width, viewport.height);
      return { src: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
    },

    /**
     * Imports `area` (fractions 0-1 of the page; default the whole page) as
     * a storable plan: { mime_type, data, width, height, text_labels }.
     */
    async importArea(pageNumber, area = {
      x: 0, y: 0, width: 1, height: 1,
    }) {
      const page = await pdfDocument.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const areaWidth = Math.max(1, area.width * base.width);
      const areaHeight = Math.max(1, area.height * base.height);
      const scale = Math.min(MAX_RENDER_SCALE, MAX_PLAN_DIMENSION / Math.max(areaWidth, areaHeight));
      const viewport = page.getViewport({
        scale,
        offsetX: -area.x * base.width * scale,
        offsetY: -area.y * base.height * scale,
      });
      const width = areaWidth * scale;
      const height = areaHeight * scale;
      const canvas = await renderToCanvas(page, viewport, width, height);
      const plan = await prepareFloorPlanFromCanvas(canvas);
      // Labels are measured on the rendered canvas; the stored image may be smaller.
      const ratio = plan.width / canvas.width;
      const items = (await readTextItems(pdfjs, page, viewport, width, height)).map((item) => ({
        ...item, x: item.x * ratio, y: item.y * ratio, width: item.width * ratio, height: item.height * ratio,
      }));
      const labels = sanitizeTextLabels(toStoredLabels(groupTextItems(items)));
      return labels.length > 0 ? { ...plan, text_labels: labels } : plan;
    },

    /** Frees the document and its worker resources; safe to call twice. */
    destroy() {
      // pdf.js 6: the loading task owns the document (PDFDocumentProxy has no destroy()).
      Promise.resolve().then(() => loadingTask.destroy()).catch(() => {});
    },
  };
};
