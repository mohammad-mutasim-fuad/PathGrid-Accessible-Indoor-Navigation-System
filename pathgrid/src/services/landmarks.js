/**
 * Landmark directions: "Turn left at the Cafeteria toward Room 204",
 * "Continue straight to Hallway 1-C, passing Lecture Hall 101 on your left".
 *
 * A landmark is a named place whose door connects directly (one edge) to a
 * corridor point the visitor walks through, but which is not itself on the
 * route. Using the graph rather than distances means it works whatever the
 * plan's scale. The side (left/right) comes from the walking direction.
 *
 * Pure: no React, no Firebase.
 */

/** Types that make sense as landmarks, with how recognisable they are. */
const LANDMARK_WEIGHT = Object.freeze({
  room: 3, restroom: 2, elevator: 2, stairs: 2, entrance: 1,
});
/** Automatic names that mean nothing to a visitor. */
const GENERIC_NAME = /^(Walkway point|Path point|Doorway|Corridor point|New node|Room|Place)(\s+\d+)?$/i;
/** A place almost straight ahead or behind has no clear side. */
const MIN_SIDE_SINE = 0.4;

/** Steps walked along a corridor (where "passing" makes sense). */
const PASSING_MANEUVERS = new Set(['depart', 'straight', 'continue']);
/** Turns, where "at" a landmark makes sense. */
const TURN_MANEUVERS = new Set(['left', 'right', 'u-turn']);

const levelKey = (node) => `${node.building_id ?? ''}#${node.floor}`;

/** "the Cafeteria" but "Lecture Hall 101" and "Stairs B" (numbered or lettered names read without "the"). */
export const withArticle = (name) => {
  const core = name.replace(/\s*\([^)]*\)\s*$/, ''); // "Staircase A (West)" -> "Staircase A"
  return /\d/.test(core) || /\s[A-Z]$/.test(core) || /^the\s/i.test(core) ? name : `the ${name}`;
};

const isLandmark = (node) => Boolean(node?.name)
  && LANDMARK_WEIGHT[node.type] !== undefined
  && !GENERIC_NAME.test(node.name.trim());

/** Recognisability: distinctive names ("Cafeteria") beat numbered ones ("Room 204"). */
const score = (node) => LANDMARK_WEIGHT[node.type] + (/\d/.test(node.name) ? 0 : 1);

/**
 * Side of `place` for someone at `at` walking along heading (hx, hy), in
 * canvas coordinates (y grows downward): 'left', 'right' or null.
 */
export const sideOf = (at, place, hx, hy) => {
  const vx = place.x - at.x;
  const vy = place.y - at.y;
  const lengths = Math.hypot(hx, hy) * Math.hypot(vx, vy);
  if (!lengths) return null;
  const sine = (hx * vy - hy * vx) / lengths;
  if (Math.abs(sine) < MIN_SIDE_SINE) return null;
  return sine > 0 ? 'right' : 'left';
};

/** ", passing the Cafeteria on your left" */
export const passingText = (landmark) => `, passing ${withArticle(landmark.name)} on your ${landmark.side}`;

const TURN_WORDS = { left: 'Turn left', right: 'Turn right', 'u-turn': 'Turn around' };

/**
 * Adds landmarks to turn-by-turn directions (one direction per path
 * segment, as built by aStarEngine.buildDirections).
 *
 * @param {object[]} directions - { maneuver, instruction, fromNodeId, toNodeId, distance }
 * @param {object[]} path - the route's nodes, in order
 * @param {Map<string, Map<string, number>>} adjacency - usable edges
 * @param {Map<string, object>} nodeById
 * @returns {object[]} new direction objects; some gain `landmark: { nodeId, name, side, relation }`
 */
export const addLandmarks = (directions, path, adjacency, nodeById) => {
  const onPath = new Set(path.map((node) => node.id));
  // Places the directions already name ("toward Room 204") are not repeated as landmarks.
  const named = new Set(path.filter((node) => node.name).map((node) => node.name));
  let previousLandmarkId = null;

  return directions.map((direction, i) => {
    const from = path[i];
    const to = path[i + 1];
    const isTurn = TURN_MANEUVERS.has(direction.maneuver);
    if (!from || !to || from.id !== direction.fromNodeId || levelKey(from) !== levelKey(to)
      || (!isTurn && !PASSING_MANEUVERS.has(direction.maneuver))) {
      previousLandmarkId = null;
      return direction;
    }
    // Walking direction at `from`: through it for a straight walk, the new heading for a turn.
    const before = path[i - 1];
    const throughFrom = !isTurn && before && levelKey(before) === levelKey(from) ? before : from;
    const hx = to.x - throughFrom.x;
    const hy = to.y - throughFrom.y;

    const candidates = [...(adjacency.get(from.id)?.keys() ?? [])]
      .map((id) => nodeById.get(id))
      .filter((node) => node && !onPath.has(node.id) && levelKey(node) === levelKey(from)
        && isLandmark(node) && !named.has(node.name) && node.id !== previousLandmarkId)
      .map((node) => ({ node, side: sideOf(from, node, hx, hy) }))
      .filter(({ side }) => isTurn || side)
      .sort((a, b) => (score(b.node) - score(a.node))
        || (adjacency.get(from.id).get(a.node.id) - adjacency.get(from.id).get(b.node.id))
        || a.node.name.localeCompare(b.node.name));

    const best = candidates[0];
    if (!best) {
      previousLandmarkId = null;
      return direction;
    }
    previousLandmarkId = best.node.id;
    const landmark = {
      nodeId: best.node.id, name: best.node.name, side: best.side, relation: isTurn ? 'at' : 'passing',
    };
    const instruction = isTurn
      ? direction.instruction.replace(TURN_WORDS[direction.maneuver], `${TURN_WORDS[direction.maneuver]} at ${withArticle(landmark.name)}`)
      : `${direction.instruction}${passingText(landmark)}`;
    return { ...direction, instruction, landmark };
  });
};
