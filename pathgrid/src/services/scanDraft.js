/**
 * Turns a floor plan scan (services/planScanner) into editor nodes and edges
 * (roadmap steps 2 and 3), ready for the editor's `applyDraft` action:
 *
 *  - walkways  -> corridor nodes ("Walkway point") and corridor edges
 *  - rooms     -> a room node at each room's centre, named from the plan's
 *                 text labels when there are any ("Dining Services", room
 *                 number A-040, restrooms as restroom nodes; see planText.js),
 *                 otherwise "Room 1", "Room 2", ... in reading order; a
 *                 "Doorway" point in each door, and a
 *                 link from the doorway to the walkway. The walkway is split
 *                 at the point opposite the door, so routes go room -> door ->
 *                 corridor instead of through walls. Rooms joined by an inner
 *                 door are linked through that doorway.
 *  - labels    -> plan labels that name a place (a room number, or a
 *                 restroom) but match no detected room become places at
 *                 the label, linked to the nearest walkway (wayfinding maps
 *                 print names inside rooms the scan merged or missed)
 *  - entrances -> entrance nodes at openings in the outer wall, linked to
 *                 the walkway (or the room they open into)
 *
 * Areas that already contain a mapped node (room, restroom, entrance,
 * stairs, elevator, ramp) are skipped, so re-scanning never duplicates them.
 * Edge weights are metres (see distance.js). Pure: no React, no Firebase.
 */
import { createNode, defaultEdgeProps, nextNodeId } from './topologyEditor';
import { computeEdgeWeight } from './distance';
import { assignLabels, isPlaceLabel, nodeHasLabel } from './planText';

const MAPPED_TYPES = new Set(['room', 'restroom', 'entrance', 'stairs', 'elevator', 'ramp']);

/** Ids of corridor nodes, i.e. what "replace existing walkways" removes. */
export const corridorNodeIds = (topology) => (topology?.nodes ?? [])
  .filter((node) => node.type === 'corridor')
  .map((node) => node.id);

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Closest point to `p` on segment ab. `t` is the unclamped position along
 * the line (t < 0 before a, t > 1 beyond b); `line` is the closest point on
 * the infinite line.
 */
const project = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  const clamped = Math.max(0, Math.min(1, t));
  const point = { x: a.x + clamped * dx, y: a.y + clamped * dy };
  const line = { x: a.x + t * dx, y: a.y + t * dy };
  return {
    ...point, distance: distance(p, point), t, line, lineDistance: distance(p, line),
  };
};

