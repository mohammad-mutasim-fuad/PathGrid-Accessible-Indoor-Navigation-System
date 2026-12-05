import {
  buildCampusGraph, campusNodeId, createCampusSite, isRoutableCampus, parseCampusNodeId,
} from './campusGraph';
import { findShortestPath } from './aStarEngine';
import { getSelectableLocations } from './routeUtils';
import {
  CAMPUS, ENGINEERING, LIBRARY, SITE_CAMPUS,
} from '../test-utils/campusFixtures';

const buildings = [ENGINEERING, LIBRARY];

test('campus node ids are namespaced by building', () => {
  expect(campusNodeId('LIB', 'R1')).toBe('LIB::R1');
  expect(parseCampusNodeId('LIB::R1')).toEqual({ buildingId: 'LIB', nodeId: 'R1' });
  expect(parseCampusNodeId('R1')).toBeNull();
});

test('a campus is routable with several buildings or any connection', () => {
  expect(isRoutableCampus(CAMPUS)).toBe(true);
  expect(isRoutableCampus({ building_ids: ['A'], connections: [] })).toBe(false);
  expect(isRoutableCampus({ building_ids: ['A'], connections: [{}] })).toBe(true);
  expect(isRoutableCampus(null)).toBe(false);
});

test('buildCampusGraph merges buildings and adds outdoor connections', () => {
  const graph = buildCampusGraph({ campus: CAMPUS, buildings });
  const reading = graph.nodes.find((n) => n.id === 'LIB::LIB_R1');
  expect(reading).toMatchObject({ local_id: 'LIB_R1', building_id: 'LIB', building_name: 'Library', floor: 1 });
  expect(graph.nodes.filter((n) => n.building_id === 'ENG_MAIN').length)
    .toBe(ENGINEERING.floors.reduce((sum, f) => sum + f.graph_topology.nodes.length, 0));
  // Indoor stair/elevator links of a building survive namespacing.
  expect(graph.edges.some((e) => e.type === 'elevator' && e.source.startsWith('ENG_MAIN::'))).toBe(true);
  expect(graph.edges.find((e) => e.type === 'outdoor')).toEqual({
    source: 'ENG_MAIN::N100',
    target: 'LIB::LIB_E1',
    weight: 120,
    type: 'outdoor',
    is_accessible: true,
    connection_id: 'C1',
    description: 'Covered walkway',
  });
  expect(graph.skippedConnections).toEqual([]);
});

test('closed connections and connections to missing places are skipped and reported', () => {
  const campus = {
    ...CAMPUS,
    connections: [
      { ...CAMPUS.connections[0], out_of_service: true },
      { ...CAMPUS.connections[0], id: 'C2', to: { building_id: 'LIB', node_id: 'GONE' } },
    ],
  };
  const graph = buildCampusGraph({ campus, buildings });
  expect(graph.edges.some((e) => e.type === 'outdoor')).toBe(false);
  expect(graph.skippedConnections).toEqual([{ id: 'C1', reason: 'closed' }, { id: 'C2', reason: 'missing place' }]);
});

test('createCampusSite indexes buildings by id', () => {
  const site = createCampusSite({ campus: CAMPUS, buildings });
  expect([...site.buildings.keys()]).toEqual(['ENG_MAIN', 'LIB']);
  expect(site.graph.nodes.length).toBeGreaterThan(3);
});

