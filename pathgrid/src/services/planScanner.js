/**
 * Floor plan scanner (roadmap step 2): finds walkways in a floor plan image.
 *
 * Pure functions on typed arrays (no DOM), so they run in a Web Worker and
 * in Jest. Pipeline:
 *
 *  1. downsample to <= SCAN_MAX_DIMENSION, keeping the DARKEST pixel of each
 *     block so thin wall lines survive
 *  2. walls = pixels darker than an Otsu threshold; small dark blobs (room
 *     labels, symbols) are removed
 *  3. door gaps narrower than `doorGap` are closed, which splits the open
 *     space into regions; regions touching the image border are outside
 *  4. long, narrow regions (length/width >= corridorAspect) are corridors,
 *     the rest are rooms (rooms are returned for step 3)
 *  5. corridor regions are thinned to centre lines (Zhang-Suen), turned into
 *     a graph, short spurs pruned, bends kept (Douglas-Peucker), and corridor
 *     pieces separated by a door gap are joined
 *
 * All returned coordinates are in plan pixels (= map units).
 */

export const SCAN_MAX_DIMENSION = 800;

export const DEFAULT_SCAN_OPTIONS = Object.freeze({
  /** Widest door/opening to close, in plan pixels. */
  doorGap: 30,
  /**
   * Alternative to doorGap when the scale is unknown: the door gap as a
   * fraction of the plan's longest side (e.g. 0.012). Wins over doorGap.
   */
  doorGapRatio: null,
  /** Minimum length/width ratio for a region to count as a corridor. */
  corridorAspect: 3,
  /** Wall darkness threshold 0-255, or null for automatic (Otsu). */
  threshold: null,
  /**
   * Also treat thin strokes at least this much darker than their
   * surroundings as walls (grey walls on grey fills). 0 turns it off.
   */
  lineContrast: 28,
  /** Ignore solid dark shapes wider than a doorway (labels, legends, banners). */
  removeSolidFills: true,
});

/** Radius (scan pixels) of the closing used to find thin wall strokes. */
const LINE_RADIUS = 3;

const NEIGHBOURS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

/* ------------------------------------------------------------------------- */
/* Raster primitives                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Grayscale downsample by an integer `factor`, keeping the darkest pixel in
 * each block. Transparent pixels count as white.
 */
export const downsampleDarkest = (rgba, width, height, factor) => {
  const w = Math.max(1, Math.ceil(width / factor));
  const h = Math.max(1, Math.ceil(height / factor));
  const gray = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < height; y += 1) {
    const row = Math.floor(y / factor) * w;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const alpha = rgba[i + 3] / 255;
      const luminance = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      const value = Math.round(luminance * alpha + 255 * (1 - alpha));
      const j = row + Math.floor(x / factor);
      if (value < gray[j]) gray[j] = value;
    }
  }
  return { gray, width: w, height: h };
};

/** Otsu's threshold for a grayscale image (values <= threshold are "dark"). */
export const otsuThreshold = (gray) => {
  const histogram = new Float64Array(256);
  for (let i = 0; i < gray.length; i += 1) histogram[gray[i]] += 1;
  const total = gray.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t += 1) sumAll += t * histogram[t];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 127;
  let bestVariance = -1;
  for (let t = 0; t < 256; t += 1) {
    weightBackground += histogram[t];
    if (weightBackground > 0) {
      const weightForeground = total - weightBackground;
      if (weightForeground === 0) break;
      sumBackground += t * histogram[t];
      const meanBackground = sumBackground / weightBackground;
      const meanForeground = (sumAll - sumBackground) / weightForeground;
      const variance = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
      if (variance > bestVariance) {
        bestVariance = variance;
        best = t;
      }
    }
  }
  return best;
};

/**
 * Square max (`max = true`) or min filter of radius `r` on a grayscale image,
 * separable (rows then columns), O(w·h·r).
 */
export const rankFilter = (gray, w, h, r, max) => {
  if (r < 1) return Uint8Array.from(gray);
  const pick = max ? Math.max : Math.min;
  const rows = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let value = gray[row + x];
      const from = Math.max(0, x - r);
      const to = Math.min(w - 1, x + r);
      for (let k = from; k <= to; k += 1) value = pick(value, gray[row + k]);
      rows[row + x] = value;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const from = Math.max(0, y - r);
    const to = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x += 1) {
      let value = rows[y * w + x];
      for (let k = from; k <= to; k += 1) value = pick(value, rows[k * w + x]);
      out[y * w + x] = value;
    }
  }
  return out;
};

/**
 * Black top-hat: how much darker each pixel is than a morphological closing
 * of radius `r`. Thin dark lines (walls drawn as strokes) score high; flat
 * areas, colour steps between fills and solid shapes wider than 2r (label
 * boxes, legends, banners) score ~0.
 */
export const blackTopHat = (gray, w, h, r) => {
  const closed = rankFilter(rankFilter(gray, w, h, r, true), w, h, r, false);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i += 1) out[i] = closed[i] - gray[i];
  return out;
};

/**
 * Chamfer (3-4) distance from every pixel to the nearest pixel where
 * `feature` is 1, in pixels (approximately Euclidean).
 */
