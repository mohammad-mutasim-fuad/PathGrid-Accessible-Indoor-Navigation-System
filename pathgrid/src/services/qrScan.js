/**
 * Scanning a PathGrid sign from inside the app ("I'm lost").
 *
 * Signs carry a map link with a "you are here" place, e.g.
 *   https://pathgrid-573.web.app/?building=ENG_MAIN&start=N100
 * (see qrService). This module decides what a scanned code means:
 *
 *   parseScannedCode   text -> a PathGrid location, or why it is not one
 *   resolveScannedStart location -> set the start here, or open another
 *                      building's map, or "that place no longer exists"
 *
 * Only links to this site are followed, so a QR code pointing elsewhere is
 * never opened. Pure: no React, no camera.
 */
import { parseQrParams } from './routeUtils';

export const SCAN_MESSAGES = Object.freeze({
  'not-a-link': 'This QR code is not a PathGrid sign.',
  foreign: 'This QR code links to another website, not to this map. It was not opened.',
  'not-pathgrid': 'This link is not a PathGrid sign.',
  'not-a-location': 'This code shows the way to a place, not where you are. Look for a “You are here” sign.',
  'unknown-place': 'The place on this sign is no longer on the map. Choose your start from the list instead.',
});

/**
 * @param {string} text - the decoded QR content
 * @param {{ origin: string }} site - this app's origin (window.location.origin)
 * @returns {{ ok: true, buildingId: string, startNodeId: string|null, targetNodeId: string|null, floor: number|null, url: string }
 *          | { ok: false, reason: keyof SCAN_MESSAGES }}
 */
export const parseScannedCode = (text, { origin }) => {
  let url;
  try {
    url = new URL(String(text ?? '').trim());
  } catch {
    return { ok: false, reason: 'not-a-link' };
  }
  if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, reason: 'not-a-link' };
  if (url.origin !== origin) return { ok: false, reason: 'foreign' };
  const params = parseQrParams(url.searchParams);
  if (!params.buildingId) return { ok: false, reason: 'not-pathgrid' };
  if (!params.startNodeId) return { ok: false, reason: 'not-a-location' };
  return { ok: true, ...params, url: url.toString() };
};

/**
 * What to do with a scanned location on the map that is open.
 *
 * @param {object} location - a successful parseScannedCode result
 * @param {object} context
 * @param {string} context.homeBuildingId - the building the map was opened for
 * @param {Set<string>|null} context.siteBuildingIds - on a campus, every loaded building (else null)
 * @param {Map<string, object>} context.nodeById - nodes of the routing graph
 * @param {(buildingId: string, nodeId: string) => string} context.toGraphId - building + node id -> graph id
 * @returns {{ action: 'set-start', nodeId: string }
 *          | { action: 'open', url: string }
 *          | { action: 'error', reason: 'unknown-place' }}
 */
export const resolveScannedStart = (location, {
  homeBuildingId, siteBuildingIds = null, nodeById, toGraphId,
}) => {
  const onThisMap = siteBuildingIds ? siteBuildingIds.has(location.buildingId) : location.buildingId === homeBuildingId;
  if (!onThisMap) return { action: 'open', url: location.url };
  const nodeId = siteBuildingIds ? toGraphId(location.buildingId, location.startNodeId) : location.startNodeId;
  return nodeById.has(nodeId) ? { action: 'set-start', nodeId } : { action: 'error', reason: 'unknown-place' };
};
