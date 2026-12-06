import {
  blackTopHat,
  dominantColors,
  distanceTransform,
  downsampleDarkest,
  findDoors,
  findPaperRegions,
  joinNearbyPieces,
  labelComponents,
  mergeCloseNodes,
  otsuThreshold,
  pruneGraph,
  removeSmallBlobs,
  removeSolidShapes,
  scanFloorPlan,
  scanPathColor,
  simplifyPath,
  skeletonToGraph,
  thin,
} from './planScanner';

/* ------------------------------------------------------------------------- */
/* Synthetic floor plans                                                      */
/* ------------------------------------------------------------------------- */

/** RGBA canvas with simple drawing helpers. */
const makeImage = (width, height) => {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const fill = (x0, y0, x1, y1, value = 0) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
        const i = (y * width + x) * 4;
        data[i] = value;
        data[i + 1] = value;
        data[i + 2] = value;
      }
    }
  };
  return { data, width, height, fill };
};

/**
 * 1200 x 800 plan: outer walls, a horizontal corridor (y 350-450) and five
 * rooms above and five below, each with a 40 px door onto the corridor, plus
 * small "text label" blobs inside rooms.
 */
const corridorPlan = ({ corridorTop = 350, corridorBottom = 450 } = {}) => {
  const image = makeImage(1200, 800);
  const wall = 6;
  image.fill(50, 50, 1150, 50 + wall);
  image.fill(50, 750 - wall, 1150, 750);
  image.fill(50, 50, 50 + wall, 750);
  image.fill(1150 - wall, 50, 1150, 750);
  const roomEdges = [50, 250, 450, 650, 850, 1150];
  // Corridor walls with a door gap in front of every room.
  [corridorTop, corridorBottom].forEach((y) => {
    image.fill(50, y, 1150, y + wall);
    roomEdges.slice(0, -1).forEach((x0, k) => {
      const mid = (x0 + roomEdges[k + 1]) / 2;
      image.fill(mid - 20, y, mid + 20, y + wall, 255);
    });
  });
  roomEdges.slice(1, -1).forEach((x) => {
    image.fill(x, 50, x + wall, corridorTop);
    image.fill(x, corridorBottom, x + wall, 750);
  });
  // Text-like blobs.
  roomEdges.slice(0, -1).forEach((x0) => {
    image.fill(x0 + 40, 150, x0 + 60, 160);
    image.fill(x0 + 65, 150, x0 + 75, 162);
  });
  return image;
};

const components = (nodeCount, edges) => {
  const parent = Array.from({ length: nodeCount }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : find(parent[i]));
  edges.forEach(([a, b]) => { parent[find(a)] = find(b); });
  return new Set(parent.map((_, i) => find(i))).size;
};

/* ------------------------------------------------------------------------- */
/* Primitives                                                                 */
/* ------------------------------------------------------------------------- */

test('downsampleDarkest keeps thin dark lines and treats transparency as white', () => {
  const image = makeImage(9, 3);
  image.fill(4, 0, 5, 3); // 1 px vertical line
  image.data[3] = 0; // first pixel transparent
  const { gray, width, height } = downsampleDarkest(image.data, 9, 3, 3);
  expect([width, height]).toEqual([3, 1]);
  expect(Array.from(gray)).toEqual([255, 0, 255]);
});

test('otsuThreshold separates dark lines from a light background', () => {
  const gray = new Uint8Array(100).fill(240);
  gray.fill(20, 0, 10);
  const t = otsuThreshold(gray);
  expect(t).toBeGreaterThanOrEqual(20);
  expect(t).toBeLessThan(240);
});

test('distanceTransform approximates Euclidean distance to the nearest feature', () => {
  const w = 11;
  const feature = new Uint8Array(w * w);
  feature[5 * w + 5] = 1;
  const d = distanceTransform(feature, w, w);
  expect(d[5 * w + 5]).toBe(0);
  expect(d[5 * w + 10]).toBeCloseTo(5, 0);
  expect(d[10 * w + 10]).toBeGreaterThan(6.5); // true value 7.07
  expect(d[10 * w + 10]).toBeLessThan(7.5);
});

