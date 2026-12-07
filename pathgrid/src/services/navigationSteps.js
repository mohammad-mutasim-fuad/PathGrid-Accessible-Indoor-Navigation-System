/**
 * Navigation mode: turns a route (findShortestPath) into the steps a
 * visitor follows one at a time.
 *
 * Directions come one per path segment, so a corridor with several path
 * points reads "Turn left…", "Continue straight…", "Continue straight…".
 * Here those are merged into one step ("Turn left toward the Library",
 * 45 m), and a staircase climbed over several floors becomes one "Take
 * Stairs A to floor 3". Each step knows where it happens (building, floor,
 * map position) so the map can follow along. Landmarks (see landmarks.js)
 * stay with the step: the first place passed along a merged walk is kept.
 *
 * Pure: no React.
 */
import { passingText } from './landmarks';

/** Average walking speeds in metres per second. */
export const WALKING_SPEED = Object.freeze({ walk: 1.3, wheelchair: 1.0 });
/** Time added per stairs/elevator step (waiting, climbing). */
export const FLOOR_CHANGE_SECONDS = 30;

/** Steps you walk along (merged with the "continue straight" steps after them). */
const WALKING = new Set(['depart', 'left', 'right', 'straight', 'continue', 'u-turn']);
/** Steps that only continue the previous walk. */
const CONTINUING = new Set(['straight', 'continue']);

const labelOf = (node) => node?.name ?? node?.id ?? '';

/**
 * @param {{ path: object[], directions: object[] }|null} route
 * @returns {{
 *   index: number, maneuver: string, instruction: string, distance: number,
 *   fromNodeId: string, toNodeId: string, nodeIds: string[],
 *   buildingId: string|null, buildingName: string|null, floor: number,
 *   focus: { x: number, y: number },
 * }[]}
 */
export const buildNavigationSteps = (route) => {
  if (!route?.path?.length || !route?.directions?.length) return [];
  const nodeById = new Map(route.path.map((node) => [node.id, node]));
  const steps = [];

  route.directions.forEach((direction) => {
    const from = nodeById.get(direction.fromNodeId);
    const to = nodeById.get(direction.toNodeId);
    const previous = steps[steps.length - 1];
    const sameLevel = previous && from && previous.buildingId === (from.building_id ?? null) && previous.floor === from.floor;

    if (previous && sameLevel && CONTINUING.has(direction.maneuver) && WALKING.has(previous.maneuver)) {
      // Keep the first place passed along the merged walk ("…, passing the Cafeteria on your left").
      if (!previous.landmark && direction.landmark?.relation === 'passing') {
        previous.landmark = direction.landmark;
        previous.instruction += passingText(direction.landmark);
      }
      previous.distance += direction.distance;
      previous.toNodeId = direction.toNodeId;
      previous.nodeIds.push(direction.toNodeId);
      return;
    }
    if (previous && direction.maneuver === 'change-floor' && previous.maneuver === 'change-floor'
      && previous.toNodeId === direction.fromNodeId) {
      // One staircase or elevator ride over several floors.
      previous.distance += direction.distance;
      previous.toNodeId = direction.toNodeId;
      previous.nodeIds.push(direction.toNodeId);
      previous.instruction = `Take ${labelOf(nodeById.get(previous.fromNodeId))} to floor ${to?.floor}`;
      return;
    }
    steps.push({
      maneuver: direction.maneuver,
      instruction: direction.instruction,
      landmark: direction.landmark ?? null,
      distance: direction.distance,
      fromNodeId: direction.fromNodeId,
      toNodeId: direction.toNodeId,
      nodeIds: direction.fromNodeId === direction.toNodeId ? [direction.fromNodeId] : [direction.fromNodeId, direction.toNodeId],
      buildingId: from?.building_id ?? null,
      buildingName: from?.building_name ?? null,
      floor: from?.floor,
      focus: { x: from?.x ?? 0, y: from?.y ?? 0 },
    });
  });

  return steps.map((step, index) => ({ ...step, index }));
};

/** Metres left from the start of step `index` to the destination. */
export const remainingDistance = (steps, index) => (steps ?? [])
  .slice(Math.max(0, index))
  .reduce((sum, step) => sum + (Number.isFinite(step.distance) ? step.distance : 0), 0);

/**
 * Seconds left from step `index`: walking time at the chosen speed plus a
 * fixed time per floor change.
 */
export const remainingSeconds = (steps, index, { wheelchair = false } = {}) => {
  const rest = (steps ?? []).slice(Math.max(0, index));
  const walked = rest
    .filter((step) => step.maneuver !== 'change-floor')
    .reduce((sum, step) => sum + (Number.isFinite(step.distance) ? step.distance : 0), 0);
  const floorChanges = rest.filter((step) => step.maneuver === 'change-floor').length;
  return walked / (wheelchair ? WALKING_SPEED.wheelchair : WALKING_SPEED.walk) + floorChanges * FLOOR_CHANGE_SECONDS;
};

/** "less than a minute", "about 1 min", "about 12 min" */
export const formatDuration = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 45) return 'less than a minute';
  return `about ${Math.max(1, Math.round(seconds / 60))} min`;
};

/** What is read aloud for a step: the instruction plus how far, for walks. */
export const spokenInstruction = (step) => {
  if (!step) return '';
  const metres = Math.round(step.distance ?? 0);
  return WALKING.has(step.maneuver) && metres >= 5 ? `${step.instruction}. Walk ${metres} metres.` : `${step.instruction}.`;
};

/** Path segments ([a, b] node pairs) of a step that lie on the shown level. */
export const stepSegments = (step, path, { floor, buildingId } = {}) => {
  if (!step) return [];
  const nodeById = new Map((path ?? []).map((node) => [node.id, node]));
  const segments = [];
  for (let i = 0; i < step.nodeIds.length - 1; i += 1) {
    const a = nodeById.get(step.nodeIds[i]);
    const b = nodeById.get(step.nodeIds[i + 1]);
    const onLevel = (n) => n && n.floor === floor && (buildingId === undefined || n.building_id === buildingId);
    if (onLevel(a) && onLevel(b)) segments.push([a, b]);
  }
  return segments;
};