export const distanceTransform = (feature, w, h) => {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i += 1) d[i] = feature[i] ? 0 : INF;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (d[i] === 0) continue; // eslint-disable-line no-continue
      let best = d[i];
      if (x > 0) best = Math.min(best, d[i - 1] + 3);
      if (y > 0) {
        best = Math.min(best, d[i - w] + 3);
        if (x > 0) best = Math.min(best, d[i - w - 1] + 4);
        if (x < w - 1) best = Math.min(best, d[i - w + 1] + 4);
      }
      d[i] = best;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = y * w + x;
      if (d[i] === 0) continue; // eslint-disable-line no-continue
      let best = d[i];
      if (x < w - 1) best = Math.min(best, d[i + 1] + 3);
      if (y < h - 1) {
        best = Math.min(best, d[i + w] + 3);
        if (x < w - 1) best = Math.min(best, d[i + w + 1] + 4);
        if (x > 0) best = Math.min(best, d[i + w - 1] + 4);
      }
      d[i] = best;
    }
  }
  for (let i = 0; i < d.length; i += 1) d[i] /= 3;
  return d;
};

/**
 * Connected components of pixels where mask[i] === 1.
 * @returns {{ labels: Int32Array, components: object[] }} labels are -1 outside the mask
 */
export const labelComponents = (mask, w, h, { diagonal = false } = {}) => {
  const labels = new Int32Array(w * h).fill(-1);
  const components = [];
  const stack = new Int32Array(w * h);
  const steps = diagonal ? NEIGHBOURS : [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start] !== -1) continue; // eslint-disable-line no-continue
    const id = components.length;
    const component = {
      id, area: 0, minX: w, minY: h, maxX: 0, maxY: 0, touchesBorder: false,
    };
    let top = 0;
    stack[top] = start;
    top += 1;
    labels[start] = id;
    while (top > 0) {
      top -= 1;
      const i = stack[top];
      const x = i % w;
      const y = (i - x) / w;
      component.area += 1;
      if (x < component.minX) component.minX = x;
      if (x > component.maxX) component.maxX = x;
      if (y < component.minY) component.minY = y;
      if (y > component.maxY) component.maxY = y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) component.touchesBorder = true;
      for (let s = 0; s < steps.length; s += 1) {
        const nx = x + steps[s][0];
        const ny = y + steps[s][1];
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) {
          const j = ny * w + nx;
          if (mask[j] && labels[j] === -1) {
            labels[j] = id;
            stack[top] = j;
            top += 1;
          }
        }
      }
    }
    components.push(component);
  }
  return { labels, components };
};

/** Removes dark blobs whose bounding box is smaller than `maxSize` on its longest side (text, symbols). */
export const removeSmallBlobs = (mask, w, h, maxSize) => {
  const { labels, components } = labelComponents(mask, w, h, { diagonal: true });
  const small = components.map((c) => Math.max(c.maxX - c.minX, c.maxY - c.minY) + 1 < maxSize);
  const result = Uint8Array.from(mask);
  for (let i = 0; i < result.length; i += 1) {
    if (labels[i] !== -1 && small[labels[i]]) result[i] = 0;
  }
  return result;
};

/**
 * Removes solid parts of `mask` thicker than 2·radius (a morphological
 * opening subtracted from the mask): filled label boxes and swatches go,
 * strokes thinner than a doorway stay, including where they touch a box.
 */
export const removeSolidShapes = (mask, w, h, radius) => {
  const empty = new Uint8Array(w * h);
  for (let i = 0; i < empty.length; i += 1) empty[i] = mask[i] ? 0 : 1;
  const depth = distanceTransform(empty, w, h);
  const core = new Uint8Array(w * h);
  let anyCore = false;
  for (let i = 0; i < core.length; i += 1) {
    if (mask[i] && depth[i] > radius) {
      core[i] = 1;
      anyCore = true;
    }
  }
  if (!anyCore) return Uint8Array.from(mask);
  const reach = distanceTransform(core, w, h);
  const result = Uint8Array.from(mask);
  for (let i = 0; i < result.length; i += 1) if (reach[i] <= radius + 1) result[i] = 0;
  return result;
};

/** Zhang-Suen thinning of a binary mask to 1-pixel centre lines. */
export const thin = (mask, w, h) => {
  const img = Uint8Array.from(mask);
  for (let x = 0; x < w; x += 1) {
    img[x] = 0;
    img[(h - 1) * w + x] = 0;
  }
  for (let y = 0; y < h; y += 1) {
    img[y * w] = 0;
    img[y * w + w - 1] = 0;
  }
  const remove = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass += 1) {
      remove.length = 0;
      for (let y = 1; y < h - 1; y += 1) {
        for (let x = 1; x < w - 1; x += 1) {
          const i = y * w + x;
          if (!img[i]) continue; // eslint-disable-line no-continue
          const p2 = img[i - w];
          const p3 = img[i - w + 1];
          const p4 = img[i + 1];
          const p5 = img[i + w + 1];
          const p6 = img[i + w];
          const p7 = img[i + w - 1];
          const p8 = img[i - 1];
          const p9 = img[i - w - 1];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue; // eslint-disable-line no-continue
          const ring = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let a = 0;
          for (let k = 0; k < 8; k += 1) if (!ring[k] && ring[k + 1]) a += 1;
          if (a !== 1) continue; // eslint-disable-line no-continue
          if (pass === 0 && (p2 * p4 * p6 || p4 * p6 * p8)) continue; // eslint-disable-line no-continue
          if (pass === 1 && (p2 * p4 * p8 || p2 * p6 * p8)) continue; // eslint-disable-line no-continue
          remove.push(i);
        }
      }
      if (remove.length > 0) changed = true;
      remove.forEach((i) => { img[i] = 0; });
    }
  }
  return img;
};

