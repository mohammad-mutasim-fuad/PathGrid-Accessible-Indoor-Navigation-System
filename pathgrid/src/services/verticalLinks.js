/**
 * Suggested staircase/elevator links between floors (roadmap step 5).
 *
 * Floors scanned from aligned plans share coordinates, so a staircase on
 * floor 2 within a few metres of a staircase on floor 1 is almost certainly
 * the same staircase. Linking means giving both the same transition_id.
 *
 * Nodes may already belong to a "shaft" (all nodes sharing a transition_id),
 * so a link can merge two shafts: every member then takes one canonical id
 * (the id of the larger shaft). A merge that would put two nodes of the same
 * floor into one shaft is refused. Pure: no React, no Firebase.
 */
import { isVerticalNode, transitionGroupKey } from './graphBuilder';
import { alignedPoint, alignmentOf } from './floorAlignment';

export const DEFAULT_SUGGESTION_METERS = 3;

const kind = (type) => (type === 'stairs' ? 'staircase' : 'elevator');
const label = (node) => node.name ?? node.id;

/** Shaft members across the building: key "type:transition_id" -> [{ floor, node }]. */
const shaftMembers = (otherFloors, floorNumber, topology) => {
  const members = new Map();
  const add = (floor, node) => {
    if (!isVerticalNode(node) || !node.transition_id) return;
    const key = transitionGroupKey(node);
    if (!members.has(key)) members.set(key, []);
    members.get(key).push({ floor, node });
  };
  otherFloors.forEach((floor) => (floor.graph_topology?.nodes ?? []).forEach((node) => add(floor.floor_number, node)));
  (topology?.nodes ?? []).forEach((node) => add(floorNumber, node));
  return members;
};

/**
 * Plans linking `node` (on `floorNumber`) with `targets` on other floors by
 * merging their shafts under one transition_id.
 *
 * @returns {{ nodeChanges: object|null, linkedUpdates: object[], error: string|null }}
 *   linkedUpdates use the editor's pending-link format { floorNumber, nodeId, changes }
 */
export const planShaftMerge = ({
  node, targets, members, floorNumber,
}) => {
  const fail = (error) => ({ nodeChanges: null, linkedUpdates: [], error });
  const involved = [node, ...targets.map((t) => t.node)];
  const ids = [...new Set(involved.map((n) => n.transition_id).filter(Boolean))];
  if (ids.length === 0) return fail(`Give this ${kind(node.type)} a transition ID first.`);
  const sizeOf = (id) => members.get(`${node.type}:${id}`)?.length ?? 0;
  const canonical = ids.slice().sort((a, b) => (sizeOf(b) - sizeOf(a)) || a.localeCompare(b))[0];

  // Everyone who ends up in the merged shaft.
  const merged = new Map();
  ids.forEach((id) => (members.get(`${node.type}:${id}`) ?? []).forEach((m) => merged.set(`${m.floor}:${m.node.id}`, m)));
  merged.set(`${floorNumber}:${node.id}`, { floor: floorNumber, node });
  targets.forEach((t) => merged.set(`${t.floor}:${t.node.id}`, { floor: t.floor, node: t.node }));

  const perFloor = new Map();
  merged.forEach((m) => {
    if (!perFloor.has(m.floor)) perFloor.set(m.floor, []);
    perFloor.get(m.floor).push(m.node);
  });
  const crowded = [...perFloor.entries()].find(([, nodes]) => nodes.length > 1);
  if (crowded) {
    const [floor, nodes] = crowded;
    return fail(`Floor ${floor} would have two ${kind(node.type)}s in this shaft (${nodes.map(label).join(' and ')}).`);
  }

  const linkedUpdates = [...merged.values()]
    .filter((m) => m.floor !== floorNumber && m.node.transition_id !== canonical)
    .map((m) => ({ floorNumber: m.floor, nodeId: m.node.id, changes: { transition_id: canonical } }))
    .sort((a, b) => a.floorNumber - b.floorNumber);
  return {
    nodeChanges: node.transition_id === canonical ? null : { transition_id: canonical },
    linkedUpdates,
    error: null,
  };
};

