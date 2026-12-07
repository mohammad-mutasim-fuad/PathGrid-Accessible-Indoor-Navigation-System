/**
 * Map health check: finds mistakes in a building's map before visitors
 * run into them.
 *
 *   error    visitors cannot get somewhere (no entrance, unreachable place)
 *   warning  something works badly (no step-free route, loose point,
 *            stairs or elevator not linked to another floor, empty floor)
 *   info     worth tidying (unnamed places, elevators out of service)
 *
 * Each issue names its floor and, where there is one, the point, so the
 * admin can jump straight to it. Pure: no React, no Firebase.
 */
import { buildBuildingGraph } from './graphBuilder';
import { filterGraph } from './aStarEngine';
import { unlinkedVerticalNodes } from './verticalLinks';
import {
  ALIGNMENT_TOLERANCE_METERS, alignmentOf, describeAlignment, suggestAlignment,
} from './floorAlignment';
import { isPlace, needsName } from './roomCategories';

export const SEVERITIES = Object.freeze(['error', 'warning', 'info']);

const labelOf = (node) => node.name ?? node.id;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Node ids reachable from any of `startIds` over undirected `edges`. */
const reachableFrom = (startIds, nodes, edges) => {
  const neighbours = new Map(nodes.map((node) => [node.id, []]));
  edges.forEach((edge) => {
    if (!neighbours.has(edge.source) || !neighbours.has(edge.target)) return;
    neighbours.get(edge.source).push(edge.target);
    if (!edge.directed) neighbours.get(edge.target).push(edge.source);
  });
  const seen = new Set(startIds.filter((id) => neighbours.has(id)));
  const queue = [...seen];
  while (queue.length > 0) {
    const id = queue.pop();
    neighbours.get(id).forEach((next) => {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    });
  }
  return seen;
};

/**
 * @param {{ building: object, floors: object[] }} params
 * @returns {{
 *   issues: { id: string, severity: 'error'|'warning'|'info', kind: string, title: string,
 *             detail: string, floor: number|null, nodeId: string|null }[],
 *   counts: { error: number, warning: number, info: number },
 *   placeCount: number,
 * }}
 */
