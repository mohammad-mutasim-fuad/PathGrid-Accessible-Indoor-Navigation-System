/**
 * Signage kit: the printable signs for a building.
 *
 * - "You are here" signs (kind "start"): one per entrance, lift, staircase…
 *   of the chosen types, on one floor or all floors. Scanning opens the map
 *   with that spot as the start.
 * - "Directions to" posters (kind "to"): one per chosen destination.
 *   Scanning opens the map with that place as the destination.
 *
 * The choice travels in the print page's URL (see signParamsFromSearch), so
 * the sheet can be reopened or bookmarked.
 *
 * Pure: no React, no Firebase.
 */
import { buildNavigationUrl, getQrNodeOptions, QR_NODE_TYPES } from './qrService';
import { SELECTABLE_NODE_TYPES } from './routeUtils';

export const SIGN_KINDS = Object.freeze(['start', 'to']);
export const SIGN_SIZES = Object.freeze(['a4', 'a5']);
/** Where "you are here" signs usually go. */
export const DEFAULT_SIGN_TYPES = Object.freeze(['entrance', 'elevator', 'stairs']);
/** Most signs printed at once (a whole building rarely needs more). */
export const MAX_SIGNS = 200;

const floorsOf = (floors) => (Array.isArray(floors) ? floors : [])
  .filter((floor) => Number.isInteger(floor?.floor_number))
  .sort((a, b) => a.floor_number - b.floor_number);

/** Places visitors can choose as a destination, across all floors (for posters). */
export const getPosterOptions = (floors) => floorsOf(floors).flatMap((floor) => getQrNodeOptions(
  (floor.graph_topology?.nodes ?? []).filter((node) => SELECTABLE_NODE_TYPES.includes(node.type) && node.hidden !== true),
).map((option) => ({ ...option, floor: floor.floor_number })));

/**
 * @param {object} options
 * @param {object} options.building
 * @param {object[]} options.floors
 * @param {'start'|'to'} options.kind
 * @param {string[]} [options.types] - node types, for "start"
 * @param {number|null} [options.floor] - one floor, or null for all (for "start")
 * @param {string[]} [options.nodeIds] - destinations, for "to"
 * @param {string} options.origin
 * @param {string} [options.basePath]
 * @returns {{ key, kind, nodeId, name, typeLabel, floor, url }[]}
 */
export const buildSigns = ({
  building, floors, kind, types = DEFAULT_SIGN_TYPES, floor = null, nodeIds = [], origin, basePath = '',
}) => {
  const buildingId = building?.building_id;
  if (!buildingId || !SIGN_KINDS.includes(kind)) return [];
  let places;
  if (kind === 'start') {
    const wanted = new Set(types.filter((type) => QR_NODE_TYPES.includes(type)));
    places = floorsOf(floors)
      .filter((f) => floor === null || f.floor_number === floor)
      .flatMap((f) => getQrNodeOptions((f.graph_topology?.nodes ?? []).filter((node) => node.hidden !== true))
        .filter((option) => wanted.has(option.type))
        .map((option) => ({ ...option, floor: f.floor_number })));
  } else {
    const byId = new Map(getPosterOptions(floors).map((option) => [option.id, option]));
    places = [...new Set(nodeIds)].map((id) => byId.get(id)).filter(Boolean);
  }
  return places.slice(0, MAX_SIGNS).map((place) => ({
    key: `${kind}:${place.floor}:${place.id}`,
    kind,
    nodeId: place.id,
    name: place.name,
    typeLabel: place.typeLabel,
    floor: place.floor,
    url: buildNavigationUrl({
      origin, basePath, buildingId, floor: place.floor, nodeId: place.id, mode: kind,
    }),
  }));
};

/** Query string for the print page. */
export const signSearch = ({
  buildingId, kind, types, floor, nodeIds, size,
}) => {
  const params = new URLSearchParams({ building: buildingId, kind, size });
  if (kind === 'start') {
    params.set('types', types.join(','));
    params.set('floor', floor === null ? 'all' : String(floor));
  } else {
    params.set('nodes', nodeIds.join(','));
  }
  return `?${params}`;
};

/** Reads the print page's query string back (unknown values fall back to defaults). */
export const signParamsFromSearch = (searchParams) => {
  const list = (key) => (searchParams.get(key) ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const floorText = searchParams.get('floor');
  const floor = floorText && floorText !== 'all' && Number.isInteger(Number(floorText)) ? Number(floorText) : null;
  const kind = SIGN_KINDS.includes(searchParams.get('kind')) ? searchParams.get('kind') : 'start';
  const types = list('types');
  return {
    buildingId: searchParams.get('building') || null,
    kind,
    types: types.length > 0 ? types : [...DEFAULT_SIGN_TYPES],
    floor,
    nodeIds: list('nodes'),
    size: SIGN_SIZES.includes(searchParams.get('size')) ? searchParams.get('size') : 'a4',
  };
};

/** What the sign tells visitors to do. */
export const signInstruction = (sign) => (sign.kind === 'start'
  ? 'Scan with your phone camera to see the map with your route from here. No app or sign-in needed.'
  : `Scan with your phone camera for step-by-step directions to ${sign.name}. No app or sign-in needed.`);