/**
 * Staircases/elevators on `floorNumber` that have a same-type node on another
 * floor within `maxMeters` and are not yet linked to that floor.
 *
 * @param {object} params
 * @param {object[]} params.floors - floor docs (other floors as they will be saved)
 * @param {number} params.floorNumber
 * @param {{ nodes: object[] }} params.topology - the floor being edited
 * @param {number} [params.unitsPerMeter]
 * @param {number} [params.maxMeters]
 * @returns {{ node, targets: { floor, node, distanceMeters }[], nodeChanges, linkedUpdates, error }[]}
 */
export const suggestVerticalLinks = ({
  floors, floorNumber, topology, unitsPerMeter = 10, maxMeters = DEFAULT_SUGGESTION_METERS,
}) => {
  const scale = unitsPerMeter > 0 ? unitsPerMeter : 10;
  const maxDistance = maxMeters * scale;
  const otherFloors = (floors ?? []).filter((floor) => floor.floor_number !== floorNumber);
  // Compare positions in the building grid: floors may be shifted (floorAlignment.js).
  const ownAlignment = alignmentOf((floors ?? []).find((floor) => floor.floor_number === floorNumber));
  const members = shaftMembers(otherFloors, floorNumber, topology);
  const linkedFloorsOf = (node) => new Set(node.transition_id
    ? (members.get(transitionGroupKey(node)) ?? []).map((m) => m.floor)
    : []);

  const pairs = [];
  (topology?.nodes ?? []).filter(isVerticalNode).forEach((node) => {
    const alreadyLinked = linkedFloorsOf(node);
    const here = alignedPoint(node, ownAlignment);
    otherFloors.forEach((floor) => {
      if (alreadyLinked.has(floor.floor_number)) return;
      const floorAlignment = alignmentOf(floor);
      (floor.graph_topology?.nodes ?? []).forEach((candidate) => {
        if (candidate.type !== node.type) return;
        const there = alignedPoint(candidate, floorAlignment);
        const distance = Math.hypot(there.x - here.x, there.y - here.y);
        if (distance <= maxDistance) {
          pairs.push({
            node, floor: floor.floor_number, candidate, distance,
          });
        }
      });
    });
  });

  // Closest pairs first; each node links once per floor, each candidate once.
  pairs.sort((a, b) => a.distance - b.distance);
  const usedNodeFloor = new Set();
  const usedCandidate = new Set();
  const byNode = new Map();
  pairs.forEach((pair) => {
    const nodeFloor = `${pair.node.id}@${pair.floor}`;
    const candidateKey = `${pair.floor}:${pair.candidate.id}`;
    if (usedNodeFloor.has(nodeFloor) || usedCandidate.has(candidateKey)) return;
    usedNodeFloor.add(nodeFloor);
    usedCandidate.add(candidateKey);
    if (!byNode.has(pair.node.id)) byNode.set(pair.node.id, { node: pair.node, targets: [] });
    byNode.get(pair.node.id).targets.push({
      floor: pair.floor,
      node: pair.candidate,
      distanceMeters: Math.round((pair.distance / scale) * 10) / 10,
    });
  });

  return [...byNode.values()].map(({ node, targets }) => {
    const sorted = targets.sort((a, b) => a.floor - b.floor);
    return {
      node,
      targets: sorted,
      ...planShaftMerge({
        node, targets: sorted, members, floorNumber,
      }),
    };
  });
};

/** Staircases/elevators on the floor that are not linked to any other floor. */
export const unlinkedVerticalNodes = ({ floors, floorNumber, topology }) => {
  const otherFloors = (floors ?? []).filter((floor) => floor.floor_number !== floorNumber);
  const members = shaftMembers(otherFloors, floorNumber, topology);
  return (topology?.nodes ?? []).filter((node) => isVerticalNode(node)
    && !(members.get(node.transition_id ? transitionGroupKey(node) : '') ?? []).some((m) => m.floor !== floorNumber));
};
