import { buildScanDraft } from './scanDraft';
import { editorReducer, initEditorState } from './topologyEditor';
import { scanFloorPlan } from './planScanner';

const node = (id, x, y, type = 'corridor') => ({
  id, name: id, x, y, type, is_accessible: true,
});
const room = (x, y, bbox, doors) => ({
  x, y, area: bbox.width * bbox.height, bbox, doors,
});

/** A straight walkway from (0, 100) to (1000, 100). */
const walkways = { nodes: [{ x: 0, y: 100 }, { x: 1000, y: 100 }], edges: [[0, 1]] };

describe('rooms and doorways', () => {
  const scan = {
    walkways,
    rooms: [
      room(500, 40, { x: 400, y: 0, width: 200, height: 80 }, [{ x: 500, y: 82, to: 'corridor' }]),
      room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }]),
    ],
    entrances: [],
    stats: { corridorHalfWidth: 20, doorGap: 20 },
  };
  const draft = buildScanDraft({ scan, floorNumber: 1, unitsPerMeter: 10 });
  const byName = (name) => draft.nodes.filter((n) => n.name === name);
  const neighbours = (id) => draft.edges
    .filter((e) => e.source === id || e.target === id)
    .map((e) => draft.nodes.find((n) => n.id === (e.source === id ? e.target : e.source)));

  test('rooms are named in reading order and placed at their centres', () => {
    expect(byName('Room 1')[0]).toMatchObject({ type: 'room', x: 200, y: 40 });
    expect(byName('Room 2')[0]).toMatchObject({ type: 'room', x: 500, y: 40 });
    expect(draft.summary).toMatchObject({ walkwayPoints: 2, rooms: 2, unconnectedRooms: 0 });
  });

  test('each room links to a doorway, which links to a new point on the walkway opposite the door', () => {
    const room1 = byName('Room 1')[0];
    const [doorway] = neighbours(room1.id);
    expect(doorway).toMatchObject({ name: 'Doorway', x: 200, y: 82 });
    const corridorSide = neighbours(doorway.id).find((n) => n.id !== room1.id);
    expect(corridorSide).toMatchObject({ name: 'Walkway point', x: 200, y: 100 });
  });

  test('the walkway is split at each door, keeping it one continuous path', () => {
    const walk = draft.nodes.filter((n) => n.name === 'Walkway point').sort((a, b) => a.x - b.x);
    expect(walk.map((n) => n.x)).toEqual([0, 200, 500, 1000]);
    for (let k = 1; k < walk.length; k += 1) {
      expect(draft.edges.some((e) => (e.source === walk[k - 1].id && e.target === walk[k].id)
        || (e.source === walk[k].id && e.target === walk[k - 1].id))).toBe(true);
    }
    // The original end-to-end edge is gone.
    expect(draft.edges.some((e) => [e.source, e.target].sort().join() === [walk[0].id, walk[3].id].sort().join())).toBe(false);
    expect(draft.removeEdges).toEqual([]);
  });

  test('edge weights are metres', () => {
    const room1 = byName('Room 1')[0];
    const toDoor = draft.edges.find((e) => e.source === room1.id || e.target === room1.id);
    expect(toDoor.weight).toBe(4.2);
  });
});

test('doors near an existing walkway point reuse it; base walkway edges are split via removeEdges', () => {
  const base = {
    nodes: [node('H1', 0, 100), node('H2', 1000, 100), node('H3', 205, 100)],
    edges: [{ source: 'H1', target: 'H3' }, { source: 'H3', target: 'H2' }],
  };
  const scan = {
    rooms: [
      room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }]),
      room(700, 40, { x: 600, y: 0, width: 200, height: 80 }, [{ x: 700, y: 82, to: 'corridor' }]),
    ],
  };
  const draft = buildScanDraft({
    scan, floorNumber: 1, base, include: { walkways: false }, snapDistance: 40,
  });
  const doorways = draft.nodes.filter((n) => n.name === 'Doorway');
  expect(draft.edges.some((e) => [e.source, e.target].includes('H3') && [e.source, e.target].includes(doorways[0].id))).toBe(true);
  expect(draft.removeEdges).toEqual([{ source: 'H3', target: 'H2' }]);

  const state = editorReducer(initEditorState(base), { type: 'applyDraft', ...draft });
  expect(state.topology.edges.some((e) => e.source === 'H3' && e.target === 'H2')).toBe(false);
  expect(state.topology.nodes).toHaveLength(base.nodes.length + draft.nodes.length);
});

