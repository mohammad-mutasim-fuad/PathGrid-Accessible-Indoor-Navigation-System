import {
  buildMapUrl,
  describeRouteFailure,
  formatDistance,
  EDITOR_MIN_CANVAS,
  getCanvasSize,
  getFloorGraph,
  getNextRouteFloor,
  getNextRouteLevel,
  getRouteLevels,
  getPathSegmentsForFloor,
  getRouteFloors,
  getSelectableLocations,
  groupLocationsByFloor,
  parseQrParams,
  routeSignature,
  withQrStartLocation,
} from './routeUtils';

const n = (id, floor, extra = {}) => ({ id, floor, x: 0, y: 0, type: 'corridor', ...extra });

describe('parseQrParams', () => {
  test('reads building, floor and start', () => {
    expect(parseQrParams('?building=ENG_MAIN&floor=2&start=N201')).toEqual({
      buildingId: 'ENG_MAIN', floor: 2, startNodeId: 'N201', targetNodeId: null,
    });
  });

  test('accepts the PRD startNode spelling and URLSearchParams input', () => {
    expect(parseQrParams(new URLSearchParams('startNode=N101')).startNodeId).toBe('N101');
  });

  test('returns nulls for missing or invalid values', () => {
    expect(parseQrParams('?floor=abc&start=%20')).toEqual({
      buildingId: null, floor: null, startNodeId: null, targetNodeId: null,
    });
    expect(parseQrParams(undefined).startNodeId).toBeNull();
  });

  test('only whole-number floors are accepted', () => {
    expect(parseQrParams('?floor=2abc').floor).toBeNull();
    expect(parseQrParams('?floor=1.5').floor).toBeNull();
    expect(parseQrParams('?floor=99999').floor).toBeNull();
    expect(parseQrParams('?floor=%202%20').floor).toBe(2);
    expect(parseQrParams('?floor=-1').floor).toBe(-1);
    expect(parseQrParams('?floor=0').floor).toBe(0);
  });
});

describe('withQrStartLocation', () => {
  const graph = {
    nodes: [
      n('R1', 1, { name: 'Lab', type: 'room' }),
      n('E2', 2, { name: 'Elevator', type: 'elevator' }),
      n('S1', 1, { type: 'stairs', is_accessible: false }),
    ],
  };
  const locations = getSelectableLocations(graph);

  test('adds an existing non-room QR start node in floor/name order', () => {
    expect(withQrStartLocation(locations, graph, 'S1').map((l) => [l.id, l.name, l.isAccessible])).toEqual([
      ['R1', 'Lab', true], ['S1', 'S1', false],
    ]);
    expect(withQrStartLocation(locations, graph, 'E2').map((l) => l.id)).toEqual(['R1', 'E2']);
  });

  test('leaves the list unchanged for missing, unknown or already-listed ids', () => {
    expect(withQrStartLocation(locations, graph, null)).toBe(locations);
    expect(withQrStartLocation(locations, graph, 'NOPE')).toBe(locations);
    expect(withQrStartLocation(locations, graph, 'R1')).toBe(locations);
    expect(withQrStartLocation(locations, null, 'E2')).toBe(locations);
  });
});

describe('location helpers', () => {
  const graph = {
    nodes: [
      n('R2', 2, { name: 'Alpha', type: 'room' }),
      n('H1', 1, { type: 'corridor' }),
      n('R1b', 1, { name: 'Zeta', type: 'room', is_accessible: false }),
      n('R1a', 1, { name: 'Entrance', type: 'entrance' }),
      n('E1', 1, { type: 'elevator' }),
    ],
    edges: [{ source: 'H1', target: 'R1a' }, { source: 'R1a', target: 'R2' }],
  };

  test('only selectable types, sorted by floor then name', () => {
    expect(getSelectableLocations(graph).map((l) => [l.id, l.isAccessible])).toEqual([
      ['R1a', true], ['R1b', false], ['R2', true],
    ]);
    expect(getSelectableLocations(null)).toEqual([]);
  });

  test('groups by floor', () => {
    const groups = groupLocationsByFloor(getSelectableLocations(graph));
    expect(groups.map((g) => [g.floor, g.locations.length])).toEqual([[1, 2], [2, 1]]);
  });

  test('getFloorGraph keeps only same-floor nodes and edges', () => {
    const { nodes, edges } = getFloorGraph(graph, 1);
    expect(nodes).toHaveLength(4);
    expect(edges).toEqual([{ source: 'H1', target: 'R1a' }]);
  });
});

