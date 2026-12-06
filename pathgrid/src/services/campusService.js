/**
 * Campus model (roadmap step 6a): a campus groups buildings and lists the
 * connections between them, e.g.
 *
 *   Engineering · Main Entrance  <->  Library · East Door, 120 m, step-free
 *
 * Stored as one Firestore document campuses/{campus_id}:
 *   { campus_id, campus_name, building_ids: string[],
 *     connections: [{ id, from: { building_id, node_id }, to: {...},
 *                     distance_m, is_accessible, description?, out_of_service? }],
 *     isMapUpdated, last_updated_timestamp }
 *
 * Optional outdoor site map (step 6b), on the same document:
 *   site_topology: { nodes, edges }  path points (type 'corridor') and building
 *       doors (type 'entrance' with building_id + node_id of that building's
 *       entrance node); edge weights in metres
 *   site_plan_image_url: pointer to site_plans/{campus_id} (see floorPlanService)
 *   site_canvas_width / site_canvas_height / site_units_per_meter
 *
 * Pure helpers: no React, no Firebase.
 */
import { validateTopology } from './graphBuilder';

/** Pseudo building id of the outdoor site map in campus routing graphs. */
export const SITE_ID = '__site__';
export const SITE_FIELDS = Object.freeze([
  'site_topology', 'site_plan_image_url', 'site_canvas_width', 'site_canvas_height', 'site_units_per_meter',
]);
/** Site node types: path points and building doors. */
export const SITE_NODE_TYPES = Object.freeze(['corridor', 'entrance']);

/** A site node that stands for a building's entrance. */
export const isBuildingDoor = (node) => node?.type === 'entrance' && Boolean(node.building_id);

export const emptySiteTopology = () => ({ nodes: [], edges: [] });

export const CAMPUS_ID_PATTERN = /^[A-Z0-9][A-Z0-9_]{0,59}$/;
export const MAX_CONNECTION_METERS = 10000;
export const MAX_CAMPUS_BUILDINGS = 200;
export const MAX_CONNECTIONS = 1000;

/** "Main Campus (North)" -> "MAIN_CAMPUS_NORTH" */
export const makeCampusId = (name) => String(name ?? '')
  .normalize('NFKD')
  .replace(/[^\w\s-]/g, '')
  .trim()
  .toUpperCase()
  .replace(/[\s-]+/g, '_')
  .replace(/[^A-Z0-9_]/g, '')
  .replace(/^_+|_+$/g, '')
  .slice(0, 60);

export const emptyCampus = (name, buildingIds = []) => ({
  campus_id: makeCampusId(name),
  campus_name: String(name ?? '').trim(),
  building_ids: [...new Set(buildingIds)],
  connections: [],
});

/** Next free connection id ("C1", "C2", ...). */
export const nextConnectionId = (connections) => {
  const taken = new Set((connections ?? []).map((c) => c.id));
  let n = 1;
  while (taken.has(`C${n}`)) n += 1;
  return `C${n}`;
};

const endpointKey = (endpoint) => `${endpoint?.building_id}::${endpoint?.node_id}`;

/** Same pair of endpoints in either direction. */
const pairKey = (connection) => [endpointKey(connection.from), endpointKey(connection.to)].sort().join('<>');

/**
 * Node lookups per building for validation and labels:
 * buildingId -> Map(nodeId -> { node, floor })
 */
export const indexBuildingNodes = (floorsByBuilding) => {
  const result = new Map();
  Object.entries(floorsByBuilding ?? {}).forEach(([buildingId, floors]) => {
    const nodes = new Map();
    (floors ?? []).forEach((floor) => (floor.graph_topology?.nodes ?? [])
      .forEach((node) => nodes.set(node.id, { node, floor: floor.floor_number })));
    result.set(buildingId, nodes);
  });
  return result;
};

/**
 * Checks a campus before saving.
 *
 * @param {object} campus
 * @param {object} [context]
 * @param {object[]} [context.otherCampuses] - other campuses (a building belongs to one campus)
 * @param {Map} [context.nodesByBuilding] - from indexBuildingNodes(), for node checks
 * @param {Map<string,string>} [context.buildingNames] - id -> name, for messages
 * @returns {{ errors: string[], warnings: string[] }} errors block saving; warnings do not
 */
