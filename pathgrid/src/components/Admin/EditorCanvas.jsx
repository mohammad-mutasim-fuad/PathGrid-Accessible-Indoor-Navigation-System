import {
  useEffect, useMemo, useRef, useState,
} from 'react';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import { Maximize, Minus, Plus } from 'lucide-react';
import { drawFloor, getRenderScale } from '../mapRenderer';
import { ZoomButton } from '../MapCanvas';
import useFloorPlanImage from '../../hooks/useFloorPlanImage';
import { zoomLimits } from '../../services/mapViewport';

const DRAG_THRESHOLD_PX = 5;
const NODE_HIT_PX = 16;
const EDGE_HIT_PX = 8;
const SELECTION_COLOR = '#f59e0b';
const CONNECT_COLOR = '#7c3aed';

/** Distance from point p to segment ab. */
const distanceToSegment = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** Finds the node or edge under a logical point, honouring zoom level. */
export const hitTest = (point, nodes, edges, scale) => {
  const nodeRadius = Math.max(10, NODE_HIT_PX / scale);
  let bestNode = null;
  let bestDistance = Infinity;
  nodes.forEach((node) => {
    const distance = Math.hypot(node.x - point.x, node.y - point.y);
    if (distance <= nodeRadius && distance < bestDistance) {
      bestNode = node;
      bestDistance = distance;
    }
  });
  if (bestNode) return { nodeId: bestNode.id, edge: null };

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edgeRadius = Math.max(6, EDGE_HIT_PX / scale);
  const edge = edges.find((candidate) => {
    const a = nodeById.get(candidate.source);
    const b = nodeById.get(candidate.target);
    return a && b && distanceToSegment(point, a, b) <= edgeRadius;
  });
  return { nodeId: null, edge: edge ?? null };
};

const MEASURE_COLOR = '#db2777';

/**
 * Dashed line with end markers for the measure/calibrate tool. Sized
 * relative to the map so it stays visible on large (zoomed-out) plans.
 */