describe('route helpers', () => {
  const path = [n('A', 1), n('B', 1), n('E1', 1), n('E2', 2), n('E3', 3), n('T', 3)];

  test('getRouteFloors lists floors in travel order', () => {
    expect(getRouteFloors(path)).toEqual([1, 2, 3]);
    expect(getRouteFloors([])).toEqual([]);
  });

  test('getNextRouteFloor finds the continuation floor', () => {
    expect(getNextRouteFloor(path, 1)).toBe(2);
    expect(getNextRouteFloor(path, 2)).toBe(3);
    expect(getNextRouteFloor(path, 3)).toBeNull();
    expect(getNextRouteFloor(path, 9)).toBeNull();
  });

  test('getPathSegmentsForFloor skips vertical transitions', () => {
    expect(getPathSegmentsForFloor(path, 1).map(([a, b]) => `${a.id}-${b.id}`)).toEqual(['A-B', 'B-E1']);
    expect(getPathSegmentsForFloor(path, 2)).toEqual([]);
  });

  test('routeSignature identifies the node sequence', () => {
    expect(routeSignature({ found: true, path })).toBe('A>B>E1>E2>E3>T');
    expect(routeSignature({ found: false, path: [] })).toBe('');
    expect(routeSignature(null)).toBe('');
  });
});

describe('getCanvasSize', () => {
  test('prefers building metadata', () => {
    expect(getCanvasSize({ canvas_width: 800, canvas_height: 500 }, [])).toEqual({ width: 800, height: 500 });
  });

  test('falls back to node extents plus padding', () => {
    expect(getCanvasSize({}, [{ x: 100, y: 40 }, { x: 300, y: 200 }])).toEqual({ width: 360, height: 260 });
    expect(getCanvasSize(null, [])).toEqual({ width: 1000, height: 600 });
  });
});

describe('formatting', () => {
  test('formatDistance', () => {
    expect(formatDistance(42.4)).toBe('42 m');
    expect(formatDistance(Infinity)).toBe('—');
  });

  test('describeRouteFailure explains wheelchair-specific failures', () => {
    const fail = { found: false };
    const start = { name: 'Lobby', is_accessible: true };
    expect(describeRouteFailure(fail, {
      isWheelchairMode: true, startNode: start, targetNode: { name: 'Server Room', is_accessible: false },
    })).toBe('Server Room is not step-free accessible.');
    expect(describeRouteFailure(fail, {
      isWheelchairMode: true, startNode: start, targetNode: { name: 'Lab', is_accessible: true },
    })).toMatch(/No step-free route from Lobby to Lab/);
    expect(describeRouteFailure(fail, { isWheelchairMode: false, startNode: start, targetNode: { name: 'Lab' } }))
      .toMatch(/No route from Lobby to Lab/);
    expect(describeRouteFailure({ found: true }, {})).toBe('');
  });
});

describe('place details for visitors', () => {
  const graph = {
    nodes: [
      n('R1', 1, { name: 'Chemistry Lab', type: 'room', room_number: '301', category: 'lab' }),
      n('R2', 1, { name: 'Storage', type: 'room', hidden: true }),
      n('R3', 1, { name: 'Bio Lab', type: 'room' }),
    ],
    edges: [],
  };

  test('hidden places are not offered; labels include room numbers and sort by label', () => {
    expect(getSelectableLocations(graph).map((l) => [l.id, l.label, l.roomNumber, l.category])).toEqual([
      ['R3', 'Bio Lab', null, null],
      ['R1', 'Chemistry Lab · 301', '301', 'lab'],
    ]);
  });

  test('a hidden place can still be a QR start point', () => {
    const withStart = withQrStartLocation(getSelectableLocations(graph), graph, 'R2');
    expect(withStart.map((l) => l.id)).toContain('R2');
  });
});

