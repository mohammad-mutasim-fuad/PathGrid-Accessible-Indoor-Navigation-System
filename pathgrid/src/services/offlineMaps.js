/**
 * Maps saved for offline use: building, reading and checking the records
 * offlineStore.js keeps on the device.
 *
 * A record holds a whole campus (or one building when it is in no campus):
 *
 *   { key, format, home_building_id, campus, campus_stamp,
 *     buildings: [{ building_id, stamp, version, encoding, data }],
 *     plans: [{ collection, doc_id, plan }], saved_at, bytes }
 *
 * Each building's map content ({ format, building, floors, closures }, as
 * dbService.loadBuildingContent returns it) is stored the way visitor packs
 * store it: gzip + base64 where the browser can, plain JSON otherwise.
 * Closures are applied when the map is opened, not when it is saved, so a
 * closure that ends while the visitor is offline ends on time.
 *
 * `stamp` (publishService.visitorMapStamp) changes whenever what a visitor
 * sees changes (a publish, live edits of an unpublished building, closures),
 * so comparing stamps tells whether a saved copy is out of date.
 *
 * Pure: no React, no Firebase, no storage.
 */
import { decodePackContent, encodePackContent } from './visitorPack';
import { visitorMapStamp } from './publishService';
import { parseFloorPlanPointer } from './floorPlanService';

export const OFFLINE_FORMAT = 1;

/** The record key for the site a building is saved with. */
export const offlineSiteKey = (campus, buildingId) => (campus?.campus_id
  ? `campus:${campus.campus_id}`
  : `building:${buildingId}`);

/** What a campus contributes to the saved copy changing (null without a campus). */
export const campusStamp = (campus) => (campus ? campus.last_updated_timestamp ?? campus.updated_at ?? '' : null);

/**
 * Encodes one building's map content for saving.
 * @param {{ building: object, floors: object[], closures?: object[], version?: number|null }} content
 * @param {{ compress?: boolean }} [options]
 */
export const encodeOfflineBuilding = async (content, options) => {
  const { building, floors, closures = [], version = null } = content;
  const { encoding, data } = await encodePackContent({
    format: OFFLINE_FORMAT, building, floors, closures: closures ?? [],
  }, options);
  return {
    building_id: building.building_id,
    stamp: visitorMapStamp(building) ?? '',
    version: Number.isInteger(version) ? version : null,
    encoding,
    data,
  };
};

/** Approximate bytes a record takes on the device (its stored strings dominate). */
export const estimateSiteBytes = ({ campus = null, buildings = [], plans = [] }) => (
  (campus ? JSON.stringify(campus).length : 0)
  + buildings.reduce((sum, entry) => sum + (entry.data?.length ?? 0), 0)
  + plans.reduce((sum, entry) => sum + (entry.plan?.data?.length ?? 0) + JSON.stringify(entry.plan?.text_labels ?? []).length, 0)
);

/**
 * A complete record to save.
 * @param {{ homeBuildingId: string, campus: object|null, buildings: object[], plans: object[], savedAt: string }} input
 *   `buildings` are encodeOfflineBuilding results, `plans` { collection, doc_id, plan }.
 */
export const buildOfflineSite = ({
  homeBuildingId, campus = null, buildings, plans = [], savedAt,
}) => {
  if (!homeBuildingId) throw new TypeError('homeBuildingId is required.');
  if (!Array.isArray(buildings) || !buildings.some((entry) => entry.building_id === homeBuildingId)) {
    throw new Error('The saved copy must include the building it was saved from.');
  }
  return {
    key: offlineSiteKey(campus, homeBuildingId),
    format: OFFLINE_FORMAT,
    home_building_id: homeBuildingId,
    campus,
    campus_stamp: campusStamp(campus),
    buildings,
    plans,
    saved_at: savedAt,
    bytes: estimateSiteBytes({ campus, buildings, plans }),
  };
};

const isUsableRecord = (record) => record?.format === OFFLINE_FORMAT && Array.isArray(record.buildings);

/**
 * The saved record that holds a building, or null. A record saved from that
 * building wins over a campus record that merely includes it; otherwise the
 * most recently saved one.
 */
export const findOfflineSite = (records, buildingId) => {
  const holding = (records ?? [])
    .filter((record) => isUsableRecord(record) && record.buildings.some((entry) => entry.building_id === buildingId))
    .sort((a, b) => Number(b.home_building_id === buildingId) - Number(a.home_building_id === buildingId)
      || String(b.saved_at ?? '').localeCompare(String(a.saved_at ?? '')));
  return holding[0] ?? null;
};

/**
 * One building's saved content: { building, floors, closures, version }.
 * Throws when the record does not hold it or it cannot be read.
 */
export const readOfflineBuilding = async (record, buildingId) => {
  const entry = isUsableRecord(record) ? record.buildings.find((item) => item.building_id === buildingId) : null;
  if (!entry) throw new Error(`"${buildingId}" is not saved for offline use.`);
  const content = await decodePackContent(entry);
  if (!content || content.format !== OFFLINE_FORMAT || typeof content.building !== 'object' || !Array.isArray(content.floors)) {
    throw new Error(`The saved copy of "${buildingId}" is incomplete.`);
  }
  if (content.building.building_id !== buildingId || content.floors.some((floor) => floor?.building_id !== buildingId)) {
    throw new Error(`The saved copy of "${buildingId}" holds another building.`);
  }
  return {
    building: content.building,
    floors: content.floors,
    closures: Array.isArray(content.closures) ? content.closures : [],
    version: entry.version,
  };
};

/** A saved floor or site plan document, or null. */
export const findOfflinePlan = (records, docId, collection) => {
  for (const record of records ?? []) {
    if (isUsableRecord(record)) {
      const match = (record.plans ?? []).find((entry) => entry.doc_id === docId && entry.collection === collection);
      if (match?.plan) return match.plan;
    }
  }
  return null;
};

/** Plan documents a site's maps point at, without repeats: [{ collection, docId }]. */
export const planRefsFor = (campus, contents) => {
  const urls = [
    campus?.site_plan_image_url,
    ...(contents ?? []).flatMap((content) => (content.floors ?? []).map((floor) => floor.floor_plan_image_url)),
  ];
  const seen = new Set();
  return urls.map(parseFloorPlanPointer).filter((ref) => {
    if (!ref) return false;
    const id = `${ref.collection}/${ref.docId}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map(({ collection, docId }) => ({ collection, docId }));
};

/**
 * True when a saved record no longer matches what visitors see now: a
 * building changed, buildings joined or left the campus, or the campus
 * (paths, connections, site map) changed.
 * @param {object} record
 * @param {{ campus?: object|null, buildings: object[] }} current the loaded
 *   buildings (as dbService.loadBuildingGraph returns their `building`)
 */
export const isOfflineSiteStale = (record, { campus = null, buildings }) => {
  if (!isUsableRecord(record)) return true;
  if (campusStamp(campus) !== (record.campus_stamp ?? null)) return true;
  const saved = new Map(record.buildings.map((entry) => [entry.building_id, entry.stamp]));
  if (saved.size !== buildings.length) return true;
  return buildings.some((building) => saved.get(building.building_id) !== (visitorMapStamp(building) ?? ''));
};

/** "850 KB", "2.3 MB" */
export const formatBytes = (bytes) => {
  if (!Number.isFinite(bytes) || bytes < 1024 * 1024) return `${Math.max(1, Math.round((bytes || 0) / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