test('rooms that already contain a mapped node are skipped', () => {
  const base = { nodes: [node('R_EXISTING', 210, 30, 'room')], edges: [] };
  const draft = buildScanDraft({
    scan: { rooms: [room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [])] },
    floorNumber: 1,
    base,
  });
  expect(draft.nodes).toEqual([]);
  expect(draft.summary.skippedRooms).toBe(1);
});

test('rooms without a reachable door are counted as unconnected', () => {
  const draft = buildScanDraft({
    scan: { rooms: [room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }])] },
    floorNumber: 1,
    snapDistance: 30,
  });
  expect(draft.summary.unconnectedRooms).toBe(1);
  expect(draft.nodes.map((n) => n.name)).toEqual(['Room 1', 'Doorway']);
});

test('rooms behind rooms are linked through their shared doorway, once', () => {
  const scan = {
    walkways,
    rooms: [
      room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }, { x: 300, y: 40, to: 1 }]),
      room(400, 40, { x: 300, y: 0, width: 200, height: 80 }, [{ x: 300, y: 40, to: 0 }]),
    ],
  };
  const draft = buildScanDraft({ scan, floorNumber: 1 });
  expect(draft.nodes.filter((n) => n.name === 'Doorway')).toHaveLength(2);
  expect(draft.summary.unconnectedRooms).toBe(0);
});

test('entrances become entrance nodes attached to the walkway, without duplicating existing ones', () => {
  const scan = { walkways, entrances: [{ x: 0, y: 110, into: 'corridor' }, { x: 990, y: 100, into: 'corridor' }] };
  const base = { nodes: [node('E_OLD', 1000, 95, 'entrance')], edges: [] };
  const draft = buildScanDraft({
    scan, floorNumber: 1, base, snapDistance: 40,
  });
  const entrances = draft.nodes.filter((n) => n.type === 'entrance');
  expect(entrances).toHaveLength(1);
  expect(entrances[0]).toMatchObject({ name: 'Entrance 2', x: 0, y: 110 });
  expect(draft.edges.some((e) => e.source === entrances[0].id || e.target === entrances[0].id)).toBe(true);
  expect(draft.summary.entrances).toBe(1);
});

test('include flags limit what is added', () => {
  const scan = {
    walkways,
    rooms: [room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }])],
  };
  const onlyWalkways = buildScanDraft({ scan, floorNumber: 1, include: { rooms: false } });
  expect(onlyWalkways.nodes.every((n) => n.type === 'corridor' && n.name === 'Walkway point')).toBe(true);
  const onlyRooms = buildScanDraft({ scan, floorNumber: 1, include: { walkways: false } });
  expect(onlyRooms.summary.walkwayPoints).toBe(0);
  expect(onlyRooms.nodes.some((n) => n.type === 'room')).toBe(true);
});

test('end to end: scanning the synthetic plan yields a connected, routable floor', () => {
  // Small plan: two rooms above and two below a corridor, each with a door.
  const width = 600;
  const height = 500;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const fill = (x0, y0, x1, y1, v = 0) => {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = v; data[i + 1] = v; data[i + 2] = v;
      }
    }
  };
  fill(20, 20, 580, 26); fill(20, 474, 580, 480); fill(20, 20, 26, 480); fill(574, 20, 580, 480);
  fill(20, 200, 580, 206); fill(20, 280, 580, 286); // corridor walls
  fill(300, 26, 306, 200); fill(300, 286, 306, 474); // split top and bottom into two rooms each
  [200, 280].forEach((y) => { fill(140, y, 180, y + 6, 255); fill(420, y, 460, y + 6, 255); }); // doors
  const scan = scanFloorPlan({ data, width, height }, { doorGap: 50 });
  const draft = buildScanDraft({ scan, floorNumber: 1, unitsPerMeter: 10 });
  const rooms = draft.nodes.filter((n) => n.type === 'room');
  expect(rooms).toHaveLength(4);
  expect(draft.summary.unconnectedRooms).toBe(0);

  // Every node is reachable from every other.
  const adjacency = new Map(draft.nodes.map((n) => [n.id, []]));
  draft.edges.forEach((e) => { adjacency.get(e.source).push(e.target); adjacency.get(e.target).push(e.source); });
  const seen = new Set([draft.nodes[0].id]);
  const queue = [draft.nodes[0].id];
  while (queue.length) adjacency.get(queue.shift()).forEach((n) => { if (!seen.has(n)) { seen.add(n); queue.push(n); } });
  expect(seen.size).toBe(draft.nodes.length);
});