test('labelComponents finds regions and border contact', () => {
  const mask = Uint8Array.from([
    1, 1, 0, 0,
    0, 0, 0, 0,
    0, 1, 1, 0,
    0, 1, 0, 0,
  ]);
  const { components: found } = labelComponents(mask, 4, 4);
  expect(found.map((c) => [c.area, c.touchesBorder])).toEqual([[2, true], [3, true]]);
  const inner = labelComponents(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3);
  expect(inner.components[0].touchesBorder).toBe(false);
});

test('removeSmallBlobs drops text-sized blobs and keeps walls', () => {
  const w = 40;
  const mask = new Uint8Array(w * w);
  for (let x = 0; x < 40; x += 1) mask[20 * w + x] = 1; // long wall
  mask[5 * w + 5] = 1; // speck
  mask[5 * w + 6] = 1;
  const cleaned = removeSmallBlobs(mask, w, w, 5);
  expect(cleaned[5 * w + 5]).toBe(0);
  expect(cleaned[20 * w + 10]).toBe(1);
});

test('thin reduces a thick bar to a one-pixel centre line', () => {
  const w = 30;
  const h = 11;
  const mask = new Uint8Array(w * h);
  for (let y = 3; y < 8; y += 1) for (let x = 2; x < 28; x += 1) mask[y * w + x] = 1;
  const skel = thin(mask, w, h);
  const ys = [];
  for (let i = 0; i < skel.length; i += 1) if (skel[i]) ys.push(Math.floor(i / w));
  expect(ys.length).toBeGreaterThan(15);
  expect(new Set(ys)).toEqual(new Set([5]));
});

test('skeletonToGraph finds ends and junctions of a T shape', () => {
  const w = 21;
  const skel = new Uint8Array(w * w);
  for (let x = 2; x <= 18; x += 1) skel[5 * w + x] = 1;
  for (let y = 6; y <= 18; y += 1) skel[y * w + 10] = 1;
  const graph = skeletonToGraph(skel, w, w);
  expect(graph.edges).toHaveLength(3);
  const ends = graph.nodes.filter((_, id) => graph.edges.filter((e) => e.a === id || e.b === id).length === 1);
  expect(ends.map(({ x, y }) => [Math.round(x), Math.round(y)]).sort()).toEqual([[10, 18], [18, 5], [2, 5]].sort());
});

test('skeletonToGraph handles a closed loop', () => {
  const w = 12;
  const skel = new Uint8Array(w * w);
  for (let k = 2; k <= 9; k += 1) {
    skel[2 * w + k] = 1;
    skel[9 * w + k] = 1;
    skel[k * w + 2] = 1;
    skel[k * w + 9] = 1;
  }
  const graph = skeletonToGraph(skel, w, w);
  expect(graph.nodes.length).toBeGreaterThanOrEqual(1);
  expect(graph.edges.length).toBeGreaterThanOrEqual(1);
});

test('simplifyPath keeps the corner of an L and drops collinear points', () => {
  const points = [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [3, 2], [3, 3]];
  expect(simplifyPath(points, 0.5)).toEqual([0, 3, 6]);
});

test('pruneGraph removes short spurs and merges straight chains', () => {
  const graph = {
    nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 10, y: 2 }],
    edges: [
      { a: 0, b: 1, path: [[0, 0], [10, 0]] },
      { a: 1, b: 2, path: [[10, 0], [20, 0]] },
      { a: 1, b: 3, path: [[10, 0], [10, 2]] }, // 2 px spur
    ],
  };
  const pruned = pruneGraph(graph, 5);
  expect(pruned.nodes).toHaveLength(2);
  expect(pruned.edges).toHaveLength(1);
  expect(pruned.edges[0].path).toHaveLength(3);
});

test('mergeCloseNodes collapses near-duplicates and drops self edges', () => {
  const merged = mergeCloseNodes({
    nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 50, y: 0 }],
    edges: [[0, 1], [1, 2], [0, 2]],
  }, 3);
  expect(merged.nodes).toHaveLength(2);
  expect(merged.edges).toEqual([[0, 1]]);
});

test('joinNearbyPieces links dead ends across a small gap only', () => {
  const joined = joinNearbyPieces({
    nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 14, y: 0 }, { x: 30, y: 0 }, { x: 200, y: 0 }],
    edges: [[0, 1], [2, 3]],
  }, 6);
  expect(joined.edges).toEqual([[0, 1], [2, 3], [1, 2]]);
});

/* ------------------------------------------------------------------------- */
/* Full scan                                                                  */
/* ------------------------------------------------------------------------- */

