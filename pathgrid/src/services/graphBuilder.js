/**
 * Pure helpers that turn per-floor Firestore documents into the single
 * multi-floor graph consumed by aStarEngine.js (PRD Section 4.2).
 *
 * Each floor document stores its own packed `graph_topology`. Elevators and
 * stairs that span several levels share a `transition_id` (e.g. "ELEV_1");
 * vertical edges between consecutive floors are generated here so they never
 * have to be duplicated across documents.
 */

export const DEFAULT_TRANSITION_WEIGHTS = Object.freeze({
  elevator: 10,
  stairs: 15,
});

/** Largest floor-change cost an admin may set, in metres-equivalent per floor. */
export const MAX_TRANSITION_WEIGHT = 500;

/**
 * Checks admin-entered floor-change costs ({ elevator, stairs }, metres of
 * walking each floor change is worth). Returns user-facing errors.
 */
export const validateTransitionWeights = (weights) => {
  const errors = [];
  ['elevator', 'stairs'].forEach((type) => {
    const value = weights?.[type];
    if (!Number.isFinite(value) || value <= 0 || value > MAX_TRANSITION_WEIGHT) {
      errors.push(`The ${type === 'stairs' ? 'stairs' : 'elevator'} cost must be a number above 0 and at most ${MAX_TRANSITION_WEIGHT} m.`);
    }
  });
  return errors;
};

/** Node types that connect floors. */
export const VERTICAL_NODE_TYPES = Object.freeze(['stairs', 'elevator']);

export const isVerticalNode = (node) => VERTICAL_NODE_TYPES.includes(node?.type);

/** Nodes link across floors only when both type and transition_id match. */
export const transitionGroupKey = (node) => `${node.type}:${node.transition_id}`;

/**
 * Same-type vertical nodes on OTHER floors that share `node`'s transition_id,
 * i.e. what `node` is linked to. Returns [{ floor, node }] sorted by floor.
 */
export const findLinkedNodes = (floors, floorNumber, node) => {
  if (!isVerticalNode(node) || !node.transition_id) return [];
  const key = transitionGroupKey(node);
  return (floors ?? [])
    .filter((floor) => floor.floor_number !== floorNumber)
    .flatMap((floor) => (floor.graph_topology?.nodes ?? [])
      .filter((candidate) => isVerticalNode(candidate) && candidate.transition_id
        && transitionGroupKey(candidate) === key)
      .map((candidate) => ({ floor: floor.floor_number, node: candidate })))
    .sort((a, b) => a.floor - b.floor);
};

/** Highest floor number firestore.rules accepts (floor_number / total_floors <= 200). */
export const MAX_FLOOR_NUMBER = 200;

/**
 * The floor that "Add floor" creates: one above the highest existing floor,
 * or 1 for a building without floors. Throws past MAX_FLOOR_NUMBER.
 * @param {number[]} floorNumbers - existing floor numbers (any order)
 */
export const getNextFloorNumber = (floorNumbers) => {
  const existing = (floorNumbers ?? []).filter((n) => Number.isInteger(n));
  const next = existing.length === 0 ? 1 : Math.max(...existing) + 1;
  if (next > MAX_FLOOR_NUMBER) {
    throw new RangeError(`A building can have at most ${MAX_FLOOR_NUMBER} floors.`);
  }
  return next;
};

/**
 * Plans deleting `floorNumber` from a building with floors `floorNumbers`.
 *
 *  - total_floors becomes the highest remaining floor number, matching how
 *    addFloor maintains it (max floor number, not a count).
 *  - default_floor moves to the lowest remaining floor if it pointed at the
 *    deleted floor (or was missing/invalid).
 *  - nextActiveFloor is the nearest floor below, else the lowest remaining.
 *
 * Cross-floor links need no cleanup: they are shared transition_ids, so the
 * floors above and below a deleted floor simply link to each other, and a
 * node whose only partner was deleted becomes unlinked (no dangling refs).
 *
 * @returns {{ remainingFloors: number[], buildingChanges: object, nextActiveFloor: number }}
 */
export const planFloorDeletion = ({ floorNumbers, floorNumber, building }) => {
  const existing = [...new Set((floorNumbers ?? []).filter((n) => Number.isInteger(n)))].sort((a, b) => a - b);
  if (!existing.includes(floorNumber)) throw new Error(`Floor ${floorNumber} does not exist.`);
  const remainingFloors = existing.filter((n) => n !== floorNumber);
  if (remainingFloors.length === 0) {
    throw new Error('A building must keep at least one floor. Add another floor before deleting this one.');
  }

  const buildingChanges = { total_floors: Math.max(...remainingFloors) };
  const currentDefault = building?.default_floor;
  if (!Number.isInteger(currentDefault) || !remainingFloors.includes(currentDefault)) {
    [buildingChanges.default_floor] = remainingFloors;
  }

  const below = remainingFloors.filter((n) => n < floorNumber);
  const nextActiveFloor = below.length > 0 ? below[below.length - 1] : remainingFloors[0];
  return { remainingFloors, buildingChanges, nextActiveFloor };
};