/* ------------------------------------------------------------------------- */
/* Skeleton -> graph                                                          */
/* ------------------------------------------------------------------------- */

/** Number of 0->1 transitions around pixel i (1 = end, 2 = line, >=3 = junction). */
const crossingNumber = (skel, w, i) => {
  const ring = NEIGHBOURS.map(([dx, dy]) => skel[i + dy * w + dx]);
  let count = 0;
  for (let k = 0; k < 8; k += 1) if (!ring[k] && ring[(k + 1) % 8]) count += 1;
  return count;
};

/**
 * Converts a 1-pixel skeleton to a graph.
 * @returns {{ nodes: {x, y}[], edges: { a: number, b: number, path: number[][] }[] }}
 *   `path` lists the pixel coordinates from node a to node b (inclusive).
 */
export const skeletonToGraph = (skel, w, h) => {
  const nodeOf = new Int32Array(w * h).fill(-1);
  const visited = new Uint8Array(w * h);
  const nodes = [];
  const edges = [];
  const neighboursOf = (i) => {
    const x = i % w;
    const y = (i - x) / w;
    const result = [];
    // Orthogonal neighbours first so walks follow the line, not its corners.
    [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]].forEach(([dx, dy]) => {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && skel[ny * w + nx]) result.push(ny * w + nx);
    });
    return result;
  };
  const point = (i) => [i % w, Math.floor(i / w)];

  // 1. Cluster end/junction pixels into nodes.
  const isNodePixel = new Uint8Array(w * h);
  for (let i = 0; i < skel.length; i += 1) {
    if (skel[i] && crossingNumber(skel, w, i) !== 2) isNodePixel[i] = 1;
  }
  const addCluster = (seed) => {
    const id = nodes.length;
    const queue = [seed];
    nodeOf[seed] = id;
    let sx = 0;
    let sy = 0;
    for (let q = 0; q < queue.length; q += 1) {
      const [x, y] = point(queue[q]);
      sx += x;
      sy += y;
      neighboursOf(queue[q]).forEach((n) => {
        if (isNodePixel[n] && nodeOf[n] === -1) {
          nodeOf[n] = id;
          queue.push(n);
        }
      });
    }
    nodes.push({ x: sx / queue.length, y: sy / queue.length, pixels: queue });
    return id;
  };
  for (let i = 0; i < skel.length; i += 1) {
    if (isNodePixel[i] && nodeOf[i] === -1) addCluster(i);
  }

  // 2. Walk line pixels between nodes.
  const walk = (startNode, fromPixel, firstPixel) => {
    const path = [point(fromPixel), point(firstPixel)];
    visited[firstPixel] = 1;
    let prev = fromPixel;
    let cur = firstPixel;
    for (;;) {
      let next = -1;
      let hit = -1;
      // eslint-disable-next-line no-loop-func
      neighboursOf(cur).forEach((n) => {
        if (n === prev) return;
        if (nodeOf[n] !== -1) {
          if (nodeOf[n] !== startNode || path.length > 3) hit = nodeOf[n];
          return;
        }
        if (!visited[n] && next === -1) next = n;
      });
      if (hit !== -1) {
        path.push([nodes[hit].x, nodes[hit].y]);
        return { end: hit, path };
      }
      if (next === -1) {
        // Dead end on a line pixel: make it an end node.
        nodeOf[cur] = nodes.length;
        nodes.push({ x: cur % w, y: Math.floor(cur / w), pixels: [cur] });
        return { end: nodeOf[cur], path };
      }
      visited[next] = 1;
      path.push(point(next));
      prev = cur;
      cur = next;
    }
  };
  const traceFrom = (nodeId) => {
    nodes[nodeId].pixels.forEach((pixel) => {
      neighboursOf(pixel).forEach((n) => {
        if (nodeOf[n] === -1 && !visited[n]) {
          const { end, path } = walk(nodeId, pixel, n);
          path[0] = [nodes[nodeId].x, nodes[nodeId].y];
          edges.push({ a: nodeId, b: end, path });
        }
      });
    });
  };
  for (let id = 0; id < nodes.length; id += 1) traceFrom(id);
  // 3. Closed loops with no end or junction pixel.
  for (let i = 0; i < skel.length; i += 1) {
    if (skel[i] && nodeOf[i] === -1 && !visited[i]) {
      const id = addCluster(i);
      visited[i] = 1;
      traceFrom(id);
    }
  }

  return {
    nodes: nodes.map(({ x, y }) => ({ x, y })),
    edges: edges.filter((edge) => edge.a !== edge.b || edge.path.length > 4),
  };
};

/* ------------------------------------------------------------------------- */
/* Graph clean-up                                                             */
/* ------------------------------------------------------------------------- */

const pathLength = (path) => {
  let total = 0;
  for (let k = 1; k < path.length; k += 1) {
    total += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
  }
  return total;
};

