/**
 * Pure helpers that adapt graph/route data for the public navigation UI.
 * Kept separate from React components so the logic is unit-testable.
 */
import { categoryLabel, placeDisplayName } from './roomCategories';

/** Node types a visitor can pick as a start point or destination. */
export const SELECTABLE_NODE_TYPES = Object.freeze(['entrance', 'room', 'restroom']);

const DEFAULT_CANVAS_PADDING = 60;

/**
 * Locations for the Start/Destination selectors, sorted by floor then name.
 * @param {{nodes: object[]}} graph - merged building graph (nodes carry `floor`)
 */
export const getSelectableLocations = (graph) => {
  if (!graph || !Array.isArray(graph.nodes)) return [];
  return graph.nodes
    // Places an admin marked hidden (storage, plant rooms) stay routable but unlisted.
    .filter((node) => SELECTABLE_NODE_TYPES.includes(node.type) && node.hidden !== true)
    .map((node) => ({
      id: node.id,
      name: node.name ?? node.id,
      label: placeDisplayName(node),
      floor: node.floor,
      type: node.type,
      category: node.category ?? null,
      roomNumber: node.room_number ?? null,
      // Search fields (step 8).
      categoryLabel: categoryLabel(node.category) || null,
      department: node.department ?? null,
      keywords: Array.isArray(node.keywords) ? node.keywords : [],
      isAccessible: node.is_accessible !== false,
      // Campus graphs only (see campusGraph.js).
      ...(node.building_id ? { buildingId: node.building_id, buildingName: node.building_name ?? node.building_id } : {}),
    }))
    .sort((a, b) => (a.buildingName ?? '').localeCompare(b.buildingName ?? '')
      || (a.floor - b.floor) || a.label.localeCompare(b.label));
};

/**
 * Groups locations by floor (and by building on a campus):
 * [{ floor, buildingId?, label: "Floor 2" | "Library · Floor 2", locations }].
 */
export const groupLocationsByFloor = (locations) => {
  const groups = new Map();
  locations.forEach((location) => {
    const key = JSON.stringify([location.buildingName ?? '', location.floor]);
    if (!groups.has(key)) {
      groups.set(key, {
        floor: location.floor,
        ...(location.buildingId ? { buildingId: location.buildingId, buildingName: location.buildingName } : {}),
        label: location.buildingName ? `${location.buildingName} · Floor ${location.floor}` : `Floor ${location.floor}`,
        locations: [],
      });
    }
    groups.get(key).locations.push(location);
  });
  return [...groups.values()]
    .sort((a, b) => (a.buildingName ?? '').localeCompare(b.buildingName ?? '') || a.floor - b.floor);
};

/**
 * Adds the QR-code start node to the selectable locations when it exists but
 * is not normally selectable (e.g. a QR code mounted at an elevator or
 * staircase), so it can be shown and used as the start point.
 *
 * @param {{id, name, floor, type, isAccessible}[]} locations - from getSelectableLocations()
 * @param {{ nodes: object[] } | null} graph
 * @param {string|null} startNodeId
 */
export const withQrStartLocation = (locations, graph, startNodeId) => {
  if (!startNodeId || locations.some((location) => location.id === startNodeId)) return locations;
  const node = (graph?.nodes ?? []).find((candidate) => candidate.id === startNodeId);
  if (!node) return locations;
  return [
    ...locations,
    {
      id: node.id,
      name: node.name ?? node.id,
      label: placeDisplayName(node),
      floor: node.floor,
      type: node.type,
      category: node.category ?? null,
      roomNumber: node.room_number ?? null,
      isAccessible: node.is_accessible !== false,
    },
  ].sort((a, b) => (a.floor - b.floor) || (a.label ?? a.name).localeCompare(b.label ?? b.name));
};

/**
 * Reads QR-code query parameters (PRD 5.1), e.g.
 * `?building=ENG_MAIN&floor=2&start=N201`. Accepts both `start` and the PRD's
 * `startNode` spelling. A floor that is not a whole number (e.g. "2abc") is
 * ignored rather than partially parsed.
 * @param {string | URLSearchParams} search
 * Destination links use `to` (or `destination`): `?building=LIB&to=LIB_R1`.
 * @returns {{ buildingId: string|null, floor: number|null, startNodeId: string|null, targetNodeId: string|null }}
 */
export const parseQrParams = (search) => {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(search ?? '');
  const clean = (value) => {
    const trimmed = (value ?? '').trim();
    return trimmed === '' ? null : trimmed;
  };
  const floorText = clean(params.get('floor'));
  const floorValue = floorText !== null && /^-?\d{1,4}$/.test(floorText) ? Number(floorText) : null;
  return {
    buildingId: clean(params.get('building')),
    floor: floorValue,
    startNodeId: clean(params.get('start')) ?? clean(params.get('startNode')),
    targetNodeId: clean(params.get('to')) ?? clean(params.get('destination')),
  };
};

/**
 * Public map URL, e.g. https://site/?building=LIB&floor=1&start=N100&to=R7.
 * Used for QR codes ("you are here" via start, "directions to" via to) and
 * for sharing directions. Only the given parts are added.
 */
export const buildMapUrl = ({
  origin, basePath = '', buildingId, floor, start, to,
}) => {
  if (!origin) throw new TypeError('origin is required.');
  if (!buildingId) throw new TypeError('buildingId is required.');
  const url = new URL(`${String(basePath).replace(/\/+$/, '')}/`, origin);
  url.searchParams.set('building', buildingId);
  if (Number.isInteger(floor)) url.searchParams.set('floor', String(floor));
  if (start) url.searchParams.set('start', start);
  if (to) url.searchParams.set('to', to);
  return url.toString();
};

