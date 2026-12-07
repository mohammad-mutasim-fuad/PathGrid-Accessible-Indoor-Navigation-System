/**
 * Temporary closures and notices ("Elevator 2 closed until Friday").
 *
 * Stored on the building document as `closures` (not in published
 * versions), so they take effect at once without publishing:
 *
 *   { id, kind: 'elevator' | 'path' | 'notice',
 *     elevator?: transition id or node id        (kind 'elevator')
 *     path?: { floor, source, target }           (kind 'path')
 *     place?: node id                            (kind 'notice', optional)
 *     reason: string, until: 'YYYY-MM-DD' | null (inclusive; null = until removed),
 *     created_by, created_at }
 *
 * A closure ends on its own: after its `until` day it is simply no longer
 * applied, on every visitor's device, so nothing stays switched off by
 * mistake. Closed elevators and paths are left out of routing; notices are
 * shown to visitors.
 *
 * Pure: no React, no Firebase.
 */

export const CLOSURE_KINDS = Object.freeze(['elevator', 'path', 'notice']);
export const MAX_CLOSURES = 100;
export const MAX_REASON_LENGTH = 200;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" of `date` in the device's time zone. */
export const localDay = (date = new Date()) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** True while a closure applies: no end date, or today is on or before it. */
export const isActive = (closure, today = localDay()) => !closure?.until || closure.until >= today;

export const activeClosures = (closures, today = localDay()) => (Array.isArray(closures) ? closures : [])
  .filter((closure) => CLOSURE_KINDS.includes(closure?.kind) && isActive(closure, today));

/** Next free id ("X1", "X2", …). */
export const nextClosureId = (closures) => {
  const taken = new Set((closures ?? []).map((c) => c.id));
  let n = 1;
  while (taken.has(`X${n}`)) n += 1;
  return `X${n}`;
};

/**
 * Checks a closure before saving.
 * @returns {string[]} user-facing errors
 */
export const validateClosure = (closure, today = localDay()) => {
  const errors = [];
  if (!CLOSURE_KINDS.includes(closure?.kind)) errors.push('Choose what is closed.');
  if (closure?.kind === 'elevator' && !closure.elevator) errors.push('Choose the elevator.');
  if (closure?.kind === 'path' && !(closure.path?.source && closure.path?.target && Number.isInteger(closure.path?.floor))) {
    errors.push('Choose the path.');
  }
  const reason = typeof closure?.reason === 'string' ? closure.reason.trim() : '';
  if (!reason) errors.push('Say why, so visitors know (e.g. “Maintenance”).');
  if (reason.length > MAX_REASON_LENGTH) errors.push(`Keep the reason under ${MAX_REASON_LENGTH} characters.`);
  if (closure?.until != null) {
    if (!DATE_PATTERN.test(closure.until)) errors.push('The end date is not valid.');
    else if (closure.until < today) errors.push('The end date has already passed.');
  }
  return errors;
};

const edgeMatches = (edge, path) => (edge.source === path.source && edge.target === path.target)
  || (edge.source === path.target && edge.target === path.source);

/**
 * Floors with active closures applied for routing: closed elevators and
 * paths are marked out of service (the router already avoids those).
 * Returns the same floors when nothing applies.
 */
export const applyClosures = (floors, closures, today = localDay()) => {
  const active = activeClosures(closures, today).filter((c) => c.kind !== 'notice');
  if (active.length === 0) return floors;
  const elevators = new Set(active.filter((c) => c.kind === 'elevator').map((c) => c.elevator));
  const paths = active.filter((c) => c.kind === 'path').map((c) => c.path);
  return (floors ?? []).map((floor) => {
    const topology = floor.graph_topology ?? { nodes: [], edges: [] };
    const floorPaths = paths.filter((p) => p.floor === floor.floor_number);
    return {
      ...floor,
      graph_topology: {
        ...topology,
        nodes: topology.nodes.map((node) => (node.type === 'elevator' && (elevators.has(node.transition_id) || elevators.has(node.id))
          ? { ...node, out_of_service: true }
          : node)),
        edges: topology.edges.map((edge) => (floorPaths.some((p) => edgeMatches(edge, p)) ? { ...edge, out_of_service: true } : edge)),
      },
    };
  });
};

/** "until Fri 12 Dec" / "until further notice" */
export const formatUntil = (until, locale) => {
  if (!until) return 'until further notice';
  const [y, m, d] = until.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `until ${new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(date)}`;
};

/**
 * A sentence for visitors: "Elevator 2 (East) is closed until Fri 12 Dec:
 * maintenance." Names come from `nameOf(id)`.
 */
export const describeClosure = (closure, nameOf = (id) => id) => {
  const until = formatUntil(closure.until);
  const reason = closure.reason?.trim() ? `: ${closure.reason.trim()}` : '';
  if (closure.kind === 'elevator') return `${nameOf(closure.elevator)} is closed ${until}${reason}.`;
  if (closure.kind === 'path') {
    return `The way between ${nameOf(closure.path.source)} and ${nameOf(closure.path.target)} is closed ${until}${reason}.`;
  }
  const subject = closure.place ? nameOf(closure.place) : 'Notice';
  return closure.place ? `${subject}: ${closure.reason?.trim() ?? ''} (${until}).` : `${closure.reason?.trim() ?? ''} (${until}).`;
};

/** Active notices about a place (for a visitor's chosen destination). */
export const noticesForPlace = (closures, placeId, today = localDay()) => activeClosures(closures, today)
  .filter((closure) => closure.kind === 'notice' && closure.place === placeId);

/**
 * Notices for visitors from the buildings on the map:
 * [{ key, buildingId, place, kind, text }]. Names come from each building's
 * floors (elevators by their shaft id too); on a campus (several buildings)
 * the text starts with the building name.
 *
 * @param {{ building: object, floors: object[] }[]} entries
 */
export const buildVisitorNotices = (entries, today = localDay()) => {
  const list = (entries ?? []).filter((entry) => entry?.building);
  return list.flatMap(({ building, floors }) => {
    const names = new Map();
    (floors ?? []).forEach((floor) => (floor.graph_topology?.nodes ?? []).forEach((node) => {
      names.set(node.id, node.name ?? node.id);
      if (node.type === 'elevator' && node.transition_id && !names.has(node.transition_id)) names.set(node.transition_id, node.name ?? node.id);
    }));
    const prefix = list.length > 1 ? `${building.building_name ?? building.building_id}: ` : '';
    return activeClosures(building.closures, today).map((closure) => ({
      key: `${building.building_id}:${closure.id}`,
      buildingId: building.building_id,
      place: closure.place ?? null,
      kind: closure.kind,
      text: `${prefix}${describeClosure(closure, (id) => names.get(id) ?? id)}`,
    }));
  });
};