describe('scanFloorPlan on a corridor plan', () => {
  const result = scanFloorPlan(corridorPlan(), { doorGap: 50 });

  test('finds one corridor and the ten rooms off it', () => {
    expect(result.stats.corridorRegions).toBe(1);
    expect(result.stats.roomRegions).toBe(10);
    expect(result.rooms.every((room) => room.y < 350 || room.y > 450)).toBe(true);
  });

  test('the walkway runs along the middle of the corridor, end to end, as one piece', () => {
    const { nodes, edges } = result.walkways;
    expect(nodes.length).toBeGreaterThanOrEqual(2);
    expect(edges.length).toBeGreaterThanOrEqual(1);
    nodes.forEach((node) => {
      expect(node.y).toBeGreaterThan(375);
      expect(node.y).toBeLessThan(430);
    });
    const xs = nodes.map((node) => node.x);
    expect(Math.min(...xs)).toBeLessThan(200);
    expect(Math.max(...xs)).toBeGreaterThan(1000);
    expect(components(nodes.length, edges)).toBe(1);
  });

  test('reports scan statistics', () => {
    expect(result.stats).toMatchObject({ factor: 2, scanWidth: 600, scanHeight: 400 });
    expect(result.stats.threshold).toBeGreaterThanOrEqual(0);
  });
});

test('an L-shaped corridor keeps its corner as a node', () => {
  const image = makeImage(800, 800);
  image.fill(0, 0, 800, 8);
  image.fill(0, 792, 800, 800);
  image.fill(0, 0, 8, 800);
  image.fill(792, 0, 800, 800);
  // Corridor: x 100-200 from y 100 down to 700, then right to x 700.
  image.fill(92, 92, 100, 708); // left wall
  image.fill(92, 92, 208, 100); // top cap
  image.fill(200, 92, 208, 600); // inner wall of vertical leg
  image.fill(200, 600, 708, 608); // inner wall of horizontal leg
  image.fill(92, 700, 708, 708); // bottom wall
  image.fill(700, 600, 708, 708); // right cap
  const { walkways, stats } = scanFloorPlan(image, { doorGap: 20 });
  expect(stats.corridorRegions).toBe(1);
  const corner = walkways.nodes.find((node) => node.x < 220 && node.y > 580);
  expect(corner).toBeDefined();
  expect(walkways.nodes.some((node) => node.y < 250)).toBe(true);
  expect(walkways.nodes.some((node) => node.x > 550)).toBe(true);
});

test('a blank image finds nothing and does not crash', () => {
  const result = scanFloorPlan(makeImage(400, 300));
  expect(result.walkways).toEqual({ nodes: [], edges: [] });
  expect(result.rooms).toEqual([]);
});

test('rejects missing or truncated image data', () => {
  expect(() => scanFloorPlan(null)).toThrow(TypeError);
  expect(() => scanFloorPlan({ data: new Uint8Array(4), width: 10, height: 10 })).toThrow(RangeError);
});

test('doorGapRatio sets the door gap from the plan size', () => {
  const { stats } = scanFloorPlan(corridorPlan(), { doorGapRatio: 50 / 1200 });
  expect(stats.doorGap).toBe(50);
  expect(stats.corridorRegions).toBe(1);
});

test('a narrow room next to the corridor stays a room (aspect uses the unshrunk size)', () => {
  // Corridor y 300-400 (x 50-1150); one narrow room 110 x 250 above it with a door.
  const image = makeImage(1200, 700);
  image.fill(40, 40, 1160, 46);
  image.fill(40, 654, 1160, 660);
  image.fill(40, 40, 46, 660);
  image.fill(1154, 40, 1160, 660);
  image.fill(40, 300, 1160, 306); // corridor top wall
  image.fill(40, 400, 1160, 406); // corridor bottom wall
  image.fill(500, 46, 506, 300); // narrow room: x 506-616
  image.fill(616, 46, 622, 300);
  image.fill(540, 300, 580, 306, 255); // its door
  image.fill(400, 406, 406, 654); // split the area below into three ordinary rooms
  image.fill(800, 406, 806, 654);
  const { stats, rooms } = scanFloorPlan(image, { doorGap: 50 });
  expect(stats.corridorRegions).toBe(1);
  expect(rooms.some((room) => room.x > 506 && room.x < 616 && room.y < 300)).toBe(true);
});

