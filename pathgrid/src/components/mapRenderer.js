/**
 * Imperative HTML5 Canvas drawing for one floor of the indoor map.
 * Coordinates are logical map units (same as node x/y); the caller applies
 * any device-pixel scaling to the context before calling drawFloor().
 *
 * Symbols, labels and route lines are designed in screen pixels at 1:1 and
 * multiplied by the scene's `symbolScale` (mapViewport.symbolScaleForZoom),
 * so they stay readable whether a plan is a small sketch or a 2400 px photo
 * fitted on a phone.
 */
import { MAP_COLORS as C } from './mapStyles';
import { canvasRenderScale, placeLabels } from '../services/mapViewport';

const GRID_SPACING = 50;
const LABEL_FONT_SIZE = 13;
const LABEL_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const GLYPH_FONT = '700 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const LABELLED_TYPES = new Set(['room', 'restroom', 'entrance', 'elevator', 'stairs']);

/**
 * Extra canvas resolution so maps stay crisp when zoomed in, capped for
 * memory and kept within browser canvas limits for the map's size (large
 * plans would otherwise draw nothing in Safari).
 */
export const getRenderScale = (width, height) => {
  const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
  return canvasRenderScale(width, height, dpr);
};

/** Runs `draw` with the context moved to (x, y) and scaled by `scale` (symbols are drawn around 0, 0). */
const atScale = (ctx, x, y, scale, draw) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  draw();
  ctx.restore();
};

export const isOutOfServiceElevator = (node) =>
  node?.type === 'elevator' && node.out_of_service === true;

const roundedRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

/**
 * Floor plans are drawn at (0, 0) at their natural pixel size: map units are
 * plan pixels, so nodes placed on a plan stay aligned with it whatever the
 * building canvas size is.
 */
const drawBackground = (ctx, width, height, image, imageOpacity = 1) => {
  ctx.fillStyle = C.background;
  ctx.fillRect(0, 0, width, height);
  if (image) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, imageOpacity));
    ctx.drawImage(image, 0, 0, image.naturalWidth || width, image.naturalHeight || height);
    ctx.restore();
    return;
  }
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = GRID_SPACING; x < width; x += GRID_SPACING) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = GRID_SPACING; y < height; y += GRID_SPACING) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
};

/** Visual status of an edge: 'closed' | 'inaccessible' | 'open'. */
export const edgeStatus = (edge, nodeById) => {
  const a = nodeById.get(edge.source);
  const b = nodeById.get(edge.target);
  if (edge.out_of_service === true || isOutOfServiceElevator(a) || isOutOfServiceElevator(b)) {
    return 'closed';
  }
  if (edge.type === 'stairs' || edge.is_accessible === false) return 'inaccessible';
  return 'open';
};

const EDGE_STYLES = {
  open: { color: C.corridor, width: 7, dash: [] },
  inaccessible: { color: C.inaccessible, width: 4, dash: [3, 7] },
  closed: { color: C.outOfService, width: 4, dash: [10, 6] },
};

const drawEdges = (ctx, edges, nodeById, m = 1) => {
  ctx.lineCap = 'round';
  edges.forEach((edge) => {
    const a = nodeById.get(edge.source);
    const b = nodeById.get(edge.target);
    if (!a || !b) return;
    const style = EDGE_STYLES[edgeStatus(edge, nodeById)];
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width * m;
    ctx.setLineDash(style.dash.map((d) => d * m));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  });
  ctx.setLineDash([]);
};

const drawArrowhead = (ctx, a, b, m = 1) => {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 40 * m) return;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(angle);
  ctx.scale(m, m);
  ctx.fillStyle = C.routeHalo;
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(-4, -4.5);
  ctx.lineTo(-4, 4.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
};

const drawRoute = (ctx, segments, m = 1) => {
  if (segments.length === 0) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  [[C.routeHalo, 14], [C.route, 8]].forEach(([color, width]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * m;
    ctx.beginPath();
    segments.forEach(([a, b]) => {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    });
    ctx.stroke();
  });
  segments.forEach(([a, b]) => drawArrowhead(ctx, a, b, m));
};

const drawGlyphText = (ctx, text, x, y) => {
  ctx.fillStyle = C.glyph;
  ctx.font = GLYPH_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
};

const drawStairsGlyph = (ctx, x, y) => {
  ctx.strokeStyle = C.glyph;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 6, y + 5);
  ctx.lineTo(x - 2, y + 5);
  ctx.lineTo(x - 2, y + 1);
  ctx.lineTo(x + 2, y + 1);
  ctx.lineTo(x + 2, y - 3);
  ctx.lineTo(x + 6, y - 3);
  ctx.lineTo(x + 6, y - 6);
  ctx.stroke();
};