/** Douglas-Peucker: indices of `points` to keep (always first and last). */
export const simplifyPath = (points, epsilon) => {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    const [ax, ay] = points[first];
    const [bx, by] = points[last];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let worst = -1;
    let worstDistance = 0;
    for (let k = first + 1; k < last; k += 1) {
      const [px, py] = points[k];
      const distance = Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length;
      if (distance > worstDistance) {
        worstDistance = distance;
        worst = k;
      }
    }
    if (worst !== -1 && worstDistance > epsilon) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return [...keep.keys()].filter((i) => keep[i]);
};

/**
 * Removes short dead-end branches (thinning artefacts at corridor corners
 * and ends) and merges the two edges of any node left with degree 2.
 * Mutates nothing; returns a new { nodes, edges }.
 */
export const pruneGraph = (graph, minBranchLength) => {
  let nodes = graph.nodes.map((node) => ({ ...node }));
  let edges = graph.edges.map((edge) => ({ ...edge, path: edge.path.slice() }));
  const degrees = () => {
    const degree = new Array(nodes.length).fill(0);
    edges.forEach((edge) => {
      degree[edge.a] += 1;
      degree[edge.b] += 1;
    });
    return degree;
  };

  for (let round = 0; round < 4; round += 1) {
    const degree = degrees();
    const before = edges.length;
    edges = edges.filter((edge) => {
      const spur = (degree[edge.a] === 1 && degree[edge.b] >= 3) || (degree[edge.b] === 1 && degree[edge.a] >= 3);
      return !(spur && pathLength(edge.path) < minBranchLength);
    });
    if (edges.length === before) break;
  }

  // Merge chains through degree-2 nodes.
  let merged = true;
  while (merged) {
    merged = false;
    const degree = degrees();
    for (let id = 0; id < nodes.length && !merged; id += 1) {
      if (degree[id] === 2) {
        const pair = edges.filter((edge) => edge.a === id || edge.b === id);
        if (pair.length === 2 && pair[0] !== pair[1]) {
          const [e1, e2] = pair;
          const p1 = e1.b === id ? e1.path : e1.path.slice().reverse();
          const p2 = e2.a === id ? e2.path : e2.path.slice().reverse();
          const start = e1.b === id ? e1.a : e1.b;
          const end = e2.a === id ? e2.b : e2.a;
          if (start !== id && end !== id && !(start === end && pathLength(p1) + pathLength(p2) < minBranchLength)) {
            edges = edges.filter((edge) => edge !== e1 && edge !== e2);
            edges.push({ a: start, b: end, path: [...p1, ...p2.slice(1)] });
            merged = true;
          }
        }
      }
    }
  }

  // Drop nodes no edge uses, renumbering the rest.
  const used = new Set(edges.flatMap((edge) => [edge.a, edge.b]));
  const remap = new Map();
  nodes = nodes.filter((_, id) => {
    if (!used.has(id)) return false;
    remap.set(id, remap.size);
    return true;
  });
  edges = edges.map((edge) => ({ ...edge, a: remap.get(edge.a), b: remap.get(edge.b) }));
  return { nodes, edges };
};

/** Turns each edge's pixel path into straight segments, adding a node at every bend. */
export const subdivideAtBends = (graph, epsilon) => {
  const nodes = graph.nodes.map(({ x, y }) => ({ x, y }));
  const edges = [];
  graph.edges.forEach((edge) => {
    const kept = simplifyPath(edge.path, epsilon);
    let previous = edge.a;
    kept.slice(1, -1).forEach((k) => {
      const [x, y] = edge.path[k];
      nodes.push({ x, y });
      edges.push([previous, nodes.length - 1]);
      previous = nodes.length - 1;
    });
    if (previous !== edge.b) edges.push([previous, edge.b]);
  });
  return { nodes, edges };
};

/** Merges nodes closer than `distance`, dropping duplicate and self edges. */
export const mergeCloseNodes = ({ nodes, edges }, distance) => {
  const parent = nodes.map((_, i) => i);
  const find = (i) => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    return root;
  };
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      if (Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) < distance) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  nodes.forEach((node, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(node);
  });
  const index = new Map();
  const merged = [];
  groups.forEach((members, root) => {
    index.set(root, merged.length);
    merged.push({
      x: members.reduce((s, n) => s + n.x, 0) / members.length,
      y: members.reduce((s, n) => s + n.y, 0) / members.length,
    });
  });
  const seen = new Set();
  const mergedEdges = [];
  edges.forEach(([a, b]) => {
    const ia = index.get(find(a));
    const ib = index.get(find(b));
    if (ia === ib) return;
    const key = ia < ib ? `${ia}-${ib}` : `${ib}-${ia}`;
    if (seen.has(key)) return;
    seen.add(key);
    mergedEdges.push([ia, ib]);
  });
  return { nodes: merged, edges: mergedEdges };
};

/**
 * Joins separate pieces of the walkway graph (e.g. corridors split by a
 * door) by linking each dead end to the nearest node of another piece within
 * `maxDistance`.
 */
export const joinNearbyPieces = ({ nodes, edges }, maxDistance) => {
  const result = edges.map((edge) => edge.slice());
  const parent = nodes.map((_, i) => i);
  const find = (i) => {
    let root = i;
    while (parent[root] !== root) root = parent[root];
    return root;
  };
  result.forEach(([a, b]) => { parent[find(a)] = find(b); });
  const degree = new Array(nodes.length).fill(0);
  result.forEach(([a, b]) => {
    degree[a] += 1;
    degree[b] += 1;
  });
  nodes.forEach((node, i) => {
    if (degree[i] > 1) return;
    let best = -1;
    let bestDistance = maxDistance;
    nodes.forEach((other, j) => {
      if (find(i) === find(j)) return;
      const distance = Math.hypot(node.x - other.x, node.y - other.y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = j;
      }
    });
    if (best !== -1) {
      result.push([i, best]);
      parent[find(i)] = find(best);
    }
  });
  return { nodes, edges: result };
};