const drawMeasurement = (ctx, points, mapSize) => {
  if (!points || points.length === 0) return;
  const unit = Math.max(1, mapSize / 1000);
  ctx.save();
  ctx.strokeStyle = MEASURE_COLOR;
  ctx.fillStyle = MEASURE_COLOR;
  ctx.lineWidth = 3 * unit;
  if (points.length === 2) {
    ctx.setLineDash([10 * unit, 6 * unit]);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[1].x, points[1].y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  points.forEach((point) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 6 * unit, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
};

const DRAFT_COLOR = '#0d9488';

/** Scan preview (not yet part of the floor): teal dashed edges and dots. */
const drawDraft = (ctx, draft, mapSize) => {
  if (!draft || draft.nodes.length === 0) return;
  const unit = Math.max(1, mapSize / 1000);
  const nodeById = new Map(draft.nodes.map((node) => [node.id, node]));
  ctx.save();
  ctx.strokeStyle = DRAFT_COLOR;
  ctx.fillStyle = DRAFT_COLOR;
  ctx.lineWidth = 4 * unit;
  ctx.lineCap = 'round';
  ctx.setLineDash([8 * unit, 6 * unit]);
  ctx.beginPath();
  draft.edges.forEach((edge) => {
    const a = nodeById.get(edge.source);
    const b = nodeById.get(edge.target);
    if (!a || !b) return;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
  draft.nodes.forEach((node) => {
    ctx.beginPath();
    if (node.type === 'room' || node.type === 'entrance') {
      // Rooms and entrances: larger outlined squares so they stand out from path points.
      const size = 18 * unit;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(node.x - size / 2, node.y - size / 2, size, size);
      ctx.lineWidth = 3 * unit;
      ctx.strokeRect(node.x - size / 2, node.y - size / 2, size, size);
      ctx.fillStyle = DRAFT_COLOR;
    } else {
      ctx.arc(node.x, node.y, 6 * unit, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.restore();
};

/** Colour of the faint other-floor underlay (floor alignment). */
const GHOST_COLOR = '#7c3aed';

/**
 * Another floor drawn faintly underneath (floor alignment): its paths and
 * points, moved by (dx, dy) into this floor's coordinates; stairs and lifts
 * are marked so they can be lined up with this floor's.
 */
const drawGhost = (ctx, ghost) => {
  if (!ghost) return;
  const { nodes = [], edges = [], dx = 0, dy = 0 } = ghost;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  ctx.save();
  ctx.translate(dx, dy);
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = GHOST_COLOR;
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 6]);
  edges.forEach((edge) => {
    const a = byId.get(edge.source);
    const b = byId.get(edge.target);
    if (!a || !b) return;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  nodes.forEach((node) => {
    const vertical = node.type === 'stairs' || node.type === 'elevator';
    ctx.beginPath();
    ctx.arc(node.x, node.y, vertical ? 14 : 6, 0, Math.PI * 2);
    ctx.lineWidth = vertical ? 4 : 2;
    ctx.stroke();
  });
  ctx.restore();
};

const drawSelectionOverlay = (ctx, { nodes, selection, connectSourceId }) => {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  if (selection?.kind === 'edge') {
    const a = nodeById.get(selection.source);
    const b = nodeById.get(selection.target);
    if (a && b) {
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = SELECTION_COLOR;
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  const ring = (node, color, dashed) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.arc(node.x, node.y, 19, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  if (selection?.kind === 'node' && nodeById.has(selection.id)) ring(nodeById.get(selection.id), SELECTION_COLOR, false);
  if (connectSourceId && nodeById.has(connectSourceId)) ring(nodeById.get(connectSourceId), CONNECT_COLOR, true);
};

/**
 * Canvas for the topology editor. Reports clicks in logical map coordinates
 * together with whatever node/edge was hit; panning drags are ignored.
 *
 * @param {object} props
 * @param {object[]} props.nodes
 * @param {object[]} props.edges
 * @param {number} props.width
 * @param {number} props.height
 * @param {string} [props.floorPlanImageUrl] - resolved image source (see useFloorPlanSource)
 * @param {number} [props.planOpacity] - 0..1, how strongly the plan shows under the graph
 * @param {{x, y}[]} [props.measurement] - 0-2 points of the measure tool
 * @param {{nodes, edges}|null} [props.draft] - scan preview drawn on top
 * @param {{nodes, edges, dx, dy}|null} [props.ghost] - another floor drawn faintly underneath
 * @param {{kind:'node',id}|{kind:'edge',source,target}|null} props.selection
 * @param {string|null} props.connectSourceId
 * @param {string} props.cursor - CSS cursor for the active tool
 * @param {(hit: {x, y, nodeId, edge}) => void} props.onCanvasClick
 * @param {string} props.ariaLabel
 */
export default function EditorCanvas({
  nodes, edges, width, height, floorPlanImageUrl = '', planOpacity = 1, measurement = null, draft = null, ghost = null, selection, connectSourceId,
  cursor = 'default', onCanvasClick, ariaLabel,
}) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const transformRef = useRef(null);
  const pointerDownRef = useRef(null);
  const image = useFloorPlanImage(floorPlanImageUrl);
  // Zoom limits that always let a large plan fit the editor.
  const [view, setView] = useState({ width: 0, height: 0 });
  const limits = useMemo(() => zoomLimits(view.width, view.height, width, height, { maxZoom: 8 }), [view, width, height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (!ctx) return;
    const scale = getRenderScale(width, height);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawFloor(ctx, {
      width, height, nodes, edges, routeSegments: [], startNodeId: null, targetNodeId: null, image, imageOpacity: planOpacity,
    });
    drawGhost(ctx, ghost);
    drawSelectionOverlay(ctx, { nodes, selection, connectSourceId });
    drawDraft(ctx, draft, Math.max(width, height));
    drawMeasurement(ctx, measurement, Math.max(width, height));
  }, [width, height, nodes, edges, image, planOpacity, measurement, draft, ghost, selection, connectSourceId]);

  useEffect(() => {
    const container = containerRef.current;
    const fit = () => {
      if (container) {
        const next = { width: container.clientWidth, height: container.clientHeight };
        setView((current) => (current.width === next.width && current.height === next.height ? current : next));
      }
      transformRef.current?.fitToView?.({ animationTime: 0 });
    };
    fit();
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => fit());
    observer.observe(container);
    return () => observer.disconnect();
  }, [width, height]);

  // Fit again once the limits are widened for the measured view.
  useEffect(() => {
    transformRef.current?.fitToView?.({ animationTime: 0 });
  }, [limits.minScale, limits.maxScale]);

  const handlePointerDown = (event) => {
    pointerDownRef.current = { x: event.clientX, y: event.clientY };
  };

  const handleClick = (event) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_THRESHOLD_PX) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const scale = rect.width / width;
    const point = {
      x: ((event.clientX - rect.left) / rect.width) * width,
      y: ((event.clientY - rect.top) / rect.height) * height,
    };
    onCanvasClick({ ...point, ...hitTest(point, nodes, edges, scale) });
  };

  return (
    <div ref={containerRef} className="relative h-full w-full touch-none overflow-hidden rounded-xl border border-slate-300 bg-slate-200">
      <TransformWrapper
        ref={transformRef}
        minScale={limits.minScale}
        maxScale={limits.maxScale}
        centerOnInit
        centerZoomedOut
        limitToBounds
        doubleClick={{ disabled: true }}
        wheel={{ step: 0.15 }}
        onInit={(ref) => ref.fitToView?.({ animationTime: 0 })}
      >
        {({ zoomIn, zoomOut, fitToView }) => (
          <>
            <TransformComponent
              wrapperStyle={{ width: '100%', height: '100%' }}
              contentStyle={{ width: `${width}px`, height: `${height}px` }}
            >
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={ariaLabel}
                onPointerDown={handlePointerDown}
                onClick={handleClick}
                style={{
                  width: `${width}px`, height: `${height}px`, display: 'block', cursor,
                }}
                className="bg-white shadow-md"
              />
            </TransformComponent>
            <div className="absolute right-3 top-3 z-10 flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-lg">
              <ZoomButton label="Zoom in" onClick={() => zoomIn(0.4)}>
                <Plus aria-hidden="true" className="h-5 w-5" />
              </ZoomButton>
              <div className="h-px bg-slate-200" />
              <ZoomButton label="Zoom out" onClick={() => zoomOut(0.4)}>
                <Minus aria-hidden="true" className="h-5 w-5" />
              </ZoomButton>
              <div className="h-px bg-slate-200" />
              <ZoomButton label="Fit floor to screen" onClick={() => fitToView?.({ animationTime: 200 })}>
                <Maximize aria-hidden="true" className="h-5 w-5" />
              </ZoomButton>
            </div>
          </>
        )}
      </TransformWrapper>
    </div>
  );
}
