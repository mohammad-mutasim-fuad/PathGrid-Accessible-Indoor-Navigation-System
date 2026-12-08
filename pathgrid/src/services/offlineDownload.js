/**
 * Offline campus download: saves everything visitors need to find their way
 * around a campus (each building's map, floor plan images and the campus
 * site map) on the device, so the map keeps working without a connection.
 *
 * Published buildings come from their visitor packs (one read each, see
 * visitorPack.js); dbService opens the saved copy when the device is
 * offline or Firestore cannot answer. Records are built by offlineMaps.js
 * and kept by offlineStore.js.
 */
import {
  getFloorPlan, getSavedSite, listBuildings, listCampuses, listSavedSites, loadBuildingContent,
} from './dbService';
import { isFirebaseConfigured } from './firebase';
import { isRoutableCampus } from './campusGraph';
import {
  buildOfflineSite, encodeOfflineBuilding, isOfflineSiteStale, planRefsFor,
} from './offlineMaps';
import { deleteSite, isOfflineStoreAvailable, putSite } from './offlineStore';

/** Whether this device can save maps for offline use. */
export const canSaveOffline = () => isFirebaseConfigured && isOfflineStoreAvailable();

const isQuotaError = (error) => error?.name === 'QuotaExceededError'
  || /quota/i.test(String(error?.message ?? ''));

/** Asks the browser to keep saved maps when space runs low (best effort, never blocks). */
const requestPersistentStorage = async () => {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      if (!(await navigator.storage.persisted?.())) await navigator.storage.persist();
    }
  } catch {
    // Not supported or refused: maps are still saved, just evictable.
  }
};

/** Campus fields worth keeping on the device (no editor list), as plain data. */
const storableCampus = (campus) => {
  if (!campus) return null;
  const { editors, ...rest } = campus;
  return JSON.parse(JSON.stringify(rest));
};

/**
 * Saves the campus a building belongs to (or the building alone when it is
 * in no routable campus) for offline use, replacing any earlier copy.
 * Resolves to the saved record.
 *
 * @param {string} buildingId
 * @param {{ onProgress?: (progress: { done: number, total: number }) => void }} [options]
 */
export const saveSiteForOffline = async (buildingId, { onProgress } = {}) => {
  if (!buildingId) throw new TypeError('buildingId is required.');
  if (!canSaveOffline()) throw new Error('This browser cannot save maps for offline use.');

  const [campuses, buildingDocs] = await Promise.all([listCampuses(), listBuildings()]);
  const found = campuses.find((c) => c.building_ids.includes(buildingId)) ?? null;
  const campus = isRoutableCampus(found) ? found : null;
  const buildingIds = campus ? campus.building_ids : [buildingId];
  const known = new Map(buildingDocs.map((b) => [b.id, b]));

  let done = 0;
  let total = buildingIds.length;
  const report = () => onProgress?.({ done, total });
  report();

  // One building at a time keeps a phone's memory and connection calm.
  const contents = [];
  for (const id of buildingIds) {
    try {
      // eslint-disable-next-line no-await-in-loop
      contents.push(await loadBuildingContent(id, { building: known.get(id) }));
    } catch (error) {
      // The building the visitor is in must be saved; others are best effort,
      // just as the live campus map leaves out members that fail to load.
      if (id === buildingId) throw error;
      // eslint-disable-next-line no-console
      console.warn(`[PathGrid] "${id}" could not be saved for offline use.`, error);
    }
    done += 1;
    report();
  }

  const refs = planRefsFor(campus, contents);
  total += refs.length;
  report();
  const plans = [];
  for (const ref of refs) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const plan = await getFloorPlan(ref.docId, ref.collection);
      if (plan) plans.push({ collection: ref.collection, doc_id: ref.docId, plan });
    } catch (error) {
      // A missing plan image only loses the background picture, not the routes.
      // eslint-disable-next-line no-console
      console.warn(`[PathGrid] Plan image ${ref.collection}/${ref.docId} could not be saved for offline use.`, error);
    }
    done += 1;
    report();
  }

  const record = buildOfflineSite({
    homeBuildingId: buildingId,
    campus: storableCampus(campus),
    buildings: await Promise.all(contents.map((content) => encodeOfflineBuilding(content))),
    plans,
    savedAt: new Date().toISOString(),
  });

  await requestPersistentStorage();
  try {
    await putSite(record);
  } catch (error) {
    if (isQuotaError(error)) throw new Error('There is not enough free space on this device to save the map.');
    throw error;
  }
  // A building that joined (or left) a campus was saved under another key before.
  const older = (await listSavedSites())
    .filter((other) => other.key !== record.key && other.home_building_id === buildingId);
  await Promise.all(older.map((other) => deleteSite(other.key).catch(() => {})));
  return record;
};

/** Removes a saved copy. */
export const removeSavedSite = async (key) => {
  if (!key) throw new TypeError('key is required.');
  await deleteSite(key);
};

/**
 * The saved copy holding a building and whether it still matches what the
 * page shows: { record, stale } or null when the building is not saved.
 * @param {string} buildingId
 * @param {{ campus?: object|null, buildings: object[] }} current the buildings
 *   (and campus) the page loaded from Firestore
 */
export const getSavedSiteStatus = async (buildingId, current) => {
  const record = await getSavedSite(buildingId);
  if (!record) return null;
  return { record, stale: current ? isOfflineSiteStale(record, current) : false };
};