describe('door detection', () => {
  test('findDoors locates the opening between two regions', () => {
    // Two 10x10 regions separated by a wall column at x=10 with a gap at y 4-5.
    const w = 21;
    const h = 10;
    const walls = new Uint8Array(w * h);
    const seeds = new Int32Array(w * h).fill(-1);
    for (let y = 0; y < h; y += 1) {
      if (y < 4 || y > 5) walls[y * w + 10] = 1;
      seeds[y * w + 2] = 0;
      seeds[y * w + 18] = 1;
    }
    const doors = findDoors(seeds, walls, w, h);
    expect(doors).toHaveLength(1);
    expect(doors[0]).toMatchObject({ a: 0, b: 1 });
    expect(doors[0].x).toBeGreaterThan(8);
    expect(doors[0].x).toBeLessThan(12);
    expect(doors[0].y).toBeCloseTo(4.5, 0);
  });

  test('every room of the corridor plan gets a door onto the corridor, in its doorway', () => {
    const { rooms } = scanFloorPlan(corridorPlan(), { doorGap: 50 });
    expect(rooms).toHaveLength(10);
    rooms.forEach((room) => {
      const corridorDoor = room.doors.find((door) => door.to === 'corridor');
      expect(corridorDoor).toBeDefined();
      // Doors are in the corridor walls (y 350-356 or 450-456), in front of the room.
      expect(Math.min(Math.abs(corridorDoor.y - 353), Math.abs(corridorDoor.y - 453))).toBeLessThan(12);
      expect(corridorDoor.x).toBeGreaterThan(room.bbox.x);
      expect(corridorDoor.x).toBeLessThan(room.bbox.x + room.bbox.width);
    });
  });

  test('a room behind another room is linked to it, not to the corridor', () => {
    const image = corridorPlan();
    // Split the first top room (x 56-250, y 56-350) with a wall at y=200 that has a door.
    image.fill(56, 200, 250, 206);
    image.fill(130, 200, 170, 206, 255);
    const { rooms } = scanFloorPlan(image, { doorGap: 50 });
    const inner = rooms.findIndex((room) => room.bbox.y < 120 && room.bbox.x < 150);
    expect(inner).not.toBe(-1);
    expect(rooms[inner].doors.some((door) => door.to === 'corridor')).toBe(false);
    const linked = rooms[inner].doors.find((door) => typeof door.to === 'number');
    expect(linked).toBeDefined();
    expect(rooms[linked.to].doors.some((door) => door.to === 'corridor')).toBe(true);
  });
});

test('an opening in the outer wall at the corridor end is reported as an entrance', () => {
  const closed = scanFloorPlan(corridorPlan(), { doorGap: 50 });
  expect(closed.entrances).toEqual([]);

  const image = corridorPlan();
  image.fill(50, 380, 56, 420, 255); // gap in the west outer wall, in the corridor
  const { entrances, rooms, stats } = scanFloorPlan(image, { doorGap: 50 });
  expect(entrances).toHaveLength(1);
  expect(entrances[0].into).toBe('corridor');
  expect(entrances[0].x).toBeLessThan(80);
  expect(entrances[0].y).toBeGreaterThan(370);
  expect(entrances[0].y).toBeLessThan(430);
  // Rooms still get their own doors (nothing leaks around the outside).
  expect(stats.corridorRegions).toBe(1);
  rooms.forEach((room) => expect(room.doors.filter((d) => d.to === 'corridor')).toHaveLength(1));
});

test('room points sit at the centre of rectangular rooms, so rooms in a row line up', () => {
  const { rooms } = scanFloorPlan(corridorPlan(), { doorGap: 50 });
  rooms.forEach((room) => {
    const cx = room.bbox.x + room.bbox.width / 2;
    const cy = room.bbox.y + room.bbox.height / 2;
    expect(Math.abs(room.x - cx)).toBeLessThan(room.bbox.width * 0.1);
    expect(Math.abs(room.y - cy)).toBeLessThan(room.bbox.height * 0.1);
  });
  const topRow = rooms.filter((room) => room.y < 350).map((room) => room.y);
  expect(Math.max(...topRow) - Math.min(...topRow)).toBeLessThan(8);
});

/* ------------------------------------------------------------------------- */
/* Wayfinding-style plans (grey walls on filled buildings)                    */
/* ------------------------------------------------------------------------- */