describe('campus levels', () => {
  const a = (id, floor, building) => ({ id, floor, building_id: building, building_name: building === 'L' ? 'Library' : 'Eng' });
  const path = [a('1', 1, 'E'), a('2', 2, 'E'), a('3', 2, 'E'), a('4', 1, 'L'), a('5', 1, 'L')];

  test('levels and the next level follow buildings as well as floors', () => {
    expect(getRouteLevels(path)).toEqual([
      { buildingId: 'E', floor: 1, buildingName: 'Eng' },
      { buildingId: 'E', floor: 2, buildingName: 'Eng' },
      { buildingId: 'L', floor: 1, buildingName: 'Library' },
    ]);
    expect(getNextRouteLevel(path, 'E', 2)).toMatchObject({ buildingId: 'L', floor: 1 });
    expect(getNextRouteLevel(path, 'L', 1)).toBeNull();
    expect(getNextRouteLevel(path, 'X', 1)).toBeNull();
    expect(getRouteFloors(path, 'E')).toEqual([1, 2]);
    expect(getRouteFloors(path, 'L')).toEqual([1]);
  });

  test('floor graphs and drawable segments can be limited to one building', () => {
    expect(getPathSegmentsForFloor(path, 1, 'L').map(([x, y]) => [x.id, y.id])).toEqual([['4', '5']]);
    expect(getPathSegmentsForFloor(path, 1)).toHaveLength(1);
    const graph = { nodes: path, edges: [{ source: '4', target: '5' }, { source: '1', target: '4' }] };
    expect(getFloorGraph(graph, 1, 'L')).toEqual({ nodes: [path[3], path[4]], edges: [{ source: '4', target: '5' }] });
  });

  test('locations on a campus are grouped by building and floor', () => {
    const graph = {
      nodes: [
        { ...a('R1', 1, 'L'), name: 'Reading Room', type: 'room' },
        { ...a('R2', 2, 'E'), name: 'Lab', type: 'room' },
      ],
    };
    const groups = groupLocationsByFloor(getSelectableLocations(graph));
    expect(groups.map((g) => [g.label, g.locations.map((l) => l.name)])).toEqual([
      ['Eng · Floor 2', ['Lab']],
      ['Library · Floor 1', ['Reading Room']],
    ]);
  });
});

describe('destination links', () => {
  test('`to` (or `destination`) names the destination', () => {
    expect(parseQrParams('?building=LIB&to=LIB_R1').targetNodeId).toBe('LIB_R1');
    expect(parseQrParams('?destination=R7').targetNodeId).toBe('R7');
  });

  test('buildMapUrl adds only the given parts', () => {
    expect(buildMapUrl({ origin: 'https://x.app', buildingId: 'LIB', to: 'LIB_R1' })).toBe('https://x.app/?building=LIB&to=LIB_R1');
    expect(buildMapUrl({
      origin: 'https://x.app', basePath: '/pg/', buildingId: 'E', floor: 2, start: 'S', to: 'T',
    })).toBe('https://x.app/pg/?building=E&floor=2&start=S&to=T');
    expect(() => buildMapUrl({ origin: '', buildingId: 'E' })).toThrow(TypeError);
    expect(() => buildMapUrl({ origin: 'https://x.app' })).toThrow(TypeError);
  });

  test('locations carry search fields', () => {
    const [location] = getSelectableLocations({
      nodes: [n('R', 1, {
        name: 'Lab', type: 'room', category: 'lab', department: 'Chemistry', keywords: ['Dr. Rahman'],
      })],
    });
    expect(location).toMatchObject({ categoryLabel: 'Laboratory', department: 'Chemistry', keywords: ['Dr. Rahman'] });
  });
});

test('editors keep a minimum drawing area so the canvas does not shrink around the first points', () => {
  expect(getCanvasSize(null, [{ x: 100, y: 100 }], EDITOR_MIN_CANVAS)).toEqual({ width: 1000, height: 600 });
  expect(getCanvasSize(null, [{ x: 1500, y: 100 }], EDITOR_MIN_CANVAS)).toEqual({ width: 1560, height: 600 });
  expect(getCanvasSize({ canvas_width: 400, canvas_height: 300 }, [], EDITOR_MIN_CANVAS)).toEqual({ width: 400, height: 300 });
});
