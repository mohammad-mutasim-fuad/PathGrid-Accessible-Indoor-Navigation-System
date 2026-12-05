/**
 * Campus-wide routing graph (roadmap step 7).
 *
 * Node ids are only unique within a building, so every node of a campus
 * graph gets a namespaced id "<building_id>::<node_id>" and keeps:
 *   building_id, building_name, local_id (its id inside the building)
 * Campus connections become edges of type 'outdoor' weighted by their
 * walking distance; closed connections and connections to places that no
 * longer exist are left out (and reported).
 */
import { buildBuildingGraph } from './graphBuilder';
import { isBuildingDoor, SITE_ID } from './campusService';

/** Name of the outdoor site map in building pickers and directions. */
export const SITE_NAME = 'Outdoors';

const SEPARATOR = '::';

/** "ENG_MAIN" + "N100" -> "ENG_MAIN::N100" */
export const campusNodeId = (buildingId, nodeId) => `${buildingId}${SEPARATOR}${nodeId}`;

/** "ENG_MAIN::N100" -> { buildingId: "ENG_MAIN", nodeId: "N100" } (null if not namespaced). */
export const parseCampusNodeId = (id) => {
  const index = typeof id === 'string' ? id.indexOf(SEPARATOR) : -1;
  return index > 0 ? { buildingId: id.slice(0, index), nodeId: id.slice(index + SEPARATOR.length) } : null;
};

/** True when a campus has something to route across (several buildings, a connection or a site map). */
export const isRoutableCampus = (campus) => Boolean(campus)
  && ((campus.building_ids?.length ?? 0) > 1 || (campus.connections?.length ?? 0) > 0
    || (campus.site_topology?.nodes?.length ?? 0) > 0);

/**
 * @param {object} params
 * @param {object} params.campus - campus document (see campusService)
 * @param {{ building: object, floors: object[] }[]} params.buildings - loaded member buildings
 * @returns {{ nodes: object[], edges: object[], skippedConnections: { id: string, reason: string }[] }}
 */
export const buildCampusGraph = ({ campus, buildings }) => {
  const nodes = [];
  const edges = [];
  const ids = new Set();
  const skippedConnections = [];

  (buildings ?? []).forEach(({ building, floors }) => {
    const buildingId = building.building_id;
    const graph = buildBuildingGraph(floors ?? [], building.transition_weights);
    graph.nodes.forEach((node) => {
      const id = campusNodeId(buildingId, node.id);
      ids.add(id);
      nodes.push({
        ...node,
        id,
        local_id: node.id,
        building_id: buildingId,
        building_name: building.building_name ?? buildingId,
      });
    });
    graph.edges.forEach((edge) => {
      edges.push({ ...edge, source: campusNodeId(buildingId, edge.source), target: campusNodeId(buildingId, edge.target) });
    });
  });

  // Outdoor site map (step 6b): its own "building" with floor 0. Building
  // doors are joined to that building's entrance by a zero-length door edge.
  const site = campus?.site_topology;
  if ((site?.nodes?.length ?? 0) > 0) {
    site.nodes.forEach((node) => {
      const id = campusNodeId(SITE_ID, node.id);
      ids.add(id);
      nodes.push({
        ...node,
        id,
        local_id: node.id,
        building_id: SITE_ID,
        building_name: SITE_NAME,
        floor: 0,
        // Routable, but visitors pick the real entrance inside the building.
        hidden: true,
      });
    });
    (site.edges ?? []).forEach((edge) => {
      edges.push({ ...edge, source: campusNodeId(SITE_ID, edge.source), target: campusNodeId(SITE_ID, edge.target) });
    });
    site.nodes.filter(isBuildingDoor).forEach((door) => {
      const inside = campusNodeId(door.building_id, door.node_id);
      if (!ids.has(inside)) {
        skippedConnections.push({ id: door.id, reason: 'missing entrance' });
        return;
      }
      edges.push({
        source: inside,
        target: campusNodeId(SITE_ID, door.id),
        weight: 0,
        type: 'door',
        is_accessible: door.is_accessible !== false,
      });
    });
  }

  (campus?.connections ?? []).forEach((connection) => {
    const source = campusNodeId(connection.from?.building_id, connection.from?.node_id);
    const target = campusNodeId(connection.to?.building_id, connection.to?.node_id);
    if (connection.out_of_service === true) {
      skippedConnections.push({ id: connection.id, reason: 'closed' });
      return;
    }
    if (!ids.has(source) || !ids.has(target)) {
      skippedConnections.push({ id: connection.id, reason: 'missing place' });
      return;
    }
    edges.push({
      source,
      target,
      weight: connection.distance_m,
      type: 'outdoor',
      is_accessible: connection.is_accessible !== false,
      connection_id: connection.id,
      ...(connection.description ? { description: connection.description } : {}),
    });
  });

  return { nodes, edges, skippedConnections };
};

/**
 * What the visitor map needs for a campus: the campus, its loaded buildings
 * by id (each { building, floors }) and the combined routing graph.
 *
 * @param {{ campus: object, buildings: { building, floors }[] }} loaded - from dbService.loadCampusForBuilding
 */
export const createCampusSite = ({ campus, buildings }) => {
  const entries = new Map((buildings ?? []).map((entry) => [entry.building.building_id, entry]));
  // The site map is shown like a one-floor building called "Outdoors".
  if ((campus?.site_topology?.nodes?.length ?? 0) > 0) {
    entries.set(SITE_ID, {
      building: {
        building_id: SITE_ID,
        building_name: SITE_NAME,
        default_floor: 0,
        ...(campus.site_canvas_width ? { canvas_width: campus.site_canvas_width, canvas_height: campus.site_canvas_height } : {}),
      },
      floors: [{
        floor_number: 0,
        floor_plan_image_url: campus.site_plan_image_url ?? '',
        graph_topology: campus.site_topology,
      }],
    });
  }
  return { campus, buildings: entries, graph: buildCampusGraph({ campus, buildings }) };
};