test('a door past the end of a walkway extends the walkway straight on, not diagonally', () => {
  const scan = {
    walkways,
    rooms: [room(1050, 40, { x: 1000, y: 0, width: 100, height: 80 }, [{ x: 1050, y: 82, to: 'corridor' }])],
  };
  const draft = buildScanDraft({ scan, floorNumber: 1, snapDistance: 80 });
  const walk = draft.nodes.filter((n) => n.name === 'Walkway point');
  expect(walk.map((n) => [n.x, n.y])).toEqual([[0, 100], [1000, 100], [1050, 100]]);
  const doorway = draft.nodes.find((n) => n.name === 'Doorway');
  const extension = walk[2];
  expect(draft.edges.some((e) => [e.source, e.target].sort().join() === [doorway.id, extension.id].sort().join())).toBe(true);
  expect(draft.edges.some((e) => [e.source, e.target].sort().join() === [walk[1].id, extension.id].sort().join())).toBe(true);
});

test('with scan stats, doors slightly past a dead end still extend it (alignment uses the door gap)', () => {
  const scan = {
    walkways,
    rooms: [room(1040, 40, { x: 1000, y: 0, width: 100, height: 80 }, [{ x: 1040, y: 82, to: 'corridor' }])],
    stats: { corridorHalfWidth: 80, doorGap: 100 },
  };
  const draft = buildScanDraft({ scan, floorNumber: 1 });
  expect(draft.nodes.filter((n) => n.name === 'Walkway point').map((n) => n.x)).toEqual([0, 1000, 1040]);
});

test('rooms are named from the plan text: name, number, old number, category, restrooms', () => {
  const scan = {
    walkways,
    rooms: [
      room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }]),
      room(500, 40, { x: 400, y: 0, width: 200, height: 80 }, [{ x: 500, y: 82, to: 'corridor' }]),
      room(800, 40, { x: 700, y: 0, width: 200, height: 80 }, [{ x: 800, y: 82, to: 'corridor' }]),
    ],
    entrances: [],
    stats: { corridorHalfWidth: 20, doorGap: 20 },
  };
  const textLabels = [
    { x: 210, y: 30, lines: ['C-008', 'Dining Services', 'A-040'] },
    { x: 500, y: 45, lines: ['Women’s', 'Restroom'] },
  ];
  const draft = buildScanDraft({
    scan, floorNumber: 1, unitsPerMeter: 10, textLabels,
  });
  const places = draft.nodes.filter((n) => n.type === 'room' || n.type === 'restroom');
  expect(places.find((n) => n.x === 200)).toMatchObject({
    type: 'room', name: 'Dining Services', room_number: 'A-040', category: 'food', keywords: ['C-008'],
  });
  expect(places.find((n) => n.x === 500)).toMatchObject({ type: 'restroom', name: 'Women’s Restroom', category: 'restroom_women' });
  expect(places.find((n) => n.x === 500).room_number).toBeUndefined();
  // Rooms without a label keep the numbered placeholder.
  expect(places.find((n) => n.x === 800)).toMatchObject({ type: 'room', name: 'Room 1' });
  expect(draft.summary).toMatchObject({ rooms: 3, namedRooms: 2, unconnectedRooms: 0 });
});