describe('wayfinding-style plans', () => {
  test('blackTopHat finds thin dark lines but not steps or wide shapes', () => {
    const w = 30;
    const h = 30;
    const gray = new Uint8Array(w * h).fill(216);
    for (let y = 0; y < h; y += 1) gray[y * w + 5] = 160; // thin grey line
    for (let y = 10; y < 25; y += 1) for (let x = 12; x < 28; x += 1) gray[y * w + x] = 40; // wide box
    const hat = blackTopHat(gray, w, h, 2);
    expect(hat[15 * w + 5]).toBe(56);
    expect(hat[17 * w + 20]).toBe(0);
    expect(hat[2 * w + 20]).toBe(0);
  });

  test('removeSolidShapes drops filled boxes and keeps strokes, even where they meet', () => {
    const w = 40;
    const h = 40;
    const mask = new Uint8Array(w * h);
    for (let x = 0; x < w; x += 1) mask[5 * w + x] = 1; // stroke
    for (let y = 15; y < 35; y += 1) for (let x = 15; x < 35; x += 1) mask[y * w + x] = 1; // box
    for (let y = 5; y < 15; y += 1) mask[y * w + 2] = 1; // stroke ending far from the box
    const result = removeSolidShapes(mask, w, h, 3);
    expect(result[25 * w + 25]).toBe(0);
    expect(result[5 * w + 30]).toBe(1);
    expect(result[10 * w + 2]).toBe(1);
    expect(removeSolidShapes(new Uint8Array(4), 2, 2, 3)).toEqual(new Uint8Array(4));
  });

  test('findPaperRegions marks blank regions outside filled buildings, not rooms of line drawings', () => {
    const labels = new Int32Array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2]);
    const components = [
      { id: 0, area: 4, touchesBorder: false },
      { id: 1, area: 4, touchesBorder: false },
      { id: 2, area: 2, touchesBorder: false },
    ];
    const filled = new Uint8Array([216, 216, 216, 216, 201, 201, 201, 201, 255, 255]);
    expect([...findPaperRegions(components, labels, filled, 1)]).toEqual([2]);
    const lineDrawing = new Uint8Array(10).fill(255);
    expect(findPaperRegions(components, labels, lineDrawing, 1).size).toBe(0);
  });

  /**
   * 1400 x 800: a grey-filled building (216) with 4 px grey walls (160), a
   * corridor between two rows of five rooms, navy label boxes (40) inside
   * rooms, and outside on blank paper a lawn ringed by a grey path.
   */
  const wayfindingPlan = () => {
    const image = makeImage(1400, 800);
    image.fill(100, 100, 1100, 700, 216);
    const wall = 4;
    const line = (x0, y0, x1, y1) => image.fill(x0, y0, x1, y1, 160);
    line(100, 100, 1100, 100 + wall);
    line(100, 700 - wall, 1100, 700);
    line(100, 100, 100 + wall, 700);
    line(1100 - wall, 100, 1100, 700);
    const edges = [100, 300, 500, 700, 900, 1100];
    [360, 440].forEach((y) => {
      line(100, y, 1100, y + wall);
      edges.slice(0, -1).forEach((x0, k) => {
        const mid = (x0 + edges[k + 1]) / 2;
        image.fill(mid - 20, y, mid + 20, y + wall, 216);
      });
    });
    edges.slice(1, -1).forEach((x) => {
      line(x, 100, x + wall, 360);
      line(x, 440, x + wall, 700);
    });
    edges.slice(0, -1).forEach((x0) => {
      image.fill(x0 + 40, 170, x0 + 160, 230, 40);
      image.fill(x0 + 40, 560, x0 + 160, 620, 40);
    });
    // Lawn ringed by a 24 px grey path.
    image.fill(1150, 250, 1350, 274, 185);
    image.fill(1150, 526, 1350, 550, 185);
    image.fill(1150, 250, 1174, 550, 185);
    image.fill(1326, 250, 1350, 550, 185);
    return image;
  };

  test('finds the corridor and all ten rooms, ignoring label boxes and the lawn', () => {
    const result = scanFloorPlan(wayfindingPlan(), { doorGapRatio: 50 / 1400 });
    expect(result.stats.corridorRegions).toBe(1);
    expect(result.rooms).toHaveLength(10);
    expect(result.rooms.every((room) => room.x < 1100)).toBe(true);
    expect(result.walkways.nodes.every((node) => node.y > 370 && node.y < 430)).toBe(true);
    expect(result.rooms.every((room) => room.doors.some((door) => door.to === 'corridor'))).toBe(true);
  });

  test('without the line pass, grey walls on a grey fill are missed', () => {
    const result = scanFloorPlan(wayfindingPlan(), { doorGapRatio: 50 / 1400, lineContrast: 0 });
    expect(result.rooms.length).toBeLessThan(10);
  });
});