export const validateCampus = (campus, { otherCampuses = [], nodesByBuilding = null, buildingNames = new Map() } = {}) => {
  const errors = [];
  const warnings = [];
  const nameOf = (id) => buildingNames.get(id) ?? id;

  if (!CAMPUS_ID_PATTERN.test(campus?.campus_id ?? '')) {
    errors.push('The campus ID must use capital letters, digits and underscores (e.g. MAIN_CAMPUS).');
  }
  const name = typeof campus?.campus_name === 'string' ? campus.campus_name.trim() : '';
  if (!name) errors.push('Give the campus a name.');
  if (name.length > 200) errors.push('The campus name is too long (200 characters at most).');

  const buildingIds = Array.isArray(campus?.building_ids) ? campus.building_ids : [];
  if (new Set(buildingIds).size !== buildingIds.length) errors.push('A building is listed twice.');
  if (buildingIds.length > MAX_CAMPUS_BUILDINGS) errors.push(`A campus can have at most ${MAX_CAMPUS_BUILDINGS} buildings.`);
  const members = new Set(buildingIds);

  otherCampuses.filter((other) => other.campus_id !== campus?.campus_id).forEach((other) => {
    (other.building_ids ?? []).filter((id) => members.has(id)).forEach((id) => {
      errors.push(`${nameOf(id)} already belongs to ${other.campus_name ?? other.campus_id}. A building can be in one campus only.`);
    });
  });

  const connections = Array.isArray(campus?.connections) ? campus.connections : [];
  if (connections.length > MAX_CONNECTIONS) errors.push(`A campus can have at most ${MAX_CONNECTIONS} connections.`);
  const ids = new Set();
  const pairs = new Set();
  connections.forEach((connection, index) => {
    const label = `Connection ${index + 1}`;
    if (!connection?.id || ids.has(connection.id)) errors.push(`${label} needs a unique ID.`);
    ids.add(connection?.id);
    const ends = [connection?.from, connection?.to];
    if (ends.some((end) => !end?.building_id || !end?.node_id)) {
      errors.push(`${label}: choose a building and a place at both ends.`);
      return;
    }
    ends.forEach((end) => {
      if (!members.has(end.building_id)) {
        errors.push(`${label}: ${nameOf(end.building_id)} is not part of this campus.`);
      } else if (nodesByBuilding?.has(end.building_id) && !nodesByBuilding.get(end.building_id).has(end.node_id)) {
        warnings.push(`${label}: "${end.node_id}" no longer exists in ${nameOf(end.building_id)}. Routes ignore this connection until it is fixed.`);
      }
    });
    if (endpointKey(connection.from) === endpointKey(connection.to)) errors.push(`${label} connects a place to itself.`);
    const distance = connection.distance_m;
    if (!Number.isFinite(distance) || distance <= 0 || distance > MAX_CONNECTION_METERS) {
      errors.push(`${label}: the distance must be above 0 and at most ${MAX_CONNECTION_METERS} m.`);
    }
    const key = pairKey(connection);
    if (pairs.has(key)) errors.push(`${label} duplicates another connection between the same places.`);
    pairs.add(key);
  });

  if (campus?.site_topology) {
    const site = validateSite(campus, { nodesByBuilding, buildingNames });
    errors.push(...site.errors);
    warnings.push(...site.warnings);
  }

  return { errors, warnings };
};

/**
 * Checks the outdoor site map: valid graph, only path points and building
 * doors, doors pointing at member buildings (missing entrances and buildings
 * without any door are warnings).
 */
export function validateSite(campus, { nodesByBuilding = null, buildingNames = new Map() } = {}) {
  const errors = [];
  const warnings = [];
  const topology = campus?.site_topology;
  if (!topology) return { errors, warnings };
  const nameOf = (id) => buildingNames.get(id) ?? id;
  validateTopology(topology).errors.forEach((message) => errors.push(`Campus map: ${message}`));
  if (errors.length > 0) return { errors, warnings };

  const members = new Set(campus.building_ids ?? []);
  const withDoor = new Set();
  topology.nodes.forEach((node) => {
    const label = node.name ?? node.id;
    if (!SITE_NODE_TYPES.includes(node.type)) {
      errors.push(`Campus map: "${label}" must be a path point or a building door.`);
      return;
    }
    if (node.type !== 'entrance') return;
    if (!node.building_id || !node.node_id) {
      errors.push(`Campus map: the building door "${label}" needs a building and one of its entrances.`);
    } else if (!members.has(node.building_id)) {
      errors.push(`Campus map: "${label}" leads into ${nameOf(node.building_id)}, which is not part of this campus.`);
    } else {
      withDoor.add(node.building_id);
      if (nodesByBuilding?.has(node.building_id) && !nodesByBuilding.get(node.building_id).has(node.node_id)) {
        warnings.push(`Campus map: "${label}" points at "${node.node_id}", which no longer exists in ${nameOf(node.building_id)}.`);
      }
    }
  });
  if (topology.nodes.length > 0) {
    members.forEach((id) => {
      if (!withDoor.has(id)) warnings.push(`Campus map: ${nameOf(id)} has no door on the campus map yet, so outdoor routes cannot reach it.`);
    });
  }
  return { errors, warnings };
}

/**
 * Places that can be connected to another building: entrances first, then
 * other named places (rooms, restrooms, stairs, elevators). Walkway points are
 * left out.
 *
 * @returns {{ id, label, floor, type, isEntrance }[]}
 */
export const connectablePlaces = (floors) => (floors ?? [])
  .flatMap((floor) => (floor.graph_topology?.nodes ?? [])
    .filter((node) => node.type !== 'corridor')
    .map((node) => ({
      id: node.id,
      label: `${node.name ?? node.id} (Floor ${floor.floor_number})`,
      floor: floor.floor_number,
      type: node.type,
      isEntrance: node.type === 'entrance',
    })))
  .sort((a, b) => (Number(b.isEntrance) - Number(a.isEntrance)) || (a.floor - b.floor) || a.label.localeCompare(b.label));

/** "Engineering · Main Entrance (Floor 1)" for an endpoint, tolerant of missing data. */
export const endpointLabel = (endpoint, { buildingNames = new Map(), nodesByBuilding = null } = {}) => {
  const building = buildingNames.get(endpoint?.building_id) ?? endpoint?.building_id ?? '?';
  const entry = nodesByBuilding?.get(endpoint?.building_id)?.get(endpoint?.node_id);
  const place = entry ? `${entry.node.name ?? entry.node.id} (Floor ${entry.floor})` : endpoint?.node_id ?? '?';
  return `${building} · ${place}`;
};

/** The campus a building belongs to, or null. */
export const campusOfBuilding = (campuses, buildingId) => (campuses ?? [])
  .find((campus) => (campus.building_ids ?? []).includes(buildingId)) ?? null;