describe('routing across the campus', () => {
  const graph = buildCampusGraph({ campus: CAMPUS, buildings });

  test('a route leaves one building and enters the other, with directions', () => {
    const result = findShortestPath(graph, 'ENG_MAIN::N100', 'LIB::LIB_R1');
    expect(result.found).toBe(true);
    expect(result.path.map((n) => n.id)).toEqual(['ENG_MAIN::N100', 'LIB::LIB_E1', 'LIB::LIB_H1', 'LIB::LIB_R1']);
    expect(result.totalDistance).toBe(148);
    const leave = result.directions.find((s) => s.maneuver === 'change-building');
    expect(leave.instruction).toBe('Leave Engineering Complex at Main Entrance (West) and walk 120 m to Library, Library Entrance (Covered walkway)');
  });

  test('routes from upper floors use the building\u2019s stairs or elevators first', () => {
    const office = graph.nodes.find((n) => n.building_id === 'ENG_MAIN' && n.floor === 3 && n.type === 'room');
    const result = findShortestPath(graph, office.id, 'LIB::LIB_R1');
    expect(result.found).toBe(true);
    expect(result.directions.some((s) => s.maneuver === 'change-floor')).toBe(true);
    expect(result.directions.filter((s) => s.maneuver === 'change-building')).toHaveLength(1);
  });

  test('misleading coordinates across buildings never produce a longer route (admissible heuristic)', () => {
    // Two parallel connections; the one between far-apart coordinates is shorter in reality.
    const campus = {
      ...CAMPUS,
      connections: [
        { ...CAMPUS.connections[0], distance_m: 500 },
        {
          id: 'C2', from: { building_id: 'ENG_MAIN', node_id: 'N199' }, to: { building_id: 'LIB', node_id: 'LIB_E1' }, distance_m: 5, is_accessible: true,
        },
      ],
    };
    const g = buildCampusGraph({ campus, buildings });
    const result = findShortestPath(g, 'ENG_MAIN::N100', 'LIB::LIB_R1');
    const viaSide = result.path.some((n) => n.id === 'ENG_MAIN::N199');
    const direct = findShortestPath(g, 'ENG_MAIN::N100', 'ENG_MAIN::N199').totalDistance + 5 + 28;
    expect(viaSide).toBe(direct < 528);
    expect(result.totalDistance).toBe(Math.min(direct, 528));
  });

  test('wheelchair mode does not use connections with steps', () => {
    const campus = { ...CAMPUS, connections: [{ ...CAMPUS.connections[0], is_accessible: false }] };
    const g = buildCampusGraph({ campus, buildings });
    expect(findShortestPath(g, 'ENG_MAIN::N100', 'LIB::LIB_R1', false).found).toBe(true);
    expect(findShortestPath(g, 'ENG_MAIN::N100', 'LIB::LIB_R1', true).found).toBe(false);
  });

  test('an outdoor path between two entrances of one building is described as going outside', () => {
    const campus = {
      ...CAMPUS,
      building_ids: ['ENG_MAIN'],
      connections: [{
        id: 'C9', from: { building_id: 'ENG_MAIN', node_id: 'N100' }, to: { building_id: 'ENG_MAIN', node_id: 'N199' }, distance_m: 3, is_accessible: true,
      }],
    };
    const g = buildCampusGraph({ campus, buildings: [ENGINEERING] });
    const result = findShortestPath(g, 'ENG_MAIN::N100', 'ENG_MAIN::N199');
    expect(result.directions[0]).toMatchObject({ maneuver: 'outdoor' });
    expect(result.directions[0].instruction).toMatch(/^Go outside at Main Entrance \(West\) and walk 3 m to Side Entrance/);
  });
});

describe('outdoor site map (step 6b)', () => {
  const graph = buildCampusGraph({ campus: SITE_CAMPUS, buildings });

  test('site nodes join the graph as a hidden "Outdoors" level with door links', () => {
    const door = graph.nodes.find((n) => n.id === '__site__::D_LIB');
    expect(door).toMatchObject({ building_id: '__site__', building_name: 'Outdoors', floor: 0, hidden: true });
    expect(graph.edges).toContainEqual({
      source: 'LIB::LIB_E1', target: '__site__::D_LIB', weight: 0, type: 'door', is_accessible: true,
    });
    expect(isRoutableCampus({ building_ids: ['A'], connections: [], site_topology: { nodes: [{}] } })).toBe(true);
  });

  test('routes leave the building, follow the path and enter the other building', () => {
    const result = findShortestPath(graph, 'ENG_MAIN::N100', 'LIB::LIB_R1');
    expect(result.found).toBe(true);
    expect(result.totalDistance).toBe(70 + 28);
    const text = result.directions.map((s) => s.instruction);
    expect(text).toContain('Leave Engineering Complex at Main Entrance (West)');
    expect(text).toContain('Enter Library at Library Entrance');
    // The path point has a generic name, so directions aim at the next real place.
    expect(text.some((t) => /toward Library door/.test(t))).toBe(true);
    expect(text.some((t) => /Path point/.test(t))).toBe(false);
    expect(result.directions.map((s) => s.maneuver)).toEqual(expect.arrayContaining(['exit-building', 'enter-building']));
  });

  test('doors pointing at missing entrances are skipped and reported', () => {
    const campus = {
      ...SITE_CAMPUS,
      site_topology: {
        ...SITE_CAMPUS.site_topology,
        nodes: SITE_CAMPUS.site_topology.nodes.map((n) => (n.id === 'D_LIB' ? { ...n, node_id: 'GONE' } : n)),
      },
    };
    const g = buildCampusGraph({ campus, buildings });
    expect(g.skippedConnections).toEqual([{ id: 'D_LIB', reason: 'missing entrance' }]);
    expect(findShortestPath(g, 'ENG_MAIN::N100', 'LIB::LIB_R1').found).toBe(false);
  });

  test('createCampusSite adds the site map as a one-floor "Outdoors" view', () => {
    const site = createCampusSite({ campus: SITE_CAMPUS, buildings });
    const outdoors = site.buildings.get('__site__');
    expect(outdoors.building).toMatchObject({ building_name: 'Outdoors', canvas_width: 1000, canvas_height: 800 });
    expect(outdoors.floors).toHaveLength(1);
    expect(outdoors.floors[0].graph_topology).toBe(SITE_CAMPUS.site_topology);
  });

  test('site nodes are never offered as visitor places', () => {
    expect(getSelectableLocations(graph).some((l) => l.id.startsWith('__site__::'))).toBe(false);
  });
});
