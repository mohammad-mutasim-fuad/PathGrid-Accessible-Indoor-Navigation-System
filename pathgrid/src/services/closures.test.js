import {
  activeClosures,
  applyClosures,
  buildVisitorNotices,
  describeClosure,
  formatUntil,
  isActive,
  localDay,
  nextClosureId,
  noticesForPlace,
  validateClosure,
} from './closures';

const TODAY = '2026-12-08';
const elevatorClosure = {
  id: 'X1', kind: 'elevator', elevator: 'ELEV_2', reason: 'Maintenance', until: '2026-12-12',
};
const pathClosure = {
  id: 'X2', kind: 'path', path: { floor: 1, source: 'A', target: 'B' }, reason: 'Cleaning', until: null,
};
const notice = {
  id: 'X3', kind: 'notice', place: 'LIB', reason: 'Closed today for an event', until: TODAY,
};

test('localDay is YYYY-MM-DD in local time', () => {
  expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
});

test('a closure applies up to and including its last day, or until removed', () => {
  expect(isActive(elevatorClosure, '2026-12-12')).toBe(true);
  expect(isActive(elevatorClosure, '2026-12-13')).toBe(false);
  expect(isActive(pathClosure, '2099-01-01')).toBe(true);
  expect(activeClosures([elevatorClosure, pathClosure, notice, { kind: 'bogus' }], '2026-12-13').map((c) => c.id)).toEqual(['X2']);
  expect(activeClosures(undefined)).toEqual([]);
});

test('validation explains what is missing', () => {
  expect(validateClosure(elevatorClosure, TODAY)).toEqual([]);
  expect(validateClosure({ kind: 'elevator', reason: 'x' }, TODAY)).toEqual(['Choose the elevator.']);
  expect(validateClosure({ kind: 'path', path: { floor: 1 }, reason: 'x' }, TODAY)).toEqual(['Choose the path.']);
  expect(validateClosure({ kind: 'notice', reason: '  ' }, TODAY)).toEqual(['Say why, so visitors know (e.g. “Maintenance”).']);
  expect(validateClosure({ ...elevatorClosure, until: '2026-12-01' }, TODAY)).toEqual(['The end date has already passed.']);
  expect(validateClosure({ ...elevatorClosure, until: '12/12/2026' }, TODAY)).toEqual(['The end date is not valid.']);
  expect(validateClosure({ kind: 'x', reason: 'y' }, TODAY)).toEqual(['Choose what is closed.']);
});

test('nextClosureId picks the first free id', () => {
  expect(nextClosureId([{ id: 'X1' }, { id: 'X3' }])).toBe('X2');
  expect(nextClosureId([])).toBe('X1');
});

test('applyClosures switches off closed elevators (whole shaft) and paths (either direction)', () => {
  const floors = [{
    floor_number: 1,
    graph_topology: {
      nodes: [
        { id: 'E2a', type: 'elevator', transition_id: 'ELEV_2' },
        { id: 'E1a', type: 'elevator', transition_id: 'ELEV_1' },
        { id: 'A', type: 'corridor' },
      ],
      edges: [{ source: 'B', target: 'A' }, { source: 'A', target: 'C' }],
    },
  }];
  const [floor] = applyClosures(floors, [elevatorClosure, pathClosure, notice], TODAY);
  expect(floor.graph_topology.nodes.map((n) => n.out_of_service === true)).toEqual([true, false, false]);
  expect(floor.graph_topology.edges.map((e) => e.out_of_service === true)).toEqual([true, false]);
  // Ended closures and notices change nothing (same floors back).
  expect(applyClosures(floors, [{ ...elevatorClosure, until: '2026-01-01' }, notice], TODAY)).toBe(floors);
});

test('visitors read plain sentences', () => {
  expect(formatUntil(null)).toBe('until further notice');
  expect(formatUntil('2026-12-12', 'en-GB')).toMatch(/^until Sat,? 12 Dec$/);
  const names = { ELEV_2: 'Elevator 2 (East)', A: 'Hallway A', B: 'Hallway B', LIB: 'Library' };
  const nameOf = (id) => names[id] ?? id;
  expect(describeClosure(elevatorClosure, nameOf)).toMatch(/^Elevator 2 \(East\) is closed until .*: Maintenance\.$/);
  expect(describeClosure(pathClosure, nameOf)).toBe('The way between Hallway A and Hallway B is closed until further notice: Cleaning.');
  expect(describeClosure(notice, nameOf)).toMatch(/^Library: Closed today for an event \(until .*\)\.$/);
  expect(describeClosure({ kind: 'notice', reason: 'Fire drill at 10:00', until: null })).toBe('Fire drill at 10:00 (until further notice).');
});

test('visitor notices name things from the map, with the building on a campus', () => {
  const floors = [{
    floor_number: 1,
    graph_topology: { nodes: [{ id: 'E2a', type: 'elevator', transition_id: 'ELEV_2', name: 'Elevator 2' }, { id: 'LIB', name: 'Library', type: 'room' }], edges: [] },
  }];
  const building = { building_id: 'ENG', building_name: 'Engineering', closures: [elevatorClosure, notice] };
  const single = buildVisitorNotices([{ building, floors }], TODAY);
  expect(single.map((n) => n.text)).toEqual([
    expect.stringMatching(/^Elevator 2 is closed/),
    expect.stringMatching(/^Library: Closed today/),
  ]);
  expect(single[1]).toMatchObject({ key: 'ENG:X3', buildingId: 'ENG', place: 'LIB', kind: 'notice' });
  const campus = buildVisitorNotices([{ building, floors }, { building: { building_id: 'ART', closures: [] }, floors: [] }], TODAY);
  expect(campus[0].text).toMatch(/^Engineering: Elevator 2 is closed/);
  expect(noticesForPlace([notice, elevatorClosure], 'LIB', TODAY)).toEqual([notice]);
});