/* ------------------------------------------------------------------------- */
/* Doors                                                                      */
/* ------------------------------------------------------------------------- */

/**
 * Finds doorways between regions: every seed region grows through open
 * (non-wall) pixels until it meets a neighbouring region. Walls block the
 * growth everywhere except at openings, so the pixels where two regions
 * meet lie in the doorway between them.
 *
 * @param {Int32Array} seeds - region id per pixel, -1 where unassigned;
 *   OUTSIDE (-2) marks space outside the building, which grows like a region
 *   so rooms cannot "meet" around the outside of the building
 * @param {Uint8Array} walls - 1 = wall
 * @returns {{ a: number, b: number, x: number, y: number, size: number }[]}
 *   one door per pair of regions (the largest opening), a < b, in pixels
 */
export const OUTSIDE = -2;

/** Grey level from which a pixel counts as blank paper. */
const PAPER_WHITE = 245;

/**
 * Wayfinding maps fill the building (grey, coloured rooms) and leave the
 * outdoors as blank paper. When most enclosed area is filled, enclosed
 * regions that are mostly (70%+) blank paper (lawns between paths,
 * courtyards) are outside, not rooms. Plain line drawings, where rooms are
 * blank paper too, are left alone.
 *
 * @returns {Set<number>} component ids that are outdoors
 */
export const findPaperRegions = (components, labels, gray, minArea) => {
  const candidates = components.filter((c) => !c.touchesBorder && c.area >= minArea);
  if (candidates.length < 2) return new Set();
  const white = new Map(candidates.map((c) => [c.id, 0]));
  for (let i = 0; i < labels.length; i += 1) {
    if (gray[i] >= PAPER_WHITE && white.has(labels[i])) white.set(labels[i], white.get(labels[i]) + 1);
  }
  let filledArea = 0;
  let totalArea = 0;
  candidates.forEach((c) => {
    totalArea += c.area;
    if (white.get(c.id) / c.area < 0.5) filledArea += c.area;
  });
  if (filledArea < totalArea * 0.5) return new Set();
  return new Set(candidates.filter((c) => white.get(c.id) / c.area >= 0.7).map((c) => c.id));
};

export const findDoors = (seeds, walls, w, h) => {
  const territory = Int32Array.from(seeds);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < territory.length; i += 1) {
    if (territory[i] !== -1) {
      queue[tail] = i;
      tail += 1;
    }
  }
  while (head < tail) {
    const i = queue[head];
    head += 1;
    const x = i % w;
    const neighbours = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i + w < w * h ? i + w : -1];
    for (let k = 0; k < 4; k += 1) {
      const j = neighbours[k];
      if (j !== -1 && territory[j] === -1 && !walls[j]) {
        territory[j] = territory[i];
        queue[tail] = j;
        tail += 1;
      }
    }
  }

  // Boundary pixels between two territories, grouped by region pair.
  const pairs = new Map();
  const record = (a, b, x, y) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (!pairs.has(key)) pairs.set(key, { a: Math.min(a, b), b: Math.max(a, b), points: [] });
    pairs.get(key).points.push([x, y]);
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const a = territory[i];
      if (a !== -1) {
        if (x < w - 1 && territory[i + 1] !== -1 && territory[i + 1] !== a) record(a, territory[i + 1], x + 0.5, y);
        if (y < h - 1 && territory[i + w] !== -1 && territory[i + w] !== a) record(a, territory[i + w], x, y + 0.5);
      }
    }
  }

  // A pair may share several openings: keep the largest connected cluster.
  const doors = [];
  pairs.forEach(({ a, b, points }) => {
    const cluster = new Int32Array(points.length).fill(-1);
    const sizes = [];
    points.forEach((_, start) => {
      if (cluster[start] !== -1) return;
      const id = sizes.length;
      const stack = [start];
      cluster[start] = id;
      let size = 0;
      while (stack.length > 0) {
        const p = stack.pop();
        size += 1;
        for (let q = 0; q < points.length; q += 1) {
          if (cluster[q] === -1
            && Math.abs(points[q][0] - points[p][0]) <= 1.5
            && Math.abs(points[q][1] - points[p][1]) <= 1.5) {
            cluster[q] = id;
            stack.push(q);
          }
        }
      }
      sizes.push(size);
    });
    const best = sizes.indexOf(Math.max(...sizes));
    let sx = 0;
    let sy = 0;
    let n = 0;
    points.forEach(([x, y], k) => {
      if (cluster[k] === best) {
        sx += x;
        sy += y;
        n += 1;
      }
    });
    doors.push({
      a, b, x: sx / n, y: sy / n, size: n,
    });
  });
  return doors;
};

/* ------------------------------------------------------------------------- */
/* Full scan                                                                  */
/* ------------------------------------------------------------------------- */

