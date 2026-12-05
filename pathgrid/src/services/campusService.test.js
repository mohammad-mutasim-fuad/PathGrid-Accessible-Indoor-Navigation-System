import {
  campusOfBuilding,
  connectablePlaces,
  emptyCampus,
  endpointLabel,
  indexBuildingNodes,
  makeCampusId,
  nextConnectionId,
  validateCampus,
} from './campusService';

const floorsByBuilding = {
  ENG: [{ floor_number: 1, graph_topology: { nodes: [{ id: 'E1', name: 'Main Entrance', type: 'entrance' }, { id: 'H1', type: 'corridor' }, { id: 'R1', name: 'Lab', type: 'room' }] } }],
  LIB: [{ floor_number: 1, graph_topology: { nodes: [{ id: 'L1', name: 'East Door', type: 'entrance' }] } }],
};
const nodesByBuilding = indexBuildingNodes(floorsByBuilding);
const buildingNames = new Map([['ENG', 'Engineering'], ['LIB', 'Library']]);
const connection = (overrides = {}) => ({
  id: 'C1',
  from: { building_id: 'ENG', node_id: 'E1' },
  to: { building_id: 'LIB', node_id: 'L1' },
  distance_m: 120,
  is_accessible: true,
  ...overrides,
});
const campus = (overrides = {}) => ({
  campus_id: 'MAIN', campus_name: 'Main', building_ids: ['ENG', 'LIB'], connections: [connection()], ...overrides,
});

test('campus ids are made from names', () => {
  expect(makeCampusId('Main Campus (North)')).toBe('MAIN_CAMPUS_NORTH');
  expect(makeCampusId('  Café — Süd  ')).toBe('CAFE_SUD');
  expect(makeCampusId('')).toBe('');
  expect(emptyCampus('City Hospital', ['A', 'A'])).toEqual({
    campus_id: 'CITY_HOSPITAL', campus_name: 'City Hospital', building_ids: ['A'], connections: [],
  });
});

test('connection ids are sequential and fill gaps', () => {
  expect(nextConnectionId([])).toBe('C1');
  expect(nextConnectionId([{ id: 'C1' }, { id: 'C3' }])).toBe('C2');
});

test('a valid campus has no errors or warnings', () => {
  expect(validateCampus(campus(), { nodesByBuilding, buildingNames })).toEqual({ errors: [], warnings: [] });
});

test('blocking problems are reported in plain language', () => {
  const { errors } = validateCampus(campus({
    campus_id: 'main campus',
    campus_name: ' ',
    building_ids: ['ENG', 'ENG'],
    connections: [
      connection({ to: { building_id: 'GYM', node_id: 'G1' } }),
      connection({ id: 'C1', distance_m: 0 }),
      connection({ id: 'C3', to: { building_id: 'ENG', node_id: 'E1' } }),
      connection({ id: 'C4', from: { building_id: 'LIB', node_id: 'L1' }, to: { building_id: 'ENG', node_id: 'E1' } }),
      connection({ id: 'C5', from: { building_id: 'ENG' } }),
    ],
  }), { buildingNames });
  expect(errors).toEqual(expect.arrayContaining([
    expect.stringMatching(/capital letters, digits and underscores/),
    'Give the campus a name.',
    'A building is listed twice.',
    'Connection 1: GYM is not part of this campus.',
    'Connection 2 needs a unique ID.',
    expect.stringMatching(/Connection 2: the distance must be above 0/),
    'Connection 3 connects a place to itself.',
    'Connection 4 duplicates another connection between the same places.',
    'Connection 5: choose a building and a place at both ends.',
  ]));
});

test('a building can belong to one campus only', () => {
  const others = [{ campus_id: 'SOUTH', campus_name: 'South Campus', building_ids: ['LIB'] }];
  expect(validateCampus(campus(), { otherCampuses: others, buildingNames }).errors)
    .toContain('Library already belongs to South Campus. A building can be in one campus only.');
  // The campus itself is ignored in the list of others.
  expect(validateCampus(campus(), { otherCampuses: [campus()] }).errors).toEqual([]);
});

test('connections to places that no longer exist are warnings, not errors', () => {
  const { errors, warnings } = validateCampus(
    campus({ connections: [connection({ to: { building_id: 'LIB', node_id: 'GONE' } })] }),
    { nodesByBuilding, buildingNames },
  );
  expect(errors).toEqual([]);
  expect(warnings).toEqual(['Connection 1: "GONE" no longer exists in Library. Routes ignore this connection until it is fixed.']);
});

test('connectable places list entrances first and skip walkway points', () => {
  expect(connectablePlaces(floorsByBuilding.ENG).map((p) => [p.id, p.label, p.isEntrance])).toEqual([
    ['E1', 'Main Entrance (Floor 1)', true],
    ['R1', 'Lab (Floor 1)', false],
  ]);
  expect(connectablePlaces(undefined)).toEqual([]);
});

test('endpoint labels and campus lookup', () => {
  expect(endpointLabel({ building_id: 'ENG', node_id: 'E1' }, { buildingNames, nodesByBuilding }))
    .toBe('Engineering · Main Entrance (Floor 1)');
  expect(endpointLabel({ building_id: 'X', node_id: 'Y' })).toBe('X · Y');
  expect(campusOfBuilding([campus()], 'LIB').campus_id).toBe('MAIN');
  expect(campusOfBuilding([campus()], 'GYM')).toBeNull();
});