/** Firestore document id for a floor, e.g. ("ENG_MAIN", 1) -> "ENG_MAIN_FL01". */
export const floorDocId = (buildingId, floorNumber) => {
  if (!buildingId || typeof buildingId !== 'string') {
    throw new TypeError('buildingId must be a non-empty string.');
  }
  if (!Number.isInteger(floorNumber) || floorNumber < 0) {
    throw new TypeError('floorNumber must be a non-negative integer.');
  }
  return `${buildingId}_FL${String(floorNumber).padStart(2, '0')}`;
};

/**
 * Validates a single floor's graph_topology.
 * @returns {{ valid: boolean, errors: string[] }}
 */
export const validateTopology = (topology) => {
  const errors = [];

  if (!topology || !Array.isArray(topology.nodes) || !Array.isArray(topology.edges)) {
    return { valid: false, errors: ['graph_topology must contain "nodes" and "edges" arrays.'] };
  }

  const ids = new Set();
  topology.nodes.forEach((node, index) => {
    const label = `nodes[${index}]`;
    if (!node || typeof node.id !== 'string' || node.id === '') {
      errors.push(`${label} must have a non-empty string "id".`);
      return;
    }
    if (ids.has(node.id)) errors.push(`Duplicate node id "${node.id}".`);
    ids.add(node.id);
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      errors.push(`Node "${node.id}" must have numeric "x" and "y" coordinates.`);
    }
    if (typeof node.type !== 'string' || node.type === '') {
      errors.push(`Node "${node.id}" must have a "type".`);
    }
    if ((node.type === 'elevator' || node.type === 'stairs') && !node.transition_id) {
      errors.push(`Node "${node.id}" (${node.type}) needs a "transition_id" to link floors.`);
    }
  });

  topology.edges.forEach((edge, index) => {
    const label = `edges[${index}]`;
    if (!edge || !ids.has(edge.source)) errors.push(`${label} has unknown source "${edge?.source}".`);
    if (!edge || !ids.has(edge.target)) errors.push(`${label} has unknown target "${edge?.target}".`);
    if (edge && edge.source === edge.target) errors.push(`${label} is a self-loop on "${edge.source}".`);
    if (edge && edge.weight !== undefined && (!Number.isFinite(edge.weight) || edge.weight < 0)) {
      errors.push(`${label} weight must be a non-negative number.`);
    }
  });

  return { valid: errors.length === 0, errors };
};

/**
 * Merges floor documents into one graph for aStarEngine.
 *
 * - Every node gets a `floor` field taken from its document's floor_number.
 * - Node ids must be unique across the whole building.
 * - Consecutive floors are linked through vertical nodes of the SAME type
 *   (stairs↔stairs, elevator↔elevator) sharing a `transition_id`. An elevator
 *   and a staircase never link to each other, and other node types never
 *   link, even if they carry a stray transition_id.
 *   Vertical stairs edges are inaccessible; elevator edges inherit the
 *   accessibility of their endpoints. Out-of-service elevators stay on the
 *   node, where aStarEngine treats them as impassable.
 *
 * @param {object[]} floorDocs - documents from the `floors` collection
 * @param {{ elevator?: number, stairs?: number }} [transitionWeights]
 * @returns {{ nodes: object[], edges: object[] }}
 */
export const buildBuildingGraph = (floorDocs, transitionWeights = {}) => {
  if (!Array.isArray(floorDocs)) throw new TypeError('floorDocs must be an array.');

  const weights = { ...DEFAULT_TRANSITION_WEIGHTS, ...transitionWeights };
  const sortedFloors = [...floorDocs].sort((a, b) => a.floor_number - b.floor_number);

  const nodes = [];
  const edges = [];
  const seenIds = new Set();
  const transitions = new Map();

  sortedFloors.forEach((floorDoc) => {
    const topology = floorDoc.graph_topology ?? { nodes: [], edges: [] };

    topology.nodes.forEach((rawNode) => {
      if (seenIds.has(rawNode.id)) {
        throw new Error(
          `Node id "${rawNode.id}" appears on more than one floor; ids must be unique per building.`,
        );
      }
      seenIds.add(rawNode.id);
      const node = { ...rawNode, floor: floorDoc.floor_number };
      // The floor's place in the building grid (floorAlignment.js), for distance estimates across floors.
      if (floorDoc.alignment && (floorDoc.alignment.dx || floorDoc.alignment.dy)) {
        node.align_dx = floorDoc.alignment.dx;
        node.align_dy = floorDoc.alignment.dy;
      }
      nodes.push(node);

      if (isVerticalNode(node) && node.transition_id) {
        const key = transitionGroupKey(node);
        if (!transitions.has(key)) transitions.set(key, []);
        transitions.get(key).push(node);
      }
    });

    topology.edges.forEach((edge) => edges.push({ ...edge }));
  });

  transitions.forEach((group) => {
    for (let i = 0; i < group.length - 1; i += 1) {
      const lower = group[i];
      const upper = group[i + 1];
      if (lower.floor === upper.floor) {
        throw new Error(`transition_id "${lower.transition_id}" is used twice on floor ${lower.floor}.`);
      }
      const { type } = lower; // same type for the whole group
      const perFloor = weights[type] ?? weights.stairs;
      edges.push({
        source: lower.id,
        target: upper.id,
        weight: perFloor * Math.abs(upper.floor - lower.floor),
        type,
        is_accessible:
          type !== 'stairs' && lower.is_accessible !== false && upper.is_accessible !== false,
        transition_id: lower.transition_id,
      });
    }
  });

  return { nodes, edges };
};
