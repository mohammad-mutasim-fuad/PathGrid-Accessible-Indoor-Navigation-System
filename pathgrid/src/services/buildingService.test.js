import {
  makeBuildingId,
  MAX_NEW_FLOORS,
  newBuildingDocuments,
  newFloorNumbers,
  removeBuildingFromCampus,
  validateBuildingDetails,
  validateNewBuilding,
} from './buildingService';

const valid = {
  building_id: 'MAIN_COLLEGE', building_name: 'Main College Building', floorCount: 5, firstFloor: 0,
};

test('makeBuildingId turns a name into a safe ID', () => {
  expect(makeBuildingId('Main College Building (A)')).toBe('MAIN_COLLEGE_BUILDING_A');
  expect(makeBuildingId('  Helen G. Drinan Hall  ')).toBe('HELEN_G_DRINAN_HALL');
  expect(makeBuildingId('Café – Lefavour')).toBe('CAFE_LEFAVOUR');
  expect(makeBuildingId('')).toBe('');
  expect(makeBuildingId('x'.repeat(80))).toHaveLength(60);
});

test('newFloorNumbers counts from 0 or 1', () => {
  expect(newFloorNumbers(3, 1)).toEqual([1, 2, 3]);
  expect(newFloorNumbers(3, 0)).toEqual([0, 1, 2]);
});

describe('validateNewBuilding', () => {
  test('accepts a complete building', () => {
    expect(validateNewBuilding(valid, [{ building_id: 'ENG_MAIN' }])).toEqual([]);
  });

  test('explains every problem', () => {
    expect(validateNewBuilding({ ...valid, building_name: '  ' })).toEqual(['Give the building a name.']);
    expect(validateNewBuilding({ ...valid, building_id: 'main' })[0]).toMatch(/capital letters/);
    expect(validateNewBuilding({ ...valid, building_id: '_X' })[0]).toMatch(/capital letters/);
    expect(validateNewBuilding(valid, [{ building_id: 'MAIN_COLLEGE' }])[0]).toMatch(/already exists/);
    expect(validateNewBuilding({ ...valid, floorCount: 0 })[0]).toMatch(/from 1 to 100/);
    expect(validateNewBuilding({ ...valid, floorCount: MAX_NEW_FLOORS + 1 })[0]).toMatch(/from 1 to 100/);
    expect(validateNewBuilding({ ...valid, floorCount: 2.5 })[0]).toMatch(/whole number/);
    expect(validateNewBuilding({ ...valid, firstFloor: 2 })[0]).toMatch(/numbered from 0 or from 1/);
    expect(validateNewBuilding({ ...valid, building_name: 'n'.repeat(201) })[0]).toMatch(/too long/);
  });
});

test('newBuildingDocuments: the building plus one empty floor per floor, lowest floor first', () => {
  const { building, floors } = newBuildingDocuments({ ...valid, building_name: '  Main College Building ' });
  expect(building).toEqual({
    building_id: 'MAIN_COLLEGE', building_name: 'Main College Building', total_floors: 4, default_floor: 0,
  });
  expect(floors.map((f) => f.floor_number)).toEqual([0, 1, 2, 3, 4]);
  expect(floors[0]).toEqual({
    building_id: 'MAIN_COLLEGE', floor_number: 0, floor_plan_image_url: '', graph_topology: { nodes: [], edges: [] },
  });
});

test('validateBuildingDetails checks the name and that the default floor exists', () => {
  expect(validateBuildingDetails({ building_name: 'Library', default_floor: 2 }, [1, 2])).toEqual([]);
  expect(validateBuildingDetails({ building_name: '' }, [1])).toEqual(['Give the building a name.']);
  expect(validateBuildingDetails({ building_name: 'Library', default_floor: 7 }, [1, 2])[0]).toMatch(/one of the building’s floors/);
});

test('removeBuildingFromCampus drops membership, connections and site doors with their paths', () => {
  const campus = {
    campus_id: 'MAIN',
    campus_name: 'Main',
    building_ids: ['A', 'B', 'C'],
    connections: [
      { id: 'C1', from: { building_id: 'A', node_id: 'n1' }, to: { building_id: 'B', node_id: 'n2' }, distance_m: 50 },
      { id: 'C2', from: { building_id: 'B', node_id: 'n2' }, to: { building_id: 'C', node_id: 'n3' }, distance_m: 40 },
    ],
    site_topology: {
      nodes: [
        { id: 'P1', type: 'corridor', x: 0, y: 0 },
        { id: 'D1', type: 'entrance', building_id: 'A', node_id: 'n1', x: 5, y: 0 },
        { id: 'D2', type: 'entrance', building_id: 'B', node_id: 'n2', x: 9, y: 0 },
      ],
      edges: [{ source: 'P1', target: 'D1', weight: 5 }, { source: 'P1', target: 'D2', weight: 9 }],
    },
  };
  const result = removeBuildingFromCampus(campus, 'A');
  expect(result.campus.building_ids).toEqual(['B', 'C']);
  expect(result.campus.connections.map((c) => c.id)).toEqual(['C2']);
  expect(result.campus.site_topology.nodes.map((n) => n.id)).toEqual(['P1', 'D2']);
  expect(result.campus.site_topology.edges).toEqual([{ source: 'P1', target: 'D2', weight: 9 }]);
  expect(result).toMatchObject({ removedConnections: 1, removedDoors: 1 });
  // The original is untouched; campuses without a site map stay without one.
  expect(campus.building_ids).toHaveLength(3);
  expect(removeBuildingFromCampus({ building_ids: ['A'], connections: [] }, 'A').campus.site_topology).toBeUndefined();
});
