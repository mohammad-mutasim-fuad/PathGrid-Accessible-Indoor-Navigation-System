/**
 * Map distances and scale (map units per metre). Kept separate from the
 * admin-only topologyEditor so the public bundle (dbService) can use it.
 */

/** Scale assumed when a building has no units_per_meter. */
export const DEFAULT_UNITS_PER_METER = 10;

/** Edge weight in metres from node coordinates, rounded to 0.1 m. */
export const computeEdgeWeight = (a, b, unitsPerMeter = DEFAULT_UNITS_PER_METER) => {
  const scale = unitsPerMeter > 0 ? unitsPerMeter : DEFAULT_UNITS_PER_METER;
  return Math.round((Math.hypot(a.x - b.x, a.y - b.y) / scale) * 10) / 10;
};

/**
 * True when an edge weight is (still) the measured length of the edge,
 * allowing for 0.1 m rounding. Other weights were typed in by an admin.
 */
export const isMeasuredWeight = (weight, measured) => Math.abs(weight - measured) <= 0.1 + 1e-9;

/** Accepted range for units_per_meter (map units, i.e. plan pixels, per metre). */
export const MIN_UNITS_PER_METER = 0.1;
export const MAX_UNITS_PER_METER = 1000;

/**
 * units_per_meter from a measured line: `mapDistance` map units correspond to
 * `meters` in reality. Throws a user-facing error for unusable input.
 */
export const computeUnitsPerMeter = (mapDistance, meters) => {
  if (!Number.isFinite(mapDistance) || mapDistance <= 0) {
    throw new RangeError('Click two different points to measure a line first.');
  }
  if (!Number.isFinite(meters) || meters <= 0) {
    throw new RangeError('Enter the real length in metres (a number greater than 0).');
  }
  const value = Math.round((mapDistance / meters) * 1000) / 1000;
  if (value < MIN_UNITS_PER_METER || value > MAX_UNITS_PER_METER) {
    throw new RangeError(`That gives ${value} map units per metre, which is outside the supported range (${MIN_UNITS_PER_METER}–${MAX_UNITS_PER_METER}). Check the length you entered.`);
  }
  return value;
};

/**
 * Re-weights a floor's edges for a new scale. An edge whose weight is missing
 * or still equals its auto-computed length (±0.1 m) is recomputed; any other
 * weight was typed in by an admin and is kept.
 *
 * @returns {{ topology: object, rescaled: number, kept: number }}
 */
export const rescaleTopology = (topology, oldUnitsPerMeter, newUnitsPerMeter) => {
  const nodeById = new Map((topology?.nodes ?? []).map((node) => [node.id, node]));
  let rescaled = 0;
  let kept = 0;
  const edges = (topology?.edges ?? []).map((edge) => {
    const a = nodeById.get(edge.source);
    const b = nodeById.get(edge.target);
    if (!a || !b) return edge;
    const auto = computeEdgeWeight(a, b, oldUnitsPerMeter);
    const isAuto = edge.weight === undefined || isMeasuredWeight(edge.weight, auto);
    if (!isAuto) {
      kept += 1;
      return edge;
    }
    const weight = computeEdgeWeight(a, b, newUnitsPerMeter);
    if (weight === edge.weight) return edge;
    rescaled += 1;
    return { ...edge, weight };
  });
  return {
    topology: { nodes: topology?.nodes ?? [], edges },
    rescaled,
    kept,
  };
};