/* ------------------------------------------------------------------------- */
/* Coloured paths (campus maps)                                               */
/* ------------------------------------------------------------------------- */

describe('campus maps with coloured paths', () => {
  /** RGBA image filled with `color`, plus a rectangle painter. */
  const makeColorImage = (width, height, color) => {
    const data = new Uint8ClampedArray(width * height * 4);
    const paint = (x0, y0, x1, y1, [r, g, b]) => {
      for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) {
        for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) {
          const i = (y * width + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
    };
    paint(0, 0, width, height, color);
    return { data, width, height, paint };
  };
  const BACKGROUND = [185, 220, 236];
  const BUILDING = [215, 216, 214];
  const PATH = [133, 161, 177];

  /**
   * 1000 x 600 map: two buildings, a horizontal path (y 290-310) and a
   * vertical path (x 490-510) crossing it, a white label printed on the
   * horizontal path, and building outlines in a similar but darker colour.
   */
  const campusMap = () => {
    const image = makeColorImage(1000, 600, BACKGROUND);
    image.paint(100, 80, 400, 250, BUILDING);
    image.paint(600, 350, 900, 520, BUILDING);
    image.paint(100, 80, 400, 82, [110, 140, 160]); // building outline
    image.paint(50, 290, 950, 310, PATH);
    image.paint(490, 40, 510, 560, PATH);
    image.paint(700, 296, 712, 304, [255, 255, 255]); // label on the path
    return image;
  };

  test('dominantColors lists the main colours, most common first', () => {
    const colors = dominantColors(campusMap(), 4);
    expect(colors[0].color).toEqual(BACKGROUND);
    expect(colors.map((c) => c.color)).toEqual(expect.arrayContaining([BUILDING, PATH]));
    expect(colors[0].share).toBeGreaterThan(0.5);
    colors.slice(1).forEach((c, i) => expect(c.share).toBeLessThanOrEqual(colors[i].share));
  });

  test('traces the paths of the chosen colour as one connected network', () => {
    const result = scanFloorPlan(campusMap(), { pathColor: PATH });
    expect(result.stats.mode).toBe('pathColor');
    expect(result.rooms).toEqual([]);
    const { nodes, edges } = result.walkways;
    expect(components(nodes.length, edges)).toBe(1);
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    expect(Math.min(...xs)).toBeLessThan(120);
    expect(Math.max(...xs)).toBeGreaterThan(880);
    expect(Math.min(...ys)).toBeLessThan(110);
    expect(Math.max(...ys)).toBeGreaterThan(490);
    // Every point lies on one of the two paths (within a few pixels of its centre).
    nodes.forEach((n) => expect(Math.abs(n.y - 300) <= 6 || Math.abs(n.x - 500) <= 6).toBe(true));
  });

  test('outlines in a different shade and labels on the path do not break it', () => {
    const { walkways } = scanPathColor(campusMap(), { pathColor: PATH, pathTolerance: 14 });
    expect(walkways.nodes.every((n) => !(n.y < 90 && n.x > 100 && n.x < 400))).toBe(true);
    expect(components(walkways.nodes.length, walkways.edges)).toBe(1);
  });

  test('near-identical shades (compression) are one swatch, with their shares added', () => {
    const image = makeColorImage(100, 100, BACKGROUND);
    image.paint(0, 0, 100, 20, PATH);
    image.paint(0, 20, 100, 30, [137, 169, 181]); // a compression shade of PATH
    const colors = dominantColors(image, 8);
    expect(colors).toHaveLength(2);
    expect(colors[1].color).toEqual(PATH);
    expect(colors[1].share).toBeCloseTo(0.3);
  });

  test('a colour that is not on the map finds nothing', () => {
    expect(scanPathColor(campusMap(), { pathColor: [255, 0, 0] }).walkways.nodes).toEqual([]);
    expect(() => scanPathColor({ data: new Uint8ClampedArray(4), width: 0, height: 1 }, { pathColor: PATH })).toThrow(TypeError);
  });
});
