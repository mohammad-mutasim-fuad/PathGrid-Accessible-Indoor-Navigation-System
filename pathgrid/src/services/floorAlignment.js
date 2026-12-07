/**
 * Floor alignment: each floor's plan is drawn from its own top-left corner,
 * so floors scanned from differently cropped pages do not line up. A floor
 * can carry `alignment: { dx, dy }` (map units) that moves it into the
 * building's shared grid: a point (x, y) on the floor is at (x + dx, y + dy)
 * in that grid. Floors are still drawn in their own coordinates; the
 * alignment is used where floors are compared (stair/lift link suggestions,
 * the route search's distance estimate, map health).
 *
 * The lowest floor anchors the grid and is never shifted. Every other floor
 * is aligned to the nearest floor below it, using stairs and lifts, which
 * sit in the same place on every floor.
 *
 * Pure: no React, no Firebase.
 */
import { isVerticalNode, transitionGroupKey } from './graphBuilder';

/** Largest offset accepted (the rules bound it too). */
export const MAX_ALIGNMENT = 100000;
/** How close (metres) two stairs/lifts must land to count as the same one. */
export const ALIGNMENT_TOLERANCE_METERS = 3;

export const NO_ALIGNMENT = Object.freeze({ dx: 0, dy: 0 });

/** A floor's alignment, or none. */
export const alignmentOf = (floor) => {
  const a = floor?.alignment;
  return a && Number.isFinite(a.dx) && Number.isFinite(a.dy) ? { dx: a.dx, dy: a.dy } : NO_ALIGNMENT;
};

/** Valid offset, rounded to 0.1 map unit. */
export const normalizeAlignment = ({ dx, dy }) => {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > MAX_ALIGNMENT || Math.abs(dy) > MAX_ALIGNMENT) {
    throw new RangeError(`An alignment must be two numbers between -${MAX_ALIGNMENT} and ${MAX_ALIGNMENT}.`);
  }
  return { dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 };
};

/** Where a node of a floor sits in the building's grid. */
export const alignedPoint = (node, alignment = NO_ALIGNMENT) => ({ x: node.x + alignment.dx, y: node.y + alignment.dy });

/** The floor another floor is aligned to: the nearest one below (none for the lowest floor). */
export const referenceFloorFor = (floors, floorNumber) => (floors ?? [])
  .filter((floor) => Number.isInteger(floor.floor_number) && floor.floor_number < floorNumber)
  .sort((a, b) => b.floor_number - a.floor_number)[0] ?? null;

const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;

/**
 * The alignment that puts this floor's stairs and lifts on top of the
 * reference floor's.
 *
 * @param {object} params
 * @param {object[]} params.floors - all floors (the reference keeps its own alignment)
 * @param {number} params.floorNumber
 * @param {{ nodes: object[] }} params.topology - the floor being aligned (as edited)
 * @param {number} [params.unitsPerMeter]
 * @returns {null | {
 *   alignment: { dx, dy }, reference: number, matched: number, total: number,
 *   method: 'linked' | 'matched', pairs: { node, target }[],
 * }} null when there is nothing to align with
 */
export const suggestAlignment = ({
  floors, floorNumber, topology, unitsPerMeter = 10,
}) => {
  const reference = referenceFloorFor(floors, floorNumber);
  if (!reference) return null;
  const refAlignment = alignmentOf(reference);
  const moving = (topology?.nodes ?? []).filter(isVerticalNode);
  const targets = (reference.graph_topology?.nodes ?? []).filter(isVerticalNode)
    .map((node) => ({ node, at: alignedPoint(node, refAlignment) }));
  if (moving.length === 0 || targets.length === 0) return null;

  const finish = (pairs, method) => ({
    alignment: normalizeAlignment({
      dx: mean(pairs.map((p) => p.target.at.x - p.node.x)),
      dy: mean(pairs.map((p) => p.target.at.y - p.node.y)),
    }),
    reference: reference.floor_number,
    matched: pairs.length,
    total: moving.length,
    method,
    pairs: pairs.map((p) => ({ node: p.node, target: p.target.node })),
  });

  // Stairs/lifts already linked to the reference floor say exactly where it is.
  const linked = moving.flatMap((node) => {
    if (!node.transition_id) return [];
    const target = targets.find((t) => t.node.transition_id && transitionGroupKey(t.node) === transitionGroupKey(node));
    return target ? [{ node, target }] : [];
  });
  if (linked.length > 0) return finish(linked, 'linked');

  // Otherwise: the shift that lands the most stairs/lifts on one of the same type.
  const tolerance = ALIGNMENT_TOLERANCE_METERS * (unitsPerMeter > 0 ? unitsPerMeter : 10);
  const pairsFor = (dx, dy) => {
    const used = new Set();
    const pairs = [];
    moving.forEach((node) => {
      let best = null;
      targets.forEach((target, k) => {
        if (used.has(k) || target.node.type !== node.type) return;
        const d = Math.hypot(node.x + dx - target.at.x, node.y + dy - target.at.y);
        if (d <= tolerance && (!best || d < best.d)) best = { k, d, target };
      });
      if (best) {
        used.add(best.k);
        pairs.push({ node, target: best.target, d: best.d });
      }
    });
    return pairs;
  };
  let best = null;
  moving.forEach((node) => targets.forEach((target) => {
    if (target.node.type !== node.type) return;
    const pairs = pairsFor(target.at.x - node.x, target.at.y - node.y);
    const error = mean(pairs.map((p) => p.d));
    if (!best || pairs.length > best.pairs.length || (pairs.length === best.pairs.length && error < best.error)) {
      best = { pairs, error };
    }
  }));
  return best && best.pairs.length > 0 ? finish(best.pairs, 'matched') : null;
};

/** "12 m right and 3 m down" for an offset (or "lines up already"). */
export const describeAlignment = ({ dx, dy }, unitsPerMeter = 10) => {
  const scale = unitsPerMeter > 0 ? unitsPerMeter : 10;
  const part = (value, plus, minus) => {
    const metres = Math.round((Math.abs(value) / scale) * 10) / 10;
    return metres >= 0.1 ? `${metres} m ${value > 0 ? plus : minus}` : '';
  };
  const parts = [part(dx, 'right', 'left'), part(dy, 'down', 'up')].filter(Boolean);
  return parts.length > 0 ? parts.join(' and ') : 'no shift';
};
