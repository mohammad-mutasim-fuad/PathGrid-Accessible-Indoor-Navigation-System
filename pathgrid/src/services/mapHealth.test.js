import { checkMapHealth } from './mapHealth';

const node = (id, type, extra = {}) => ({
  id, name: id, x: 0, y: 0, type, ...extra,
});
const edge = (source, target, extra = {}) => ({
  source, target, weight: 5, type: 'corridor', is_accessible: true, ...extra,
});
const floor = (n, nodes, edges = []) => ({ floor_number: n, graph_topology: { nodes, edges } });

const kinds = (result) => result.issues.map((issue) => `${issue.severity}:${issue.kind}:${issue.nodeId ?? ''}`);

test('a healthy building reports nothing serious', () => {
  const result = checkMapHealth({
    building: {},
    floors: [floor(1, [node('E', 'entrance'), node('C', 'corridor'), node('Lab', 'room')], [edge('E', 'C'), edge('C', 'Lab')])],
  });
  expect(result.counts).toEqual({ error: 0, warning: 0, info: 0 });
  expect(result.placeCount).toBe(2);
});

test('no entrance is a blocking problem', () => {
  const result = checkMapHealth({ building: {}, floors: [floor(1, [node('Lab', 'room'), node('C', 'corridor')], [edge('Lab', 'C')])] });
  expect(kinds(result)).toContain('error:no-entrance:');
});

test('places with no path to an entrance cannot be reached; loose points are flagged', () => {
  const result = checkMapHealth({
    building: {},
    floors: [floor(1, [
      node('E', 'entrance'), node('C1', 'corridor'), node('Office', 'room'),
      node('Island', 'room'), node('C2', 'corridor'), node('Loose', 'corridor'),
    ], [edge('E', 'C1'), edge('C1', 'Office'), edge('Island', 'C2')])],
  });
  expect(kinds(result)).toEqual(expect.arrayContaining(['error:unreachable:Island', 'warning:loose-point:Loose']));
  expect(kinds(result)).not.toContain('error:unreachable:Office');
});

test('places reachable only by stairs have no step-free route; a building with only stepped entrances says so', () => {
  const floors = [
    floor(1, [node('E', 'entrance'), node('S1', 'stairs', { transition_id: 'ST' })], [edge('E', 'S1')]),
    floor(2, [node('S2', 'stairs', { transition_id: 'ST' }), node('Library', 'room')], [edge('S2', 'Library')]),
  ];
  expect(kinds(checkMapHealth({ building: {}, floors }))).toContain('warning:no-step-free-route:Library');

  const stepped = [floor(1, [node('E', 'entrance', { is_accessible: false }), node('Lab', 'room')], [edge('E', 'Lab')])];
  expect(kinds(checkMapHealth({ building: {}, floors: stepped }))).toContain('warning:no-step-free-entrance:');
});

test('stairs that are not linked to another floor, and empty floors, are warnings', () => {
  const result = checkMapHealth({
    building: {},
    floors: [
      floor(1, [node('E', 'entrance'), node('S1', 'stairs'), node('Lab', 'room')], [edge('E', 'S1'), edge('E', 'Lab')]),
      floor(2, []),
    ],
  });
  expect(kinds(result)).toEqual(expect.arrayContaining(['warning:unlinked-vertical:S1', 'warning:empty-floor:']));
  expect(result.issues.find((i) => i.kind === 'empty-floor').floor).toBe(2);
});

test('unnamed places and out-of-service elevators are tips; an elevator shaft is listed once', () => {
  const result = checkMapHealth({
    building: {},
    floors: [
      floor(1, [
        node('E', 'entrance'), node('R1', 'room', { name: 'Room 1' }),
        node('L1', 'elevator', { transition_id: 'EL', out_of_service: true }),
      ], [edge('E', 'R1'), edge('E', 'L1')]),
      floor(2, [node('L2', 'elevator', { transition_id: 'EL', out_of_service: true }), node('Hall', 'room')], [edge('L2', 'Hall')]),
    ],
  });
  const unnamed = result.issues.find((i) => i.kind === 'unnamed');
  expect(unnamed).toMatchObject({ severity: 'info', floor: 1, nodeId: 'R1', title: '1 place on Floor 1 still needs a name' });
  expect(result.issues.filter((i) => i.kind === 'out-of-service')).toHaveLength(1);
});

test('issues are sorted most serious first; broken data is reported, not thrown', () => {
  const result = checkMapHealth({
    building: {},
    floors: [floor(1, [node('Lab', 'room', { name: 'Room 2' }), node('Loose', 'corridor')], [])],
  });
  const order = result.issues.map((i) => i.severity);
  expect(order).toEqual([...order].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));

  const broken = checkMapHealth({ building: {}, floors: [floor(1, [node('X', 'room')]), floor(2, [node('X', 'room')])] });
  expect(broken.issues[0]).toMatchObject({ severity: 'error', kind: 'broken-graph' });
  expect(checkMapHealth({ building: {}, floors: [] }).issues[0].kind).toBe('no-floors');
});