/** Fast id -> node lookup. */
export const indexNodes = (graph) => new Map((graph?.nodes ?? []).map((node) => [node.id, node]));

/** True when `node` is in `buildingId` (always true when no building is given). */
const inBuilding = (node, buildingId) => buildingId === undefined || buildingId === null || node.building_id === buildingId;

/**
 * Floors visited by a route, in travel order, without repeats in a row.
 * On a campus, pass `buildingId` to list only that building's floors.
 */
export const getRouteFloors = (path, buildingId) => {
  const floors = [];
  (path ?? []).filter((node) => inBuilding(node, buildingId)).forEach((node) => {
    if (floors[floors.length - 1] !== node.floor) floors.push(node.floor);
  });
  return floors;
};

/**
 * The floor the route continues on after `activeFloor`, or null when the
 * route ends on (or never visits) the active floor. Used for the PRD 4.2
 * "Switch to Floor X" prompt.
 */
export const getNextRouteFloor = (path, activeFloor) => {
  const floors = getRouteFloors(path);
  const index = floors.lastIndexOf(activeFloor);
  if (index === -1 || index === floors.length - 1) return null;
  return floors[index + 1];
};

/** Levels ({ buildingId, floor }) visited by a route, in order, without repeats in a row. */
export const getRouteLevels = (path) => {
  const levels = [];
  (path ?? []).forEach((node) => {
    const last = levels[levels.length - 1];
    const buildingId = node.building_id ?? null;
    if (!last || last.buildingId !== buildingId || last.floor !== node.floor) {
      levels.push({ buildingId, floor: node.floor, buildingName: node.building_name ?? null });
    }
  });
  return levels;
};

/**
 * The level the route continues on after the one being viewed, or null when
 * the route ends there or never visits it. Generalises getNextRouteFloor to
 * campus routes that change building.
 */
export const getNextRouteLevel = (path, buildingId, floor) => {
  const levels = getRouteLevels(path);
  let index = -1;
  levels.forEach((level, i) => {
    if (level.buildingId === (buildingId ?? null) && level.floor === floor) index = i;
  });
  if (index === -1 || index === levels.length - 1) return null;
  return levels[index + 1];
};

/** Consecutive path node pairs that both lie on `floor` (of `buildingId` on a campus). */
export const getPathSegmentsForFloor = (path, floor, buildingId) => {
  const segments = [];
  for (let i = 0; i < (path?.length ?? 0) - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    if (a.floor === floor && b.floor === floor && inBuilding(a, buildingId) && inBuilding(b, buildingId)) {
      segments.push([a, b]);
    }
  }
  return segments;
};

/** Nodes and edges that belong to a single floor (of `buildingId` on a campus). */
export const getFloorGraph = (graph, floor, buildingId) => {
  const nodes = (graph?.nodes ?? []).filter((node) => node.floor === floor && inBuilding(node, buildingId));
  const ids = new Set(nodes.map((node) => node.id));
  const edges = (graph?.edges ?? []).filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  return { nodes, edges };
};

/**
 * Logical canvas size. Prefers building metadata (canvas_width/height) and
 * otherwise fits all node coordinates with padding.
 */
export const getCanvasSize = (building, nodes, { minWidth = 0, minHeight = 0 } = {}) => {
  if (Number.isFinite(building?.canvas_width) && Number.isFinite(building?.canvas_height)) {
    return { width: building.canvas_width, height: building.canvas_height };
  }
  const xs = (nodes ?? []).map((node) => node.x);
  const ys = (nodes ?? []).map((node) => node.y);
  if (xs.length === 0) return { width: Math.max(1000, minWidth), height: Math.max(600, minHeight) };
  // Editors pass a minimum so the drawing area does not shrink around the first points.
  return {
    width: Math.max(minWidth, Math.ceil(Math.max(...xs) + DEFAULT_CANVAS_PADDING)),
    height: Math.max(minHeight, Math.ceil(Math.max(...ys) + DEFAULT_CANVAS_PADDING)),
  };
};

/** Minimum drawing area of the admin editors when no canvas size is stored. */
export const EDITOR_MIN_CANVAS = Object.freeze({ minWidth: 1000, minHeight: 600 });

/** "42 m" style label; weights are metres in PathGrid data. */
export const formatDistance = (distance) => {
  if (!Number.isFinite(distance)) return '—';
  return `${Math.round(distance)} m`;
};

/** Identity of a route, used to detect when a facility change altered it. */
export const routeSignature = (result) =>
  (result?.found ? result.path.map((node) => node.id).join('>') : '');

/**
 * User-facing explanation for a failed route.
 */
export const describeRouteFailure = (result, { isWheelchairMode, startNode, targetNode }) => {
  if (!result || result.found) return '';
  const startName = startNode?.name ?? 'the start point';
  const targetName = targetNode?.name ?? 'the destination';

  if (isWheelchairMode && targetNode?.is_accessible === false) {
    return `${targetName} is not step-free accessible.`;
  }
  if (isWheelchairMode && startNode?.is_accessible === false) {
    return `${startName} is not step-free accessible. Choose a different start point.`;
  }
  if (isWheelchairMode) {
    return `No step-free route from ${startName} to ${targetName} right now. `
      + 'An elevator or corridor on the way may be out of service.';
  }
  return `No route from ${startName} to ${targetName} right now. Part of the route may be closed.`;
};
