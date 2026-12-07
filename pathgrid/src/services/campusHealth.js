/**
 * Campus health check: can visitors actually get between the buildings of a
 * campus? Runs on the same routing graph visitors use (campusGraph.js).
 *
 * Issues use the map health format: { id, severity: 'error'|'warning'|'info',
 * kind, title, detail }.
 *
 * Pure: no React, no Firebase.
 */
import { filterGraph } from './aStarEngine';
import { createCampusSite } from './campusGraph';
import { validateSite } from './campusService';

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

/** Connected pieces of a graph: node id -> piece number. */
const piecesOf = ({ nodes, edges }) => {
  const parent = new Map(nodes.map((node) => [node.id, node.id]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let current = id;
    while (parent.get(current) !== root) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  edges.forEach((edge) => {
    if (!parent.has(edge.source) || !parent.has(edge.target)) return;
    const a = find(edge.source);
    const b = find(edge.target);
    if (a !== b) parent.set(a, b);
  });
  return new Map(nodes.map((node) => [node.id, find(node.id)]));
};

/**
 * Buildings that share no piece with the "main" piece (the one reaching the
 * most buildings).
 */
const cutOffBuildings = (graph, buildingIds) => {
  const piece = piecesOf(graph);
  const piecesByBuilding = new Map(buildingIds.map((id) => [id, new Set()]));
  graph.nodes.forEach((node) => {
    if (piecesByBuilding.has(node.building_id)) piecesByBuilding.get(node.building_id).add(piece.get(node.id));
  });
  const reach = new Map();
  piecesByBuilding.forEach((pieces) => pieces.forEach((p) => reach.set(p, (reach.get(p) ?? 0) + 1)));
  const main = [...reach.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return buildingIds.filter((id) => !piecesByBuilding.get(id).has(main));
};

/**
 * @param {object} params
 * @param {object} params.campus - campus document (connections, site_topology…)
 * @param {{ building, floors }[]} params.buildings - member buildings with their floors
 * @returns {{ issues: object[], counts: { error, warning, info } }}
 */
export const checkCampusHealth = ({ campus, buildings }) => {
  const issues = [];
  const add = (severity, kind, title, detail, key = issues.length) => {
    issues.push({
      id: `${kind}:${key}`, severity, kind, title, detail,
    });
  };
  const loaded = (buildings ?? []).filter((entry) => entry?.building?.building_id);
  const names = new Map(loaded.map(({ building }) => [building.building_id, building.building_name ?? building.building_id]));
  const nameOf = (id) => names.get(id) ?? id;
  const buildingIds = loaded.map(({ building }) => building.building_id);

  if (buildingIds.length >= 2) {
    let graph;
    try {
      ({ graph } = createCampusSite({ campus, buildings: loaded }));
    } catch (error) {
      add('error', 'broken-campus', 'The campus could not be put together', error.message);
      graph = null;
    }
    if (graph) {
      const walking = filterGraph(graph, false);
      const cutOff = cutOffBuildings(walking, buildingIds);
      // Only report the smaller side: with two buildings and no link, one message is enough.
      const lonely = cutOff.length < buildingIds.length ? cutOff : buildingIds.slice(1);
      lonely.forEach((id) => add(
        'error',
        'unreachable-building',
        `${nameOf(id)} cannot be reached from the rest of the campus`,
        'Connect one of its entrances to another building, or give it a door on the campus map and join that door to the paths.',
        id,
      ));
      const stepFree = filterGraph(graph, true);
      cutOffBuildings(stepFree, buildingIds)
        .filter((id) => !lonely.includes(id))
        .forEach((id) => add(
          'warning',
          'no-step-free-building',
          `No step-free route between ${nameOf(id)} and the rest of the campus`,
          'Mark a step-free connection or outdoor path, or check that its entrance is step-free.',
          id,
        ));
    }
  }

  // The outdoor site map: doors that lead nowhere, loose points, separate pieces.
  const site = campus?.site_topology;
  if ((site?.nodes?.length ?? 0) > 0) {
    const nodesByBuilding = new Map(loaded.map(({ building, floors }) => [
      building.building_id,
      new Set((floors ?? []).flatMap((floor) => (floor.graph_topology?.nodes ?? []).map((node) => node.id))),
    ]));
    validateSite(campus, { nodesByBuilding, buildingNames: names }).warnings
      // "No door yet" is covered by the reachability check above.
      .filter((message) => !message.includes('has no door on the campus map'))
      .forEach((message, i) => add('warning', 'site-door', message.replace(/^Campus map: /, ''), 'Open the campus map and pick the building’s entrance again.', i));

    const degree = new Map(site.nodes.map((node) => [node.id, 0]));
    site.edges.forEach((edge) => {
      if (degree.has(edge.source)) degree.set(edge.source, degree.get(edge.source) + 1);
      if (degree.has(edge.target)) degree.set(edge.target, degree.get(edge.target) + 1);
    });
    site.nodes.filter((node) => degree.get(node.id) === 0).forEach((node) => add(
      'warning', 'site-loose-point', `${node.name ?? node.id} on the campus map is not connected`, 'Join it to a path or delete it.', node.id,
    ));
    const connected = site.nodes.filter((node) => degree.get(node.id) > 0);
    const pieceOf = piecesOf({ nodes: connected, edges: site.edges });
    const pieces = new Set(connected.map((node) => pieceOf.get(node.id)));
    if (pieces.size > 1) {
      add('warning', 'site-pieces', `The campus map’s paths are in ${pieces.size} separate pieces`, 'Join the pieces with a path, or visitors cannot walk from one to the other outdoors.');
    }
  }

  (campus?.connections ?? []).filter((c) => c.out_of_service === true).forEach((c) => add(
    'info',
    'closed-connection',
    `The connection between ${nameOf(c.from.building_id)} and ${nameOf(c.to.building_id)} is closed`,
    'Routes avoid it until it is opened again.',
    c.id,
  ));

  const sorted = issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const counts = { error: 0, warning: 0, info: 0 };
  sorted.forEach((issue) => { counts[issue.severity] += 1; });
  return { issues: sorted, counts };
};