describe('rooms whose door is not visible on the plan', () => {
  const scanWith = (bbox) => ({
    walkways,
    rooms: [room(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2, bbox, [])],
    entrances: [],
    stats: { corridorHalfWidth: 20, doorGap: 20 },
  });

  test('a room beside a walkway gets a doorway on its nearest edge, reported as guessed', () => {
    const draft = buildScanDraft({ scan: scanWith({ x: 100, y: 0, width: 200, height: 80 }), floorNumber: 1 });
    const doorway = draft.nodes.find((n) => n.name === 'Doorway');
    expect(doorway).toMatchObject({ x: 200, y: 80 });
    const roomNode = draft.nodes.find((n) => n.type === 'room');
    expect(draft.edges.some((e) => [e.source, e.target].includes(roomNode.id) && [e.source, e.target].includes(doorway.id))).toBe(true);
    expect(draft.edges.filter((e) => e.source === doorway.id || e.target === doorway.id)).toHaveLength(2);
    expect(draft.summary).toMatchObject({ guessedDoors: 1, unconnectedRooms: 0 });
  });

  test('a room far from every walkway is left unconnected, with no stray doorway', () => {
    const draft = buildScanDraft({ scan: scanWith({ x: 100, y: 400, width: 200, height: 80 }), floorNumber: 1 });
    expect(draft.nodes.some((n) => n.name === 'Doorway')).toBe(false);
    expect(draft.summary).toMatchObject({ guessedDoors: 0, unconnectedRooms: 1 });
  });
});

describe('place labels that no detected room took', () => {
  const scan = {
    walkways,
    rooms: [room(200, 40, { x: 100, y: 0, width: 200, height: 80 }, [{ x: 200, y: 82, to: 'corridor' }])],
    entrances: [],
    stats: { corridorHalfWidth: 20, doorGap: 20 },
  };
  const textLabels = [
    { x: 210, y: 40, lines: ['Office', 'A-101'] },
    { x: 700, y: 30, lines: ['Dining', 'A-055'] }, // in an area the scan did not see as a room
    { x: 850, y: 170, lines: ['Women’s', 'Restroom'] },
    { x: 500, y: 160, lines: ['To Quad'] }, // a note, not a place
  ];

  test('become places at the label, linked to the nearest walkway', () => {
    const draft = buildScanDraft({
      scan, floorNumber: 1, unitsPerMeter: 10, textLabels,
    });
    const dining = draft.nodes.find((n) => n.name === 'Dining');
    expect(dining).toMatchObject({
      type: 'room', x: 700, y: 30, room_number: 'A-055', category: 'food',
    });
    expect(draft.nodes.find((n) => n.name === 'Women’s Restroom')).toMatchObject({ type: 'restroom', category: 'restroom_women' });
    expect(draft.nodes.some((n) => n.name === 'To Quad')).toBe(false);
    const linked = draft.edges.filter((e) => e.source === dining.id || e.target === dining.id);
    expect(linked).toHaveLength(1);
    const target = draft.nodes.find((n) => n.id === (linked[0].source === dining.id ? linked[0].target : linked[0].source));
    expect(target).toMatchObject({ type: 'corridor', x: 700, y: 100 });
    expect(draft.summary).toMatchObject({ namedRooms: 1, labelPlaces: 2, unconnectedRooms: 0 });
  });

  test('are not added twice when the floor already has them, or a place is mapped right there', () => {
    const base = {
      nodes: [
        node('C1', 0, 100), node('C2', 1000, 100),
        { ...node('R9', 700, 40, 'room'), name: 'Dining', room_number: 'A-055' },
        { ...node('R8', 840, 160, 'room'), name: 'Room 8' },
      ],
      edges: [{ source: 'C1', target: 'C2', weight: 100 }],
    };
    const draft = buildScanDraft({
      scan: { ...scan, walkways: { nodes: [], edges: [] } }, floorNumber: 1, base, textLabels,
    });
    expect(draft.nodes.some((n) => n.name === 'Dining' || n.name === 'Women’s Restroom')).toBe(false);
    expect(draft.summary.labelPlaces).toBe(0);
  });
});