export const checkMapHealth = ({ building, floors }) => {
  const unitsPerMeter = building?.units_per_meter > 0 ? building.units_per_meter : 10;
  const issues = [];
  const add = (severity, kind, title, detail, floor = null, nodeId = null) => {
    issues.push({
      id: `${kind}:${floor ?? ''}:${nodeId ?? issues.length}`, severity, kind, title, detail, floor, nodeId,
    });
  };
  const floorDocs = floors ?? [];

  if (floorDocs.length === 0) {
    add('info', 'no-floors', 'This building has no floors yet', 'Add a floor in the Map Editor or on the Buildings page.');
  }

  let graph;
  try {
    graph = buildBuildingGraph(floorDocs, building?.transition_weights);
  } catch (error) {
    add('error', 'broken-graph', 'The map data is inconsistent', error.message);
    return summarize(issues, 0);
  }
  const { nodes, edges } = graph;
  const places = nodes.filter(isPlace);

  floorDocs.forEach((floor) => {
    if ((floor.graph_topology?.nodes ?? []).length === 0) {
      add('warning', 'empty-floor', `Floor ${floor.floor_number} is empty`, 'Scan its floor plan or draw its rooms and corridors in the Map Editor.', floor.floor_number);
    }
  });

  // Ways in.
  const entrances = nodes.filter((node) => node.type === 'entrance');
  if (nodes.length > 0 && entrances.length === 0) {
    add('error', 'no-entrance', 'The building has no entrance', 'Mark at least one entrance, so routes from outside (and QR codes at the door) work.');
  }

  // Places nobody can reach from an entrance (with every path open).
  if (entrances.length > 0) {
    const reachable = reachableFrom(entrances.map((n) => n.id), nodes, edges);
    places.filter((node) => !reachable.has(node.id) && node.type !== 'entrance').forEach((node) => {
      add('error', 'unreachable', `${labelOf(node)} cannot be reached`, 'No path connects it to an entrance. Connect it to a corridor.', node.floor, node.id);
    });

    // Step-free: reachable from a step-free entrance without stairs or steps?
    const stepFree = filterGraph(graph, true);
    const stepFreeIds = new Set(stepFree.nodes.map((n) => n.id));
    const accessibleEntrances = entrances.filter((n) => stepFreeIds.has(n.id));
    if (accessibleEntrances.length === 0) {
      add('warning', 'no-step-free-entrance', 'No step-free entrance', 'Wheelchair users cannot get in: mark an entrance as accessible, or add a ramp or step-free entrance.');
    } else {
      const reachableStepFree = reachableFrom(accessibleEntrances.map((n) => n.id), stepFree.nodes, stepFree.edges);
      places.filter((node) => reachable.has(node.id) && !reachableStepFree.has(node.id)).forEach((node) => {
        add('warning', 'no-step-free-route', `No step-free route to ${labelOf(node)}`, 'Only stairs or steps lead there. Add an elevator or ramp link, or mark a path as accessible.', node.floor, node.id);
      });
    }
  }

  // Points with no connection at all.
  const degree = new Map(nodes.map((n) => [n.id, 0]));
  edges.forEach((edge) => {
    if (degree.has(edge.source)) degree.set(edge.source, degree.get(edge.source) + 1);
    if (degree.has(edge.target)) degree.set(edge.target, degree.get(edge.target) + 1);
  });
  nodes.filter((node) => degree.get(node.id) === 0 && !isPlace(node)).forEach((node) => {
    add('warning', 'loose-point', `${labelOf(node)} is not connected`, 'Connect it or delete it.', node.floor, node.id);
  });

  // Stairs and elevators that go nowhere.
  if (floorDocs.length > 1) {
    floorDocs.forEach((floor) => {
      unlinkedVerticalNodes({ floors: floorDocs, floorNumber: floor.floor_number, topology: floor.graph_topology })
        .forEach((node) => {
          add('warning', 'unlinked-vertical', `${labelOf(node)} is not linked to another floor`, 'Link it to the same stairs or elevator on the floor above or below.', floor.floor_number, node.id);
        });
    });
  }

  // Floors whose stairs and lifts land elsewhere on the floor below: the plans are not lined up.
  // Bottom up, and only the first wrong floor of a chain (the floors above it follow from it).
  const misaligned = new Set();
  [...floorDocs].sort((a, b) => a.floor_number - b.floor_number).forEach((floor) => {
    const suggestion = suggestAlignment({
      floors: floorDocs, floorNumber: floor.floor_number, topology: floor.graph_topology, unitsPerMeter,
    });
    if (!suggestion || (suggestion.method === 'matched' && suggestion.matched < 2)) return;
    const current = alignmentOf(floor);
    const off = Math.hypot(suggestion.alignment.dx - current.dx, suggestion.alignment.dy - current.dy);
    if (off / unitsPerMeter < ALIGNMENT_TOLERANCE_METERS) return;
    misaligned.add(floor.floor_number);
    if (misaligned.has(suggestion.reference)) return;
    const shift = describeAlignment(suggestion.alignment, unitsPerMeter);
    add('warning', 'misaligned-floor', `Floor ${floor.floor_number} looks shifted from Floor ${suggestion.reference}`, `Its stairs and lifts line up ${shift === 'no shift' ? 'with no shift' : `when shifted ${shift}`}. Use “Line up with Floor ${suggestion.reference}” in the Map Editor.`, floor.floor_number, suggestion.pairs[0]?.node.id);
  });

  // Tidying up.
  floorDocs.forEach((floor) => {
    const unnamed = (floor.graph_topology?.nodes ?? []).filter(needsName);
    if (unnamed.length > 0) {
      add('info', 'unnamed', `${plural(unnamed.length, 'place')} on Floor ${floor.floor_number} still ${unnamed.length === 1 ? 'needs' : 'need'} a name`, 'Visitors search by name. Use “Label places” in the Map Editor.', floor.floor_number, unnamed[0].id);
    }
  });
  // One entry per elevator (a shaft has a node on every floor it serves).
  const shafts = new Set();
  nodes.filter((node) => node.type === 'elevator' && node.out_of_service === true).forEach((node) => {
    const key = node.transition_id ?? node.id;
    if (shafts.has(key)) return;
    shafts.add(key);
    add('info', 'out-of-service', `${labelOf(node)} is out of service`, 'Routes avoid it until it is back in service (Dashboard).', node.floor, node.id);
  });

  return summarize(issues, places.length);
};

function summarize(issues, placeCount) {
  const order = { error: 0, warning: 1, info: 2 };
  const sorted = issues.slice().sort((a, b) => (order[a.severity] - order[b.severity]) || ((a.floor ?? 0) - (b.floor ?? 0)));
  const counts = { error: 0, warning: 0, info: 0 };
  sorted.forEach((issue) => { counts[issue.severity] += 1; });
  return { issues: sorted, counts, placeCount };
}