const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Rooms in reading order: rows top to bottom (a room starts a new row when
 * its top is more than half a typical room height below the row's top),
 * then left to right within each row.
 */
const readingOrder = (rooms) => {
  const heights = rooms.map((room) => room.bbox?.height ?? 0).sort((a, b) => a - b);
  const tolerance = Math.max(1, (heights[Math.floor(heights.length / 2)] ?? 1) / 2);
  const byTop = rooms
    .map((room, index) => ({ room, index }))
    .sort((a, b) => (a.room.bbox.y - b.room.bbox.y) || (a.room.bbox.x - b.room.bbox.x));
  const rows = [];
  byTop.forEach((entry) => {
    const row = rows[rows.length - 1];
    if (row && entry.room.bbox.y - row.top <= tolerance) row.entries.push(entry);
    else rows.push({ top: entry.room.bbox.y, entries: [entry] });
  });
  return rows.flatMap((row) => row.entries.sort((a, b) => a.room.bbox.x - b.room.bbox.x));
};

const insideBox = (node, box) => node.x >= box.x && node.x <= box.x + box.width
  && node.y >= box.y && node.y <= box.y + box.height;

/**
 * @param {object} params
 * @param {{ walkways?, rooms?, entrances?, stats? }} params.scan - scanFloorPlan() result
 * @param {number} params.floorNumber
 * @param {Set<string>} [params.takenIds] - ids used anywhere in the building
 * @param {number} [params.unitsPerMeter]
 * @param {{ nodes: object[], edges: object[] }} [params.base] - the floor as it will be
 *   before the draft is applied (after any replaced corridor points are removed)
 * @param {{ walkways?: boolean, rooms?: boolean, entrances?: boolean }} [params.include]
 * @param {number} [params.snapDistance] - how far (map units) a door may be from a walkway
 * @param {{ x, y, lines }[]} [params.textLabels] - room labels stored with the plan
 * @returns {{ nodes: object[], edges: object[], removeEdges: object[], summary: object }}
 */
export const buildScanDraft = ({
  scan = {},
  floorNumber,
  takenIds = new Set(),
  unitsPerMeter,
  base = { nodes: [], edges: [] },
  include = {},
  snapDistance,
  textLabels = [],
}) => {
  const want = { walkways: true, rooms: true, entrances: true, ...include };
  const taken = new Set(takenIds);
  const byId = new Map(base.nodes.map((node) => [node.id, node]));
  const nodes = [];
  let edges = [];
  const removeEdges = [];
  const edgeKeys = new Set(base.edges.map((edge) => edgeKey(edge.source, edge.target)));
  const summary = {
    walkwayPoints: 0, rooms: 0, namedRooms: 0, labelPlaces: 0, skippedRooms: 0, unconnectedRooms: 0, guessedDoors: 0, entrances: 0,
  };
  const snapLimit = Number.isFinite(snapDistance) && snapDistance > 0
    ? snapDistance
    : Math.max(20, (scan.stats?.corridorHalfWidth ?? 10) * 2 + (scan.stats?.doorGap ?? 20));
  const alignTolerance = (scan.stats?.doorGap ?? snapLimit) * 0.25;

  const addNode = (type, x, y, name) => {
    const id = nextNodeId(floorNumber, type, taken);
    taken.add(id);
    const node = createNode({
      id, type, x, y, name,
    });
    nodes.push(node);
    byId.set(id, node);
    return node;
  };
  const addEdge = (a, b) => {
    if (!a || !b || a.id === b.id) return;
    const key = edgeKey(a.id, b.id);
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      source: a.id, target: b.id, weight: computeEdgeWeight(a, b, unitsPerMeter), ...defaultEdgeProps(a, b),
    });
  };

  // Walkway segments that doors and entrances can attach to.
  let segments = base.edges
    .filter((edge) => byId.get(edge.source)?.type === 'corridor' && byId.get(edge.target)?.type === 'corridor')
    .map((edge) => ({ source: edge.source, target: edge.target, base: true }));

  // 1. Walkways.
  if (want.walkways) {
    const created = (scan.walkways?.nodes ?? []).map(({ x, y }) => addNode('corridor', x, y, 'Walkway point'));
    summary.walkwayPoints = created.length;
    (scan.walkways?.edges ?? []).forEach(([i, j]) => {
      const a = created[i];
      const b = created[j];
      if (!a || !b || a === b || edgeKeys.has(edgeKey(a.id, b.id))) return;
      addEdge(a, b);
      segments.push({ source: a.id, target: b.id, base: false });
    });
  }

  /** Attaches `point` to the nearest walkway, splitting a segment if needed. */
  const snapToWalkway = (point, limit = snapLimit) => {
    let best = null;
    segments.forEach((segment) => {
      const a = byId.get(segment.source);
      const b = byId.get(segment.target);
      if (!a || !b) return;
      const p = project(point, a, b);
      if (!best || p.distance < best.p.distance) {
        best = {
          segment, p, a, b,
        };
      }
    });
    if (!best || best.p.distance > limit) return null;
    // Reuse an existing point only when it is visually aligned with the door.
    const tolerance = Math.max(2, alignTolerance);

    // Beyond a dead end (scans stop a little short of corridor ends): extend
    // the walkway straight on to the point opposite the door instead of
    // linking diagonally to the end.
    const beyond = best.p.t > 1 ? best.b : (best.p.t < 0 ? best.a : null);
    const isDeadEnd = beyond
      && segments.filter((s) => s.source === beyond.id || s.target === beyond.id).length === 1;
    if (isDeadEnd && best.p.lineDistance <= limit && distance(best.p.line, beyond) > tolerance) {
      const extension = addNode('corridor', best.p.line.x, best.p.line.y, 'Walkway point');
      addEdge(beyond, extension);
      segments.push({ source: beyond.id, target: extension.id, base: false });
      return extension;
    }

    if (distance(best.p, best.a) <= tolerance) return best.a;
    if (distance(best.p, best.b) <= tolerance) return best.b;

    const split = addNode('corridor', best.p.x, best.p.y, 'Walkway point');
    const { segment, a, b } = best;
    segments = segments.filter((s) => s !== segment);
    const key = edgeKey(segment.source, segment.target);
    if (segment.base) {
      removeEdges.push({ source: segment.source, target: segment.target });
    } else {
      edges = edges.filter((edge) => edgeKey(edge.source, edge.target) !== key);
    }
    edgeKeys.delete(key);
    addEdge(a, split);
    addEdge(split, b);
    segments.push({ source: a.id, target: split.id, base: false }, { source: split.id, target: b.id, base: false });
    return split;
  };

  /**
   * A room with no detected door (plans that draw door swings across the
   * opening hide the gap) but a walkway running along it gets a doorway on
   * its edge nearest that walkway. Reported as guessed so admins check it.
   */
  const guessDoorway = (room, roomNode) => {
    const box = room.bbox;
    if (!box) return false;
    const clampToBox = (point) => ({
      x: Math.min(box.x + box.width, Math.max(box.x, point.x)),
      y: Math.min(box.y + box.height, Math.max(box.y, point.y)),
    });
    let best = null;
    segments.forEach((segment) => {
      const a = byId.get(segment.source);
      const b = byId.get(segment.target);
      if (!a || !b) return;
      const onWalkway = project(room, a, b);
      const edge = clampToBox(onWalkway);
      const gap = distance(onWalkway, edge);
      if (!best || gap < best.gap) best = { gap, edge };
    });
    if (!best || best.gap > snapLimit) return false;
    const doorway = addNode('corridor', best.edge.x, best.edge.y, 'Doorway');
    // The edge point is within snapLimit of a walkway, so this always attaches.
    const target = snapToWalkway(doorway);
    if (!target) {
      nodes.splice(nodes.indexOf(doorway), 1);
      byId.delete(doorway.id);
      return false;
    }
    addEdge(roomNode, doorway);
    addEdge(doorway, target);
    return true;
  };

  // 2. Rooms, their doorways and inner doors.
  const roomNodes = [];
  let labelsLeft = [];
  if (want.rooms) {
    const rooms = scan.rooms ?? [];
    const mapped = base.nodes.filter((node) => MAPPED_TYPES.has(node.type));
    // Labels printed just beside a room (callouts) still count for it.
    const { byRoom: labels, unused: unusedLabels } = assignLabels(rooms, textLabels, { margin: (scan.stats?.doorGap ?? 20) * 3 });
    labelsLeft = unusedLabels;
    let counter = 0;
    readingOrder(rooms).forEach(({ room, index }) => {
      if (mapped.some((node) => insideBox(node, room.bbox))) {
        summary.skippedRooms += 1;
        return;
      }
      summary.rooms += 1;
      const label = labels[index];
      if (!label) {
        counter += 1;
        roomNodes[index] = addNode('room', room.x, room.y, `Room ${counter}`);
        return;
      }
      const node = addNode(label.type, room.x, room.y, label.name);
      if (label.room_number) node.room_number = label.room_number;
      if (label.category) node.category = label.category;
      if (label.keywords.length > 0) node.keywords = label.keywords;
      roomNodes[index] = node;
      summary.namedRooms += 1;
    });

    const linkedPairs = new Set();
    rooms.forEach((room, index) => {
      const roomNode = roomNodes[index];
      if (!roomNode) return;
      let connected = false;
      (room.doors ?? []).forEach((door) => {
        if (door.to === 'corridor') {
          const doorway = addNode('corridor', door.x, door.y, 'Doorway');
          addEdge(roomNode, doorway);
          const target = snapToWalkway(doorway);
          if (target) {
            addEdge(doorway, target);
            connected = true;
          }
        } else if (Number.isInteger(door.to) && roomNodes[door.to]) {
          connected = true;
          const key = edgeKey(String(index), String(door.to));
          if (linkedPairs.has(key)) return;
          linkedPairs.add(key);
          const doorway = addNode('corridor', door.x, door.y, 'Doorway');
          addEdge(roomNode, doorway);
          addEdge(doorway, roomNodes[door.to]);
        }
      });
      if (!connected && guessDoorway(room, roomNode)) {
        summary.guessedDoors += 1;
        connected = true;
      }
      if (!connected) summary.unconnectedRooms += 1;
    });
  }

  // 2b. Place labels no detected room took: a place at the label.
  if (want.rooms) {
    const placed = [...base.nodes, ...nodes];
    labelsLeft.filter(({ parsed }) => isPlaceLabel(parsed)).forEach(({ label, parsed }) => {
      if (placed.some((node) => nodeHasLabel(node, parsed))) return;
      // A place already mapped right there (e.g. by hand) is probably this one.
      if (base.nodes.some((node) => MAPPED_TYPES.has(node.type) && distance(node, label) <= snapLimit)) return;
      const node = addNode(parsed.type, label.x, label.y, parsed.name);
      if (parsed.room_number) node.room_number = parsed.room_number;
      if (parsed.category) node.category = parsed.category;
      if (parsed.keywords.length > 0) node.keywords = parsed.keywords;
      placed.push(node);
      summary.labelPlaces += 1;
      // Labels sit inside the room, a little further from the corridor than a door.
      const target = snapToWalkway(node, snapLimit * 2);
      if (target) addEdge(node, target);
      else summary.unconnectedRooms += 1;
    });
  }

  // 3. Entrances.
  if (want.entrances) {
    const existingEntrances = base.nodes.filter((node) => node.type === 'entrance');
    let counter = existingEntrances.length;
    (scan.entrances ?? []).forEach((entrance) => {
      if (existingEntrances.some((node) => distance(node, entrance) <= snapLimit)) return;
      counter += 1;
      const node = addNode('entrance', entrance.x, entrance.y, `Entrance ${counter}`);
      summary.entrances += 1;
      if (entrance.into === 'corridor') addEdge(node, snapToWalkway(node));
      else if (Number.isInteger(entrance.into)) addEdge(node, roomNodes[entrance.into]);
    });
  }

  return {
    nodes, edges, removeEdges, summary,
  };
};