/**
 * Scans a floor plan image for walkways (and room regions).
 *
 * @param {{ data: Uint8ClampedArray|Uint8Array, width: number, height: number }} image - RGBA pixels
 * @param {Partial<typeof DEFAULT_SCAN_OPTIONS>} [options]
 * @returns {{
 *   walkways: { nodes: {x, y}[], edges: [number, number][] },
 *   rooms: { x, y, area, bbox: {x, y, width, height}, doors: { x, y, to: 'corridor'|number }[] }[],
 *   entrances: { x, y, into: 'corridor'|number }[],  // openings to the outside
 *   stats: object,
 * }}
 */
export const scanFloorPlan = (image, options = {}) => {
  // Campus maps that draw paths as coloured lines: trace that colour instead.
  if (Array.isArray(options.pathColor)) return scanPathColor(image, options);
  const started = Date.now();
  const {
    doorGap: doorGapPx, doorGapRatio, corridorAspect, threshold, lineContrast, removeSolidFills,
  } = { ...DEFAULT_SCAN_OPTIONS, ...options };
  if (!image?.data || !(image.width > 0) || !(image.height > 0)) throw new TypeError('A floor plan image is required.');
  const doorGap = doorGapRatio > 0 ? doorGapRatio * Math.max(image.width, image.height) : doorGapPx;
  if (image.data.length < image.width * image.height * 4) throw new RangeError('Image data is smaller than its dimensions.');

  const factor = Math.max(1, Math.ceil(Math.max(image.width, image.height) / SCAN_MAX_DIMENSION));
  const { gray, width: w, height: h } = downsampleDarkest(image.data, image.width, image.height, factor);
  const toPlan = (value) => Math.round(value * factor + factor / 2);

  const wallThreshold = Number.isFinite(threshold) ? threshold : otsuThreshold(gray);
  const doorRadius = Math.max(1, doorGap / factor / 2);
  let walls = new Uint8Array(w * h);
  for (let i = 0; i < walls.length; i += 1) walls[i] = gray[i] <= wallThreshold ? 1 : 0;
  // Solid dark shapes wider than a doorway (room-name callouts, legend
  // swatches, title banners, shaded blocks, or a grey building fill that
  // fell under the threshold) are not walls: remove them and a rim around
  // them, keeping the thin lines that run up to them.
  if (removeSolidFills) walls = removeSolidShapes(walls, w, h, doorRadius);
  // Wayfinding-style plans draw walls as thin grey strokes on grey or
  // coloured fills: also count pixels clearly darker than their
  // surroundings. Added after the solid-shape pass, so strokes drawn on a
  // removed fill come back.
  if (lineContrast > 0) {
    const hat = blackTopHat(gray, w, h, LINE_RADIUS);
    for (let i = 0; i < walls.length; i += 1) if (hat[i] >= lineContrast) walls[i] = 1;
  }
  const longSide = Math.max(w, h);
  walls = removeSmallBlobs(walls, w, h, Math.max(4, Math.round(longSide * 0.03)));

  const wallDistance = distanceTransform(walls, w, h);
  const open = new Uint8Array(w * h);
  for (let i = 0; i < open.length; i += 1) open[i] = wallDistance[i] > doorRadius ? 1 : 0;

  const { labels, components } = labelComponents(open, w, h);
  const minArea = (doorRadius * 4) ** 2;
  const corridorIds = new Set();
  const rooms = [];
  const keptIds = new Set();
  const outdoorIds = findPaperRegions(components, labels, gray, minArea);
  components.forEach((component) => {
    if (component.touchesBorder || component.area < minArea || outdoorIds.has(component.id)) return;
    keptIds.add(component.id);
    // Pole of inaccessibility: the pixel farthest from any wall (always inside).
    let maxDistance = 0;
    let pole = 0;
    for (let y = component.minY; y <= component.maxY; y += 1) {
      for (let x = component.minX; x <= component.maxX; x += 1) {
        const i = y * w + x;
        if (labels[i] === component.id && wallDistance[i] > maxDistance) {
          maxDistance = wallDistance[i];
          pole = i;
        }
      }
    }
    // In a rectangle every point of the centre line is equally far from the
    // walls; use the middle of those most-central pixels (snapped to one of
    // them, so the point stays inside L-shaped rooms) as the room's centre.
    let sx = 0;
    let sy = 0;
    let count = 0;
    const central = [];
    for (let y = component.minY; y <= component.maxY; y += 1) {
      for (let x = component.minX; x <= component.maxX; x += 1) {
        const i = y * w + x;
        if (labels[i] === component.id && wallDistance[i] >= maxDistance - 1) {
          sx += x;
          sy += y;
          count += 1;
          central.push(i);
        }
      }
    }
    if (count > 0) {
      const cx = sx / count;
      const cy = sy / count;
      let best = Infinity;
      central.forEach((i) => {
        const d = (i % w - cx) ** 2 + (Math.floor(i / w) - cy) ** 2;
        if (d < best) {
          best = d;
          pole = i;
        }
      });
    }
    // Closing door gaps shrank the region by doorRadius on every side; undo
    // that before comparing length and width, or narrow rooms look long.
    const shrunkWidth = Math.max(1, 2 * (maxDistance - doorRadius));
    const shrunkLength = component.area / shrunkWidth;
    const aspect = (shrunkLength + 2 * doorRadius) / (shrunkWidth + 2 * doorRadius);
    if (aspect >= corridorAspect) {
      corridorIds.add(component.id);
    } else {
      rooms.push({
        componentId: component.id,
        x: toPlan(pole % w),
        y: toPlan(Math.floor(pole / w)),
        area: component.area * factor * factor,
        bbox: {
          x: component.minX * factor,
          y: component.minY * factor,
          width: (component.maxX - component.minX + 1) * factor,
          height: (component.maxY - component.minY + 1) * factor,
        },
      });
    }
  });

  const corridorMask = new Uint8Array(w * h);
  let corridorWidthSum = 0;
  let corridorPixels = 0;
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i] !== -1 && corridorIds.has(labels[i])) {
      corridorMask[i] = 1;
      corridorWidthSum += wallDistance[i];
      corridorPixels += 1;
    }
  }
  const meanHalfWidth = corridorPixels > 0 ? corridorWidthSum / corridorPixels : doorRadius;

  const skeleton = thin(corridorMask, w, h);
  const raw = skeletonToGraph(skeleton, w, h);
  const pruned = pruneGraph(raw, Math.max(4, meanHalfWidth * 3));
  const segments = subdivideAtBends(pruned, Math.max(1.5, meanHalfWidth * 0.5));
  const merged = mergeCloseNodes(segments, Math.max(2, doorRadius));
  const joined = joinNearbyPieces(merged, doorRadius * 2 + meanHalfWidth * 2 + 2);

  // Doors: where each room meets a corridor, another room or the outside.
  const outsideIds = new Set(components.filter((c) => c.touchesBorder || outdoorIds.has(c.id)).map((c) => c.id));
  const seeds = new Int32Array(w * h).fill(-1);
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i] === -1) continue; // eslint-disable-line no-continue
    if (keptIds.has(labels[i])) seeds[i] = labels[i];
    else if (outsideIds.has(labels[i])) seeds[i] = OUTSIDE;
  }
  const entrances = [];
  const roomIndexByComponent = new Map(rooms.map((room, index) => [room.componentId, index]));
  const roomDoors = rooms.map(() => []);
  findDoors(seeds, walls, w, h).forEach((door) => {
    const point = { x: toPlan(door.x), y: toPlan(door.y) };
    if (door.a === OUTSIDE) {
      if (corridorIds.has(door.b) || roomIndexByComponent.has(door.b)) {
        entrances.push({ ...point, into: corridorIds.has(door.b) ? 'corridor' : roomIndexByComponent.get(door.b) });
      }
      return;
    }
    [[door.a, door.b], [door.b, door.a]].forEach(([own, other]) => {
      const index = roomIndexByComponent.get(own);
      if (index === undefined) return;
      if (corridorIds.has(other)) roomDoors[index].push({ ...point, to: 'corridor' });
      else if (roomIndexByComponent.has(other)) roomDoors[index].push({ ...point, to: roomIndexByComponent.get(other) });
    });
  });

  return {
    walkways: {
      nodes: joined.nodes.map((node) => ({ x: toPlan(node.x), y: toPlan(node.y) })),
      edges: joined.edges,
    },
    rooms: rooms.map(({ componentId, ...room }, index) => ({ ...room, doors: roomDoors[index] })),
    entrances,
    stats: {
      threshold: wallThreshold,
      factor,
      scanWidth: w,
      scanHeight: h,
      doorGap: Math.round(doorGap),
      corridorHalfWidth: Math.round(meanHalfWidth * factor),
      corridorRegions: corridorIds.size,
      roomRegions: rooms.length,
      ms: Date.now() - started,
    },
  };
};

