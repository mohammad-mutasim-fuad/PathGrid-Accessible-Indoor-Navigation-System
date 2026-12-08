/**
 * Sizing rules that keep real floor plans usable at any resolution: canvas
 * memory limits, zoom limits that always allow the whole floor to fit,
 * marker sizes that stay readable at every zoom, and label placement that
 * avoids overlaps.
 *
 * Map units are plan pixels, and plans range from small sketches to
 * 2400 px photos and PDF renders, so nothing here assumes a plan size.
 *
 * Pure: no React, no canvas.
 */

/**
 * Safari refuses canvases over 16,777,216 pixels (it draws nothing), and
 * very long sides fail on some GPUs. Stay safely below both.
 */
export const MAX_CANVAS_PIXELS = 16000000;
export const MAX_CANVAS_SIDE = 8192;

/**
 * Backing-store scale for a canvas showing `width` × `height` map units:
 * extra resolution for sharp zooming (devicePixelRatio × 2, at most 3),
 * reduced as needed to stay within the browser's canvas limits.
 */
export const canvasRenderScale = (width, height, devicePixelRatio = 1) => {
  const wanted = Math.min((devicePixelRatio > 0 ? devicePixelRatio : 1) * 2, 3);
  if (!(width > 0) || !(height > 0)) return wanted;
  const byArea = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  const bySide = MAX_CANVAS_SIDE / Math.max(width, height);
  return Math.max(0.1, Math.min(wanted, byArea, bySide));
};

export const DEFAULT_MIN_ZOOM = 0.2;
export const DEFAULT_MAX_ZOOM = 6;

/** Zoom that shows the whole map in the view (0 when either size is unknown). */
export const fitZoom = (viewWidth, viewHeight, width, height) => (
  viewWidth > 0 && viewHeight > 0 && width > 0 && height > 0
    ? Math.min(viewWidth / width, viewHeight / height)
    : 0
);

/**
 * Zoom limits for a view: the usual 0.2–6, widened so a large plan can
 * always be fitted on a small screen (and zoomed out a little beyond that),
 * and a small plan can always be zoomed well past its fitted size.
 */
export const zoomLimits = (viewWidth, viewHeight, width, height, {
  minZoom = DEFAULT_MIN_ZOOM, maxZoom = DEFAULT_MAX_ZOOM,
} = {}) => {
  const fit = fitZoom(viewWidth, viewHeight, width, height);
  if (!fit) return { minScale: minZoom, maxScale: maxZoom };
  return {
    minScale: Math.min(minZoom, round3(fit * 0.8)),
    maxScale: Math.max(maxZoom, round3(fit * 4)),
  };
};

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * How much to scale markers, labels and route lines (in map units) at a
 * zoom level so they stay readable on screen, as in map apps: a 1280 px
 * photo fitted on a phone (zoom ≈ 0.3) gets symbols ≈ 2.6× larger in plan
 * pixels (about 10 px labels instead of 4 px), and zooming far in does not
 * blow them up over the plan. Symbols shrink slightly on screen as the map
 * zooms out (zoom^-0.8 rather than 1/zoom) so a whole floor is not buried
 * under them. Limited to 0.25–4×, and snapped to steps of about 19% so
 * zooming redraws the map now and then, not on every frame.
 */
export const SYMBOL_STEP = 2 ** 0.25;
export const MAX_SYMBOL_SCALE = 4;
export const MIN_SYMBOL_SCALE = 0.25;
const SYMBOL_EXPONENT = 0.8;

export const symbolScaleForZoom = (zoom) => {
  if (!(zoom > 0)) return 1;
  const clamped = Math.min(MAX_SYMBOL_SCALE, Math.max(MIN_SYMBOL_SCALE, zoom ** -SYMBOL_EXPONENT));
  const steps = Math.round(Math.log(clamped) / Math.log(SYMBOL_STEP));
  return round3(SYMBOL_STEP ** steps);
};

/**
 * Chooses where labels go so they do not overlap each other. Labels are
 * placed in priority order (lower `priority` first); each tries below, above,
 * right and left of its point (its `preferred` side first) and is left out
 * when every spot would overlap a placed label or leave the map. Labels
 * marked `always` are placed even when they overlap (the start and
 * destination must always be named). Labels also keep off `obstacles`
 * (the map's markers), except the marker of their own point.
 *
 * @param {Array<{ id: string, x: number, y: number, width: number, height: number,
 *                 gap: number, priority?: number, always?: boolean, preferred?: 'above'|'below' }>} labels
 *   width/height: the label's box; gap: distance from the point to the box
 * @param {{ width: number, height: number, margin?: number }} bounds the map
 * @param {Array<{ id: string, left: number, top: number, right: number, bottom: number }>} [obstacles]
 * @returns {Array<{ id: string, x: number, y: number, align: 'center'|'left'|'right', baseline: 'top'|'bottom'|'middle',
 *                   box: { left: number, top: number, right: number, bottom: number } }>}
 *   x/y: where to draw the text with the given align/baseline
 */
export const placeLabels = (labels, { width, height, margin = 6 }, obstacles = []) => {
  const placed = [];
  const boxes = [];
  const hits = (box, other) => box.left < other.right && box.right > other.left
    && box.top < other.bottom && box.bottom > other.top;
  const overlaps = (box, id) => boxes.some((other) => hits(box, other))
    || obstacles.some((other) => other.id !== id && hits(box, other));
  const inside = (box) => box.left >= 0 && box.top >= 0 && box.right <= width && box.bottom <= height;

  const candidates = (label) => {
    const { x, y, width: w, height: h, gap } = label;
    // Horizontal labels are kept inside the map (edge nodes are not clipped).
    const cx = Math.min(Math.max(x, w / 2 + margin), width - w / 2 - margin);
    const below = {
      side: 'below', x: cx, y: y + gap, align: 'center', baseline: 'top',
      box: { left: cx - w / 2, top: y + gap, right: cx + w / 2, bottom: y + gap + h },
    };
    const above = {
      side: 'above', x: cx, y: y - gap, align: 'center', baseline: 'bottom',
      box: { left: cx - w / 2, top: y - gap - h, right: cx + w / 2, bottom: y - gap },
    };
    const right = {
      side: 'right', x: x + gap, y, align: 'left', baseline: 'middle',
      box: { left: x + gap, top: y - h / 2, right: x + gap + w, bottom: y + h / 2 },
    };
    const left = {
      side: 'left', x: x - gap, y, align: 'right', baseline: 'middle',
      box: { left: x - gap - w, top: y - h / 2, right: x - gap, bottom: y + h / 2 },
    };
    return label.preferred === 'above' ? [above, below, right, left] : [below, above, right, left];
  };

  [...labels]
    .map((label, index) => ({ label, index }))
    .sort((a, b) => (a.label.priority ?? 0) - (b.label.priority ?? 0) || a.index - b.index)
    .forEach(({ label }) => {
      const options = candidates(label);
      let choice = options.find((option) => inside(option.box) && !overlaps(option.box, label.id));
      if (!choice && label.always) choice = options.find((option) => inside(option.box)) ?? options[0];
      if (!choice) return;
      boxes.push(choice.box);
      placed.push({
        id: label.id, x: choice.x, y: choice.y, align: choice.align, baseline: choice.baseline, box: choice.box,
      });
    });
  return placed;
};