const drawElevatorGlyph = (ctx, x, y) => {
  ctx.fillStyle = C.glyph;
  ctx.beginPath();
  ctx.moveTo(x, y - 7);
  ctx.lineTo(x - 4.5, y - 1.5);
  ctx.lineTo(x + 4.5, y - 1.5);
  ctx.closePath();
  ctx.moveTo(x, y + 7);
  ctx.lineTo(x - 4.5, y + 1.5);
  ctx.lineTo(x + 4.5, y + 1.5);
  ctx.closePath();
  ctx.fill();
};

/** Draws a single node symbol centred at (node.x, node.y). Exported for the legend. */
export const drawNodeSymbol = (ctx, node) => {
  const { x, y } = node;
  ctx.setLineDash([]);

  switch (node.type) {
    case 'corridor': {
      ctx.fillStyle = C.corridorNode;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    case 'stairs': {
      roundedRect(ctx, x - 11, y - 11, 22, 22, 4);
      ctx.fillStyle = C.stairs;
      ctx.fill();
      drawStairsGlyph(ctx, x, y);
      return;
    }
    case 'elevator': {
      const broken = isOutOfServiceElevator(node);
      roundedRect(ctx, x - 11, y - 11, 22, 22, 4);
      ctx.fillStyle = broken ? C.elevatorDisabled : C.elevator;
      ctx.fill();
      drawElevatorGlyph(ctx, x, y);
      if (broken) {
        ctx.strokeStyle = C.outOfService;
        ctx.lineWidth = 3;
        roundedRect(ctx, x - 13, y - 13, 26, 26, 5);
        ctx.stroke();
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x - 13, y - 13);
        ctx.lineTo(x + 13, y + 13);
        ctx.moveTo(x + 13, y - 13);
        ctx.lineTo(x - 13, y + 13);
        ctx.stroke();
      }
      return;
    }
    case 'entrance': {
      roundedRect(ctx, x - 11, y - 11, 22, 22, 11);
      ctx.fillStyle = node.is_accessible === false ? C.inaccessible : C.entrance;
      ctx.fill();
      drawGlyphText(ctx, 'IN', x, y);
      return;
    }
    case 'restroom': {
      ctx.fillStyle = C.restroom;
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fill();
      drawGlyphText(ctx, 'WC', x, y);
      return;
    }
    default: {
      const accessible = node.is_accessible !== false;
      ctx.fillStyle = accessible ? C.room : C.inaccessibleRoomFill;
      ctx.strokeStyle = accessible ? C.roomStroke : C.inaccessible;
      ctx.lineWidth = 2.5;
      if (!accessible) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
};

const labelText = (node) => (isOutOfServiceElevator(node) ? `${node.name} - OUT OF SERVICE` : node.name);

/** Lower draws first and wins a contested spot. */
const labelPriority = (node, { startNodeId, targetNodeId, routeNodeIds }) => {
  if (node.id === targetNodeId) return 0;
  if (node.id === startNodeId) return 1;
  if (routeNodeIds.has(node.id)) return 2;
  if (node.type !== 'room') return 3;
  return 4;
};

/**
 * Names places without overlapping labels: the destination, start and places
 * on the route first, then landmarks (elevators, stairs, entrances,
 * restrooms), then rooms. Labels with no free spot are left out until the
 * visitor zooms in (labels shrink in map units as the map is enlarged).
 */
const drawLabels = (ctx, nodes, {
  width, height, startNodeId, targetNodeId, routeNodeIds, m,
}) => {
  const fontSize = LABEL_FONT_SIZE * m;
  ctx.font = `600 ${fontSize}px ${LABEL_FONT_FAMILY}`;
  const byId = new Map();
  const labels = nodes
    .filter((node) => LABELLED_TYPES.has(node.type) && labelText(node))
    .map((node) => {
      byId.set(node.id, node);
      const isTarget = node.id === targetNodeId;
      return {
        id: node.id,
        x: node.x,
        y: node.y,
        width: ctx.measureText(labelText(node)).width,
        height: fontSize * 1.15,
        // Clear of the symbol; above a destination, clear of its pin too.
        gap: 16 * m,
        priority: labelPriority(node, { startNodeId, targetNodeId, routeNodeIds }),
        always: isTarget || node.id === startNodeId,
        preferred: 'below',
      };
    });
  // Markers labels must not cover (symbols are at most ~26 units across at 1:1).
  const obstacles = nodes
    .filter((node) => node.type !== 'corridor')
    .map((node) => ({
      id: node.id, left: node.x - 12 * m, top: node.y - 12 * m, right: node.x + 12 * m, bottom: node.y + 12 * m,
    }));
  const target = nodes.find((node) => node.id === targetNodeId);
  if (target) {
    obstacles.push({
      id: target.id, left: target.x - 13 * m, top: target.y - 36 * m, right: target.x + 13 * m, bottom: target.y,
    });
  }
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4 * m;
  placeLabels(labels, { width, height, margin: 6 * m }, obstacles).forEach((place) => {
    const node = byId.get(place.id);
    const text = labelText(node);
    // The destination pin rises above its node: a label placed above moves up past it.
    const y = place.baseline === 'bottom' && node.id === targetNodeId ? place.y - 22 * m : place.y;
    ctx.textAlign = place.align;
    ctx.textBaseline = place.baseline;
    ctx.strokeStyle = C.labelHalo;
    ctx.strokeText(text, place.x, y);
    ctx.fillStyle = isOutOfServiceElevator(node) ? C.outOfService : C.label;
    ctx.fillText(text, place.x, y);
  });
};

/** Start marker (ring) or destination marker (pin). Exported for the legend. */
export const drawEndpointMarker = (ctx, node, kind) => {
  const { x, y } = node;
  ctx.setLineDash([]);
  if (kind === 'start') {
    ctx.lineWidth = 4;
    ctx.strokeStyle = C.routeHalo;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = C.start;
    ctx.stroke();
    ctx.fillStyle = C.start;
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // Destination pin: tip rests on the node.
  ctx.fillStyle = C.target;
  ctx.strokeStyle = C.routeHalo;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - 4, y - 8, x - 12, y - 14, x - 12, y - 22);
  ctx.arc(x, y - 22, 12, Math.PI, 0);
  ctx.bezierCurveTo(x + 12, y - 14, x + 4, y - 8, x, y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = C.routeHalo;
  ctx.beginPath();
  ctx.arc(x, y - 22, 4.5, 0, Math.PI * 2);
  ctx.fill();
};

/** Navigation mode: the current step drawn over the route, in a strong colour. */
const STEP_COLOR = '#b45309';
const drawActiveStep = (ctx, segments, m = 1) => {
  if (!segments?.length) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  [['#ffffff', 16], [STEP_COLOR, 9]].forEach(([color, lineWidth]) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth * m;
    ctx.beginPath();
    segments.forEach(([a, b]) => {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    });
    ctx.stroke();
  });
};

/** Navigation mode: where the current step starts ("you are here"). */
const drawPosition = (ctx, point, m = 1) => {
  if (!point) return;
  atScale(ctx, point.x, point.y, m, () => {
    ctx.fillStyle = 'rgba(29, 78, 216, 0.18)';
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fill();
  });
};

/**
 * Draws a complete floor.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ width, height, nodes, edges, routeSegments, startNodeId, targetNodeId, image, imageOpacity?,
 *           activeSegments?, position?, symbolScale? }} scene - activeSegments/position: navigation mode;
 *   symbolScale: size of symbols, labels and lines relative to their 1:1 design (default 1)
 */
export const drawFloor = (ctx, scene) => {
  const {
    width, height, nodes, edges, routeSegments, startNodeId, targetNodeId, image, imageOpacity = 1,
    activeSegments = [], position = null, symbolScale = 1,
  } = scene;
  const m = symbolScale > 0 ? symbolScale : 1;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const routeNodeIds = new Set(routeSegments.flatMap(([a, b]) => [a.id, b.id]));

  drawBackground(ctx, width, height, image, imageOpacity);
  drawEdges(ctx, edges, nodeById, m);
  drawRoute(ctx, routeSegments, m);
  drawActiveStep(ctx, activeSegments, m);
  nodes.forEach((node) => {
    if (m === 1) drawNodeSymbol(ctx, node);
    else atScale(ctx, node.x, node.y, m, () => drawNodeSymbol(ctx, { ...node, x: 0, y: 0 }));
  });
  drawLabels(ctx, nodes, {
    width, height, startNodeId, targetNodeId, routeNodeIds, m,
  });

  const start = nodeById.get(startNodeId);
  const target = nodeById.get(targetNodeId);
  if (start) atScale(ctx, start.x, start.y, m, () => drawEndpointMarker(ctx, { x: 0, y: 0 }, 'start'));
  if (target) atScale(ctx, target.x, target.y, m, () => drawEndpointMarker(ctx, { x: 0, y: 0 }, 'target'));
  drawPosition(ctx, position, m);
};