/* ------------------------------------------------------------------------- */
/* Coloured paths (campus maps)                                               */
/* ------------------------------------------------------------------------- */

/** Longest side scanned for coloured paths: paths are thin, so keep detail. */
export const PATH_SCAN_MAX_DIMENSION = 1200;
export const DEFAULT_PATH_TOLERANCE = 16;
/** Colours closer than this are one swatch (compression splits flat colours into shades). */
const SWATCH_MERGE_DISTANCE = 20;

/**
 * The most common colours of an image, for choosing the path colour:
 * [{ color: [r, g, b], share }] (share = fraction of pixels), most common
 * first. Colours are grouped in steps of 16 per channel, each group is
 * reported by its most common exact colour, and near-identical shades
 * (JPEG/WebP compression) are merged into the more common one.
 */
export const dominantColors = (image, count = 8) => {
  const { data, width, height } = image;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 250000)));
  const groups = new Map();
  let total = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue; // eslint-disable-line no-continue
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4); // eslint-disable-line no-bitwise
      const exact = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]; // eslint-disable-line no-bitwise
      let group = groups.get(key);
      if (!group) {
        group = { count: 0, exact: new Map() };
        groups.set(key, group);
      }
      group.count += 1;
      group.exact.set(exact, (group.exact.get(exact) ?? 0) + 1);
      total += 1;
    }
  }
  const candidates = [...groups.values()]
    .sort((a, b) => b.count - a.count)
    .map((group) => {
      let best = 0;
      let bestCount = -1;
      group.exact.forEach((n, value) => {
        if (n > bestCount) {
          best = value;
          bestCount = n;
        }
      });
      return {
        color: [(best >> 16) & 255, (best >> 8) & 255, best & 255], // eslint-disable-line no-bitwise
        share: group.count / Math.max(1, total),
      };
    });
  const merged = [];
  candidates.forEach((candidate) => {
    const near = merged.find((m) => Math.hypot(
      m.color[0] - candidate.color[0],
      m.color[1] - candidate.color[1],
      m.color[2] - candidate.color[2],
    ) <= SWATCH_MERGE_DISTANCE);
    if (near) near.share += candidate.share;
    else merged.push({ ...candidate });
  });
  return merged.sort((a, b) => b.share - a.share).slice(0, count);
};

