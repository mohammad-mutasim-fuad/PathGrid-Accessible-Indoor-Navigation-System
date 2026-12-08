import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';
import { Maximize, Minus, Plus } from 'lucide-react';
import { drawFloor, getRenderScale, isOutOfServiceElevator } from './mapRenderer';
import { getPathSegmentsForFloor } from '../services/routeUtils';
import useFloorPlanImage from '../hooks/useFloorPlanImage';
import { symbolScaleForZoom, zoomLimits } from '../services/mapViewport';

export const ZoomButton = ({ label, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="flex h-12 w-12 items-center justify-center text-slate-800 transition hover:bg-slate-100 focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-blue-700 active:bg-slate-200"
  >
    {children}
  </button>
);

/**
 * Pannable, pinch-zoomable canvas rendering one floor of the building.
 *
 * @param {object} props
 * @param {number} props.floor - floor number being displayed
 * @param {object[]} props.nodes - nodes on this floor
 * @param {object[]} props.edges - edges between nodes on this floor
 * @param {object[]} [props.routePath] - full multi-floor path from findShortestPath()
 * @param {string} [props.startNodeId]
 * @param {string} [props.targetNodeId]
 * @param {number} props.width - logical map width (node coordinate space)
 * @param {number} props.height - logical map height
 * @param {string} [props.floorPlanImageUrl] - optional blueprint drawn beneath the graph
 * @param {string} [props.buildingId] - on a campus, the building being shown
 * @param {{ x: number, y: number }|null} [props.focusPoint] - navigation mode: centre and zoom here
 * @param {Array<[object, object]>} [props.activeSegments] - navigation mode: the current step
 */
export default function MapCanvas({
  floor,
  nodes,
  edges,
  routePath = [],
  startNodeId = null,
  targetNodeId = null,
  width,
  height,
  floorPlanImageUrl = '',
  buildingId,
  focusPoint = null,
  activeSegments = [],
}) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const transformRef = useRef(null);
  const image = useFloorPlanImage(floorPlanImageUrl);
  // Size of the view (zoom limits) and the zoom-dependent symbol size.
  const [view, setView] = useState({ width: 0, height: 0 });
  const [symbolScale, setSymbolScale] = useState(1);
  const limits = useMemo(() => zoomLimits(view.width, view.height, width, height), [view, width, height]);
  const handleTransformed = useCallback((_ref, state) => {
    const next = symbolScaleForZoom(state?.scale);
    setSymbolScale((current) => (current === next ? current : next));
  }, []);

  const routeSegments = useMemo(
    () => getPathSegmentsForFloor(routePath, floor, buildingId),
    [routePath, floor, buildingId],
  );

  // Draw whenever the scene changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (!ctx) return;
    const scale = getRenderScale(width, height);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawFloor(ctx, {
      width, height, nodes, edges, routeSegments, startNodeId, targetNodeId, image, activeSegments, position: focusPoint, symbolScale,
    });
  }, [width, height, nodes, edges, routeSegments, startNodeId, targetNodeId, image, activeSegments, focusPoint, symbolScale]);

  // Navigation mode: centre the current step and zoom in a little. On narrow
  // screens the navigation panel covers the lower half of the map, so the
  // step is centred in the visible part above it.
  const focusRef = useRef({ point: focusPoint, segments: activeSegments });
  focusRef.current = { point: focusPoint, segments: activeSegments };
  const showFocus = useCallback((animationTime = 250) => {
    const { point, segments } = focusRef.current;
    const container = containerRef.current;
    const api = transformRef.current;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !container || !api?.setTransform) return false;
    const viewW = container.clientWidth || 1;
    const viewH = container.clientHeight || 1;
    const narrow = typeof window.matchMedia === 'function' && !window.matchMedia('(min-width: 768px)').matches;
    // Visible map: on phones the navigation panel covers the lower ~45%.
    const visibleH = narrow ? viewH * 0.55 : viewH;
    // Fit the whole step (start point and its path), with a margin.
    const xs = [point.x, ...(segments ?? []).flatMap(([a, b]) => [a.x, b.x])];
    const ys = [point.y, ...(segments ?? []).flatMap(([a, b]) => [a.y, b.y])];
    const margin = 80;
    const boxW = Math.max(...xs) - Math.min(...xs) + margin * 2;
    const boxH = Math.max(...ys) - Math.min(...ys) + margin * 2;
    const fitFloor = Math.min(viewW / width, viewH / height);
    const { maxScale } = zoomLimits(viewW, viewH, width, height);
    const scale = Math.min(maxScale, fitFloor * 4, Math.max(fitFloor, Math.min(viewW / boxW, visibleH / boxH)));
    const centreX = (Math.max(...xs) + Math.min(...xs)) / 2;
    const centreY = (Math.max(...ys) + Math.min(...ys)) / 2;
    // Jump instead of gliding when the visitor asked the system for less motion.
    const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    api.setTransform(viewW / 2 - centreX * scale, visibleH / 2 - centreY * scale, scale, reduceMotion ? 0 : animationTime);
    return true;
  }, [width, height]);

  // Fit the whole floor into view on floor change and when the viewport
  // resizes; while navigating, keep the current step in view instead.
  useEffect(() => {
    const container = containerRef.current;
    const measure = () => {
      if (!container) return;
      const next = { width: container.clientWidth, height: container.clientHeight };
      setView((current) => (current.width === next.width && current.height === next.height ? current : next));
    };
    const fit = () => {
      measure();
      if (!showFocus(150)) transformRef.current?.fitToView?.({ animationTime: 150 });
    };
    fit();
    if (!container || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => fit());
    observer.observe(container);
    return () => observer.disconnect();
  }, [floor, width, height, showFocus]);

  // The first fit can happen before the view was measured (zoom limits not
  // yet widened for a large plan): fit again once the limits change. Child
  // effects run first, so the zoom library already has the new limits.
  useEffect(() => {
    if (!showFocus(0)) transformRef.current?.fitToView?.({ animationTime: 0 });
  }, [limits.minScale, limits.maxScale, showFocus]);

  // Each new step: move to it.
  const focusX = focusPoint?.x;
  const focusY = focusPoint?.y;
  useEffect(() => {
    showFocus();
  }, [focusX, focusY, showFocus]);

  const outOfServiceCount = nodes.filter(isOutOfServiceElevator).length;
  const ariaLabel = [
    `Map of floor ${floor}.`,
    routeSegments.length > 0 ? 'Your route is highlighted in blue.' : 'No route shown on this floor.',
    outOfServiceCount > 0
      ? `${outOfServiceCount} elevator${outOfServiceCount > 1 ? 's are' : ' is'} out of service on this floor.`
      : '',
    'Step-by-step directions are listed in the route panel.',
  ].filter(Boolean).join(' ');

  return (
    <div ref={containerRef} className="absolute inset-0 touch-none bg-slate-200">
      <TransformWrapper
        ref={transformRef}
        minScale={limits.minScale}
        maxScale={limits.maxScale}
        centerOnInit
        centerZoomedOut
        limitToBounds
        doubleClick={{ mode: 'zoomIn', step: 0.7 }}
        wheel={{ step: 0.15 }}
        onInit={(ref) => ref.fitToView?.({ animationTime: 0 })}
        onTransform={handleTransformed}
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
                style={{ width: `${width}px`, height: `${height}px`, display: 'block' }}
                className="rounded-lg shadow-md"
              />
            </TransformComponent>

            <div className="absolute left-3 top-3 z-10 flex flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-lg">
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