/**
 * Traces paths drawn as coloured lines (illustrated campus maps): pixels
 * within `pathTolerance` of `pathColor` are path, small gaps (labels printed
 * on a path) are closed, specks dropped, and the bands are thinned to centre
 * lines and turned into a walkway graph like scanFloorPlan's.
 *
 * @param {{ data, width, height }} image - RGBA pixels
 * @param {{ pathColor: number[], pathTolerance?: number }} options
 * @returns same shape as scanFloorPlan (rooms and entrances empty)
 */
export const scanPathColor = (image, options = {}) => {
  const started = Date.now();
  if (!image?.data || !(image.width > 0) || !(image.height > 0)) throw new TypeError('A map image is required.');
  if (image.data.length < image.width * image.height * 4) throw new RangeError('Image data is smaller than its dimensions.');
  const [tr, tg, tb] = options.pathColor;
  const tolerance = Number.isFinite(options.pathTolerance) ? options.pathTolerance : DEFAULT_PATH_TOLERANCE;
  const factor = Math.max(1, Math.ceil(Math.max(image.width, image.height) / PATH_SCAN_MAX_DIMENSION));
  const w = Math.ceil(image.width / factor);
  const h = Math.ceil(image.height / factor);
  const toPlan = (value) => Math.round(value * factor + factor / 2);

  // A scan pixel is path when any image pixel in its block has the colour.
  let mask = new Uint8Array(w * h);
  const limit = tolerance * tolerance;
  for (let y = 0; y < image.height; y += 1) {
    const row = Math.floor(y / factor) * w;
    for (let x = 0; x < image.width; x += 1) {
      const i = (y * image.width + x) * 4;
      const dr = image.data[i] - tr;
      const dg = image.data[i + 1] - tg;
      const db = image.data[i + 2] - tb;
      if (image.data[i + 3] >= 128 && dr * dr + dg * dg + db * db <= limit) mask[row + Math.floor(x / factor)] = 1;
    }
  }

  // Close small gaps (closing = dilate then erode the path mask).
  const inverted = new Uint8Array(w * h);
  for (let i = 0; i < inverted.length; i += 1) inverted[i] = mask[i] ? 0 : 255;
  const closed = rankFilter(rankFilter(inverted, w, h, 2, false), w, h, 2, true);
  for (let i = 0; i < mask.length; i += 1) mask[i] = closed[i] < 128 ? 1 : 0;
  const longSide = Math.max(w, h);
  mask = removeSmallBlobs(mask, w, h, Math.max(6, Math.round(longSide * 0.02)));

  const halfWidthOf = (m) => {
    const empty = new Uint8Array(w * h);
    for (let i = 0; i < empty.length; i += 1) empty[i] = m[i] ? 0 : 1;
    const depth = distanceTransform(empty, w, h);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < m.length; i += 1) {
      if (m[i]) {
        sum += depth[i];
        count += 1;
      }
    }
    return { halfWidth: count > 0 ? sum / count : 1, pathPixels: count };
  };

  // Labels printed on a path leave holes no wider than the path itself:
  // fill them (lawns between paths are far wider and stay open).
  const { halfWidth: firstHalfWidth } = halfWidthOf(mask);
  const gaps = new Uint8Array(w * h);
  for (let i = 0; i < gaps.length; i += 1) gaps[i] = mask[i] ? 0 : 1;
  const { labels: gapLabels, components: gapComponents } = labelComponents(gaps, w, h);
  const fill = new Set(gapComponents
    .filter((c) => !c.touchesBorder
      && Math.min(c.maxX - c.minX + 1, c.maxY - c.minY + 1) <= firstHalfWidth * 3)
    .map((c) => c.id));
  if (fill.size > 0) {
    for (let i = 0; i < mask.length; i += 1) if (fill.has(gapLabels[i])) mask[i] = 1;
  }

  const { halfWidth, pathPixels } = halfWidthOf(mask);

  const skeleton = thin(mask, w, h);
  const raw = skeletonToGraph(skeleton, w, h);
  const pruned = pruneGraph(raw, Math.max(6, halfWidth * 4));
  const segments = subdivideAtBends(pruned, Math.max(1.5, halfWidth * 0.6));
  const merged = mergeCloseNodes(segments, Math.max(3, halfWidth * 1.5));

  return {
    walkways: {
      nodes: merged.nodes.map((node) => ({ x: toPlan(node.x), y: toPlan(node.y) })),
      edges: merged.edges,
    },
    rooms: [],
    entrances: [],
    stats: {
      mode: 'pathColor',
      factor,
      scanWidth: w,
      scanHeight: h,
      pathShare: pathPixels / (w * h),
      corridorHalfWidth: Math.round(halfWidth * factor),
      doorGap: Math.round(halfWidth * factor * 2),
      corridorRegions: 0,
      roomRegions: 0,
      ms: Date.now() - started,
    },
  };
};
