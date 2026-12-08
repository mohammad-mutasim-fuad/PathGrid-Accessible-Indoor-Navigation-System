/**
 * Firestore data access for PathGrid (PRD Section 3 & 5).
 *
 * Collections:
 *   buildings/{building_id}            building metadata + isMapUpdated flag
 *   floors/{building_id}_FL{nn}        one document per floor, packed graph_topology
 *   floor_plans/{building_id}_FL{nn}   compressed floor plan image (see floorPlanService)
 *   campuses/{campus_id}               buildings of a campus + connections between them
 *   building_packs/{building_id}__v{n} one-read copy of a published version (visitorPack)
 *
 * Public reads fall back to maps the visitor saved for offline use
 * (offlineStore), then to src/data/mockMapData.json, when Firebase is not
 * configured or the network/cache cannot serve the request. Admin writes
 * always require a live, authenticated Firestore connection.
 */
import {
  collection,
  doc,
  documentId,
  endAt,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAt,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, isFirebaseConfigured, requireDb } from './firebase';
import {
  buildBuildingGraph, floorDocId, getNextFloorNumber, planFloorDeletion, validateTopology, validateTransitionWeights,
} from './graphBuilder';
import {
  canvasSizeWithPlan, FLOOR_PLANS_COLLECTION, floorPlanPointer, MAX_PLAN_DATA_CHARS, planLabelFields,
  SITE_PLANS_COLLECTION, STORED_PLAN_TYPES,
} from './floorPlanService';
import {
  MAX_UNITS_PER_METER, MIN_UNITS_PER_METER, rescaleTopology,
} from './distance';
import { SITE_FIELDS, validateCampus } from './campusService';
import { isRoutableCampus } from './campusGraph';
import {
  newBuildingDocuments, removeBuildingFromCampus, validateBuildingDetails, validateNewBuilding,
} from './buildingService';
import { logActivity } from './activityLog';
import { applyClosures, CLOSURE_KINDS, MAX_CLOSURES } from './closures';
import { REPORT_STATUSES, REPORTS_COLLECTION } from './reports';
import { MAX_ENTRIES, TIMETABLES_COLLECTION } from './timetable';
import { USAGE_COLLECTION } from './usage';
import { normalizeAlignment } from './floorAlignment';
import mockTimetable from '../data/mockTimetable.json';
import {
  buildVersion, isPublished, nextVersion, versionDocId, versionFloorDocId, VERSION_FLOORS_COLLECTION, VERSIONS_COLLECTION,
  visitorMapStamp,
} from './publishService';
import {
  buildPackDoc, packDocId, PACKS_COLLECTION, readPackDoc,
} from './visitorPack';
import { getAllSites, isOfflineStoreAvailable } from './offlineStore';
import { findOfflinePlan, findOfflineSite, readOfflineBuilding } from './offlineMaps';
import mockMapData from '../data/mockMapData.json';

export { FLOOR_PLANS_COLLECTION };
export const CAMPUSES_COLLECTION = 'campuses';
export const BUILDINGS_COLLECTION = 'buildings';
export const FLOORS_COLLECTION = 'floors';

/* ------------------------------------------------------------------------- */
/* Mock data helpers                                                          */
/* ------------------------------------------------------------------------- */

const clone = (value) => JSON.parse(JSON.stringify(value));

export const getMockBuildings = () => clone(mockMapData.buildings);

export const getMockBuilding = (buildingId) => {
  const building = mockMapData.buildings.find((b) => b.building_id === buildingId);
  return building ? clone(building) : null;
};

export const getMockFloors = (buildingId) =>
  clone(
    mockMapData.floors
      .filter((floor) => floor.building_id === buildingId)
      .sort((a, b) => a.floor_number - b.floor_number),
  );

/* ------------------------------------------------------------------------- */
/* Internal helpers                                                           */
/* ------------------------------------------------------------------------- */

const buildingRef = (firestore, buildingId) => doc(firestore, BUILDINGS_COLLECTION, buildingId);

const floorRef = (firestore, buildingId, floorNumber) =>
  doc(firestore, FLOORS_COLLECTION, floorDocId(buildingId, floorNumber));

const FLOOR_ID_PATTERN = /_FL(\d+)$/;

/**
 * Fills in fields that minimal / hand-made building documents may lack:
 * building_id falls back to the document id, building_name to `name`.
 */
export const normalizeBuilding = (id, data = {}) => {
  const buildingId = typeof data.building_id === 'string' && data.building_id.trim()
    ? data.building_id
    : id;
  return {
    ...data,
    id,
    building_id: buildingId,
    building_name: data.building_name ?? data.name ?? buildingId,
  };
};

/**
 * Fills in floor fields: floor_number falls back to the "_FLnn" suffix of the
 * document id, and graph_topology always has nodes/edges arrays.
 */
export const normalizeFloor = (id, data = {}) => {
  const raw = data.floor_number;
  const parsed = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
  const fromId = FLOOR_ID_PATTERN.exec(id ?? '');
  let floorNumber = null;
  if (Number.isInteger(parsed)) floorNumber = parsed;
  else if (fromId) floorNumber = Number(fromId[1]);
  const topology = data.graph_topology ?? {};
  return {
    ...data,
    id,
    floor_number: floorNumber,
    graph_topology: {
      nodes: Array.isArray(topology.nodes) ? topology.nodes : [],
      edges: Array.isArray(topology.edges) ? topology.edges : [],
    },
  };
};

const buildingFromSnapshot = (snap) => (snap.exists() ? normalizeBuilding(snap.id, snap.data()) : null);
const floorFromSnapshot = (snap) => (snap.exists() ? normalizeFloor(snap.id, snap.data()) : null);

/** Fields written whenever an admin changes anything a navigating user relies on. */
const mapUpdatedFields = () => ({
  isMapUpdated: true,
  last_updated_timestamp: new Date().toISOString(),
});

const assertBuildingId = (buildingId) => {
  if (!buildingId || typeof buildingId !== 'string') {
    throw new TypeError('buildingId must be a non-empty string.');
  }
};

/* ------------------------------------------------------------------------- */
/* Public reads                                                               */
/* ------------------------------------------------------------------------- */

/** Lists all buildings (metadata only). */
export const listBuildings = async () => {
  if (!isFirebaseConfigured) return getMockBuildings();
  const snap = await getDocs(collection(db, BUILDINGS_COLLECTION));
  return snap.docs.map(buildingFromSnapshot);
};

/* ------------------------------------------------------------------------- */
/* Campuses                                                                   */
/* ------------------------------------------------------------------------- */

/** Fills defaults so partial campus documents are safe to use. */
export const normalizeCampus = (id, data = {}) => ({
  ...data,
  campus_id: typeof data.campus_id === 'string' && data.campus_id ? data.campus_id : id,
  campus_name: data.campus_name ?? id,
  building_ids: Array.isArray(data.building_ids) ? data.building_ids : [],
  connections: Array.isArray(data.connections) ? data.connections : [],
});

/** Lists campuses ([] when Firebase is not configured). */
export const listCampuses = async () => {
  if (!isFirebaseConfigured) return [];
  const snap = await getDocs(collection(db, CAMPUSES_COLLECTION));
  return snap.docs.map((campusDoc) => normalizeCampus(campusDoc.id, campusDoc.data()));
};

/** Reads one campus, or null. */
export const getCampus = async (campusId) => {
  if (!isFirebaseConfigured || !campusId) return null;
  const snap = await getDoc(doc(db, CAMPUSES_COLLECTION, campusId));
  return snap.exists() ? normalizeCampus(snap.id, snap.data()) : null;
};

/** The saved campus holding a building ({ campus, buildings }), or null. */
const loadSavedCampus = async (buildingId) => {
  const record = await getSavedSite(buildingId);
  if (!record?.campus) return null;
  const loaded = await Promise.all(record.buildings.map(async (entry) => {
    const content = await loadSavedContent(entry.building_id, record);
    if (!content) return null;
    const { building, floors } = toGraphData(content, 'offline');
    return { building, floors };
  }));
  return { campus: record.campus, buildings: loaded.filter(Boolean) };
};

const loadLiveCampus = async (buildingId) => {
  // Campuses and building documents in one round trip; each member then
  // needs a single read (its visitor pack) instead of one per floor.
  const [campuses, buildingDocs] = await Promise.all([
    listCampuses(),
    isFirebaseConfigured ? listBuildings().catch(() => []) : [],
  ]);
  const campus = campuses.find((c) => c.building_ids.includes(buildingId));
  if (!campus || !isRoutableCampus(campus)) return null;
  const known = new Map(buildingDocs.map((b) => [b.id, b]));
  const loaded = await Promise.all(campus.building_ids.map(async (id) => {
    try {
      const { building, floors } = await loadBuildingGraph(id, { building: known.get(id) });
      return { building, floors };
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn(`[PathGrid] Campus building "${id}" could not be loaded.`, error);
      return null;
    }
  }));
  return { campus, buildings: loaded.filter(Boolean) };
};

/**
 * Public: the routable campus a building belongs to, with every member
 * building loaded ({ campus, buildings: [{ building, floors }] }), or null
 * when the building is in no campus (or the campus has nothing to route
 * across). Member buildings that fail to load are left out. Offline, or
 * when Firestore cannot answer, a campus saved for offline use is opened.
 */
export const loadCampusForBuilding = async (buildingId) => {
  if (isFirebaseConfigured && isKnownOffline()) {
    const saved = await loadSavedCampus(buildingId);
    if (saved) return saved;
  }
  try {
    return await loadLiveCampus(buildingId);
  } catch (error) {
    const saved = isFirebaseConfigured ? await loadSavedCampus(buildingId) : null;
    if (saved) return saved;
    throw error;
  }
};

/** Fields a campus document may contain (mirrors firestore.rules). */
const CAMPUS_FIELDS = ['campus_id', 'campus_name', 'building_ids', 'connections', 'editors', ...SITE_FIELDS];

/**
 * Creates or replaces a campus after validation. `otherCampuses` lets the
 * caller enforce "one campus per building" against the latest list.
 */
export const saveCampus = async (campus, { otherCampuses = [] } = {}) => {
  const { errors } = validateCampus(campus, { otherCampuses });
  if (errors.length > 0) throw new Error(errors.join(' '));
  const firestore = requireDb();
  // Only fields the campus has (site map fields are optional).
  const data = Object.fromEntries(CAMPUS_FIELDS
    .filter((field) => campus[field] !== undefined)
    .map((field) => [field, campus[field]]));
  data.campus_name = data.campus_name.trim();
  const batch = writeBatch(firestore);
  batch.set(doc(firestore, CAMPUSES_COLLECTION, campus.campus_id), { ...data, ...mapUpdatedFields() });
  logActivity(batch, firestore, { action: 'campus.save', target: campus.campus_id, summary: `Saved campus ${data.campus_name}` });
  await batch.commit();
};

export const deleteCampus = async (campusId) => {
  if (!campusId) throw new TypeError('campusId is required.');
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, CAMPUSES_COLLECTION, campusId));
  // Its site plan image goes with it (no-op when there is none).
  batch.delete(doc(firestore, SITE_PLANS_COLLECTION, campusId));
  logActivity(batch, firestore, { action: 'campus.delete', target: campusId, summary: 'Deleted the campus and its site plan' });
  await batch.commit();
};

/**
 * Stores a prepared site plan image for a campus (site_plans/{campus_id}),
 * points the campus at it and grows the site canvas to fit, in one
 * transaction. Resolves to { pointer, site_canvas_width, site_canvas_height }.
 */
export const saveSitePlan = async (campusId, plan) => {
  if (!campusId) throw new TypeError('campusId is required.');
  assertStorablePlan(plan);
  const firestore = requireDb();
  const ref = doc(firestore, CAMPUSES_COLLECTION, campusId);
  return runTransaction(firestore, async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists()) throw new Error(`Campus "${campusId}" was not found. Save the campus first.`);
    const campus = normalizeCampus(snap.id, snap.data());
    const updatedAt = new Date().toISOString();
    const pointer = floorPlanPointer(campusId, Date.parse(updatedAt), SITE_PLANS_COLLECTION);
    const canvas = canvasSizeWithPlan(
      { canvas_width: campus.site_canvas_width, canvas_height: campus.site_canvas_height },
      [{ graph_topology: campus.site_topology }],
      plan,
    );
    transaction.set(doc(firestore, SITE_PLANS_COLLECTION, campusId), {
      campus_id: campusId,
      mime_type: plan.mime_type,
      data: plan.data,
      width: plan.width,
      height: plan.height,
      updated_at: updatedAt,
      ...planLabelFields(plan),
    });
    const changes = {
      site_plan_image_url: pointer,
      site_canvas_width: canvas.canvas_width,
      site_canvas_height: canvas.canvas_height,
      ...mapUpdatedFields(),
    };
    transaction.update(ref, changes);
    logActivity(transaction, firestore, { action: 'site.plan.save', target: campusId, summary: `Uploaded the site plan (${plan.width} × ${plan.height} px)` });
    return { pointer, site_canvas_width: canvas.canvas_width, site_canvas_height: canvas.canvas_height };
  });
};

/** Removes a campus site plan image and clears the pointer. */
export const removeSitePlan = async (campusId) => {
  if (!campusId) throw new TypeError('campusId is required.');
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, SITE_PLANS_COLLECTION, campusId));
  batch.update(doc(firestore, CAMPUSES_COLLECTION, campusId), { site_plan_image_url: '', ...mapUpdatedFields() });
  logActivity(batch, firestore, { action: 'site.plan.remove', target: campusId, summary: 'Removed the site plan' });
  await batch.commit();
};

/**
 * Sets the site map scale and re-weights its measured path distances
 * (hand-entered ones are kept). Resolves to { unitsPerMeter, rescaled, kept }.
 */
export const saveSiteScale = async (campusId, unitsPerMeter) => {
  if (!campusId) throw new TypeError('campusId is required.');
  if (!Number.isFinite(unitsPerMeter) || unitsPerMeter < MIN_UNITS_PER_METER || unitsPerMeter > MAX_UNITS_PER_METER) {
    throw new RangeError(`units_per_meter must be between ${MIN_UNITS_PER_METER} and ${MAX_UNITS_PER_METER}.`);
  }
  const firestore = requireDb();
  const ref = doc(firestore, CAMPUSES_COLLECTION, campusId);
  return runTransaction(firestore, async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists()) throw new Error(`Campus "${campusId}" was not found.`);
    const campus = normalizeCampus(snap.id, snap.data());
    const oldScale = campus.site_units_per_meter > 0 ? campus.site_units_per_meter : 10;
    const result = rescaleTopology(campus.site_topology ?? { nodes: [], edges: [] }, oldScale, unitsPerMeter);
    transaction.update(ref, {
      site_units_per_meter: unitsPerMeter,
      ...(campus.site_topology ? { site_topology: result.topology } : {}),
      ...mapUpdatedFields(),
    });
    logActivity(transaction, firestore, { action: 'site.scale', target: campusId, summary: `Set the site scale to ${unitsPerMeter} units per metre` });
    return { unitsPerMeter, rescaled: result.rescaled, kept: result.kept };
  });
};

/** Reads one building's metadata, or null if it does not exist. */
export const getBuilding = async (buildingId) => {
  assertBuildingId(buildingId);
  if (!isFirebaseConfigured) return getMockBuilding(buildingId);
  return buildingFromSnapshot(await getDoc(buildingRef(db, buildingId)));
};

/** Reads one floor document, or null if it does not exist. */
export const getFloor = async (buildingId, floorNumber) => {
  assertBuildingId(buildingId);
  if (!isFirebaseConfigured) {
    return getMockFloors(buildingId).find((f) => f.floor_number === floorNumber) ?? null;
  }
  return floorFromSnapshot(await getDoc(floorRef(db, buildingId, floorNumber)));
};

/**
 * Reads every floor of a building, sorted by floor_number. Sorting happens
 * client-side so no composite Firestore index is required. Resolves to an
 * empty array when the building has no floors yet; floor documents whose
 * floor number cannot be determined are skipped.
 */
export const getBuildingFloors = async (buildingId) => {
  assertBuildingId(buildingId);
  if (!isFirebaseConfigured) return getMockFloors(buildingId);
  const snap = await getDocs(
    query(collection(db, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  return snap.docs
    .map(floorFromSnapshot)
    .filter((floor) => floor && floor.floor_number !== null)
    .sort((a, b) => a.floor_number - b.floor_number);
};

/* ------------------------------------------------------------------------- */
/* Maps saved for offline use (offline campus download)                       */
/* ------------------------------------------------------------------------- */

/** True when the browser reports no connection (it is only reliable that way round). */
const isKnownOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Saved site records ([] when there are none or the device cannot store them). */
export const listSavedSites = async () => {
  if (!isOfflineStoreAvailable()) return [];
  try {
    return await getAllSites();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[PathGrid] Saved offline maps could not be read.', error);
    return [];
  }
};

/** The saved site record holding a building, or null. */
export const getSavedSite = async (buildingId) => findOfflineSite(await listSavedSites(), buildingId);

/** The building a visitor last saved for offline use, or null (opens the map with no building in the link). */
export const getSavedHomeBuildingId = async () => {
  const [latest] = (await listSavedSites())
    .filter((record) => record?.home_building_id)
    .sort((a, b) => String(b.saved_at ?? '').localeCompare(String(a.saved_at ?? '')));
  return latest?.home_building_id ?? null;
};

/** A building's saved content (see loadBuildingContent), or null. */
const loadSavedContent = async (buildingId, record) => {
  const site = record ?? await getSavedSite(buildingId);
  if (!site) return null;
  try {
    return await readOfflineBuilding(site, buildingId);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[PathGrid] Saved offline copy of "${buildingId}" is unusable.`, error);
    return null;
  }
};

/* ------------------------------------------------------------------------- */
/* Public map loading                                                         */
/* ------------------------------------------------------------------------- */

/**
 * A building as visitors see it, before temporary closures are applied:
 * { building, floors, closures, version } where `version` is the published
 * version shown, or null for a building that shows its live edits. Also
 * what offline downloads save (offlineMaps).
 *
 * @param {string} buildingId
 * @param {{ building?: object }} [options] the building document when the
 *   caller already has it (saves a read)
 */
export const loadBuildingContent = async (buildingId, { building: knownBuilding } = {}) => {
  assertBuildingId(buildingId);
  const building = knownBuilding ?? await getBuilding(buildingId);
  if (!building) throw new Error(`Building "${buildingId}" was not found.`);
  // Temporary closures live on the building and apply without publishing.
  const closures = Array.isArray(building.closures) ? building.closures : [];
  // Published buildings show their published version, not the live edits.
  if (isPublished(building)) {
    const published = await loadPublishedVersion(buildingId, building.published_version, building.published_at);
    if (published) {
      return {
        building: { ...building, ...published.building },
        floors: published.floors,
        closures,
        version: building.published_version,
      };
    }
  }
  return {
    building, floors: await getBuildingFloors(buildingId), closures, version: null,
  };
};

/** loadBuildingGraph's result for some content. */
const toGraphData = ({
  building, floors, closures, version,
}, source) => {
  const open = applyClosures(floors, closures);
  const data = {
    building,
    floors: open,
    graph: buildBuildingGraph(open, building.transition_weights),
    source,
  };
  if (Number.isInteger(version)) data.version = version;
  return data;
};

/**
 * Loads everything the public map needs for one building and merges the
 * floors into a single routable graph for aStarEngine.
 *
 * Offline, a copy the visitor saved for offline use is opened first.
 * Otherwise Firestore answers (its persistent cache serves previously
 * loaded data offline); if neither the network nor the cache can, the saved
 * copy is used, then bundled mock data when it contains the building.
 *
 * @param {string} buildingId
 * @param {{ building?: object }} [options] the building document when the
 *   caller already has it (saves a read)
 * @returns {Promise<{ building: object, floors: object[], graph: {nodes, edges},
 *                     source: 'firestore' | 'offline' | 'mock', version?: number }>}
 */
export const loadBuildingGraph = async (buildingId, options = {}) => {
  assertBuildingId(buildingId);

  const fromMock = () => {
    const building = getMockBuilding(buildingId);
    if (!building) {
      throw new Error(`Building "${buildingId}" is not available offline.`);
    }
    const floors = getMockFloors(buildingId);
    return {
      building,
      floors,
      graph: buildBuildingGraph(floors, building.transition_weights),
      source: 'mock',
    };
  };

  if (!isFirebaseConfigured) return fromMock();

  if (isKnownOffline()) {
    const saved = await loadSavedContent(buildingId);
    if (saved) return toGraphData(saved, 'offline');
  }

  try {
    return toGraphData(await loadBuildingContent(buildingId, options), 'firestore');
  } catch (error) {
    const saved = await loadSavedContent(buildingId);
    if (saved) {
      // eslint-disable-next-line no-console
      console.warn(`[PathGrid] Opening the saved offline copy of "${buildingId}".`, error);
      return toGraphData(saved, 'offline');
    }
    if (getMockBuilding(buildingId)) {
      // eslint-disable-next-line no-console
      console.warn(`[PathGrid] Falling back to mock data for "${buildingId}".`, error);
      return fromMock();
    }
    throw error;
  }
};

/* ------------------------------------------------------------------------- */
/* Real-time listeners (PRD 5.2)                                              */
/* ------------------------------------------------------------------------- */

/**
 * Streams a building's metadata document. Returns an unsubscribe function.
 * Without Firebase, emits the mock building once and returns a no-op.
 */
export const subscribeToBuilding = (buildingId, onChange, onError) => {
  assertBuildingId(buildingId);
  if (!isFirebaseConfigured) {
    onChange(getMockBuilding(buildingId));
    return () => {};
  }
  return onSnapshot(
    buildingRef(db, buildingId),
    (snap) => onChange(buildingFromSnapshot(snap)),
    (error) => onError?.(error),
  );
};

/**
 * Calls `onMapUpdated(building)` whenever an admin publishes a change
 * (isMapUpdated set and last_updated_timestamp moved) after the listener's
 * first snapshot. The UI uses this to re-fetch floors and re-run routing.
 * Returns an unsubscribe function.
 */
export const subscribeToMapUpdates = (buildingId, onMapUpdated, onError) => {
  let baseline;
  return subscribeToBuilding(
    buildingId,
    (building) => {
      if (!building) return;
      // Published buildings only change for visitors when a version is published or restored.
      const stamp = visitorMapStamp(building);
      if (baseline === undefined) {
        baseline = stamp;
        return;
      }
      if ((building.isMapUpdated || isPublished(building)) && stamp !== baseline) {
        baseline = stamp;
        onMapUpdated(building);
      }
    },
    onError,
  );
};

/**
 * Replaces the building's temporary closures and notices (see closures.js).
 * They take effect for visitors at once and are not part of publishing, so
 * this does not count as an unpublished map change.
 */
export const saveClosures = async (buildingId, closures, summary = 'Updated closures') => {
  assertBuildingId(buildingId);
  if (!Array.isArray(closures) || closures.length > MAX_CLOSURES) throw new RangeError(`At most ${MAX_CLOSURES} closures.`);
  if (closures.some((c) => !c?.id || !CLOSURE_KINDS.includes(c.kind))) throw new TypeError('Every closure needs an id and a kind.');
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.update(buildingRef(firestore, buildingId), { closures, closures_updated_at: new Date().toISOString() });
  logActivity(batch, firestore, { action: 'building.closures', target: buildingId, summary });
  await batch.commit();
};

/* ------------------------------------------------------------------------- */
/* Timetables ("find my class")                                               */
/* ------------------------------------------------------------------------- */

/** A building's timetable entries ([] when none). Public: visitors search it. */
export const getTimetable = async (buildingId) => {
  assertBuildingId(buildingId);
  if (!isFirebaseConfigured) return mockTimetable[buildingId] ?? [];
  try {
    const snap = await getDoc(doc(db, TIMETABLES_COLLECTION, buildingId));
    return snap.exists() && Array.isArray(snap.data().entries) ? snap.data().entries : [];
  } catch {
    // Search simply has no classes when the timetable cannot be read.
    return [];
  }
};

/** Replaces a building's timetable (entries from timetable.matchRooms). */
export const saveTimetable = async (buildingId, entries, updatedBy = '') => {
  assertBuildingId(buildingId);
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) throw new RangeError(`A timetable can have at most ${MAX_ENTRIES} classes.`);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.set(doc(firestore, TIMETABLES_COLLECTION, buildingId), {
    building_id: buildingId, entries, updated_at: new Date().toISOString(), updated_by: updatedBy,
  });
  logActivity(batch, firestore, { action: 'timetable.save', target: buildingId, summary: `Uploaded a timetable with ${entries.length} class sessions` });
  await batch.commit();
};

/** Removes a building's timetable. */
export const removeTimetable = async (buildingId) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, TIMETABLES_COLLECTION, buildingId));
  logActivity(batch, firestore, { action: 'timetable.remove', target: buildingId, summary: 'Removed the timetable' });
  await batch.commit();
};

/* ------------------------------------------------------------------------- */
/* Problem reports from visitors                                              */
/* ------------------------------------------------------------------------- */

/** Sends a visitor's report (see reports.buildReport); no sign-in needed. */
export const submitReport = async (report) => {
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.set(doc(collection(firestore, REPORTS_COLLECTION)), { ...report, created_at: serverTimestamp() });
  await batch.commit();
};

/**
 * Reports for admins, newest first. Super admins pass `buildingIds = null`
 * (everything); editors pass the buildings they edit (the rules allow
 * nothing else).
 */
export const listReports = async (buildingIds = null) => {
  const firestore = requireDb();
  const snaps = buildingIds === null
    ? [await getDocs(collection(firestore, REPORTS_COLLECTION))]
    : await Promise.all(buildingIds.map((id) => getDocs(query(collection(firestore, REPORTS_COLLECTION), where('building_id', '==', id)))));
  return snaps
    .flatMap((snap) => snap.docs)
    .map((d) => ({ id: d.id, ...d.data(), created_at: d.data().created_at?.toDate?.() ?? null }))
    .sort((a, b) => (b.created_at?.getTime?.() ?? 0) - (a.created_at?.getTime?.() ?? 0));
};

/** Marks a report new, in progress or resolved. */
export const updateReportStatus = async (report, status, handledBy = '') => {
  if (!REPORT_STATUSES.some((s) => s.id === status)) throw new TypeError(`Unknown status "${status}".`);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.update(doc(firestore, REPORTS_COLLECTION, report.id), { status, handled_by: handledBy, handled_at: new Date().toISOString() });
  logActivity(batch, firestore, {
    action: 'report.status', target: report.building_id, summary: `Report "${String(report.message).slice(0, 60)}" marked ${status.replace('_', ' ')}`,
  });
  await batch.commit();
};

/* ------------------------------------------------------------------------- */
/* Anonymous usage numbers                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Adds 1 to a usage counter (event from usage.usageEvent). Creates it at 1
 * the first time. Does nothing without Firebase (demo and tests).
 */
export const recordUsage = async (event) => {
  if (!isFirebaseConfigured || !event) return;
  await setDoc(doc(db, USAGE_COLLECTION, event.id), {
    building_id: event.building_id, day: event.day, metric: event.metric, key: event.key, count: increment(1),
  }, { merge: true });
};

/**
 * A building's usage counters from `fromDay` ("YYYY-MM-DD") on. Ids start
 * with "{building}__{day}", so a document-id range picks the days; the
 * building filter lets the security rules check the reader.
 */
export const listUsage = async (buildingId, fromDay) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const snap = await getDocs(query(
    collection(firestore, USAGE_COLLECTION),
    where('building_id', '==', buildingId),
    orderBy(documentId()),
    startAt(`${buildingId}__${fromDay}`),
    endAt(`${buildingId}__`),
  ));
  return snap.docs.map((d) => d.data());
};

/* ------------------------------------------------------------------------- */
/* Published versions (draft and publish)                                     */
/* ------------------------------------------------------------------------- */

// Packs never change once written, so decoded ones are kept for the session
// (a refresh after a publish asks for the new version's pack). The key adds
// when the version was published: a building deleted and created again
// starts its versions at 1 again.
const packCache = new Map();
const MAX_CACHED_PACKS = 30;

/** Test hook: forget cached packs. */
export const clearPackCache = () => packCache.clear();

/** The version's visitor pack as { building, floors }, or null when it has none. */
const readVersionPack = async (buildingId, version, publishedAt = '') => {
  const id = packDocId(buildingId, version);
  const key = `${id}|${publishedAt}`;
  if (!packCache.has(key)) {
    const pending = getDoc(doc(db, PACKS_COLLECTION, id))
      .then((snap) => (snap.exists() ? readPackDoc(snap.data(), buildingId, version) : null));
    packCache.set(key, pending);
    if (packCache.size > MAX_CACHED_PACKS) packCache.delete(packCache.keys().next().value);
  }
  try {
    const pack = await packCache.get(key);
    if (!pack) packCache.delete(key);
    return pack;
  } catch (error) {
    packCache.delete(key);
    throw error;
  }
};

/** A version's pack document, or null when it cannot be built (never blocks publishing). */
const safePackDoc = async (input) => {
  try {
    return await buildPackDoc(input);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[PathGrid] Visitor pack could not be built; visitors will load the version documents.', error);
    return null;
  }
};

/**
 * A published version as visitors see it: { building, floors }, or null
 * when the version documents are missing. Reads the version's visitor pack
 * (one document) when there is a usable one, else the version documents.
 * `publishedAt` (the building's published_at) keys the session pack cache.
 */
export async function loadPublishedVersion(buildingId, version, publishedAt = '') {
  try {
    const pack = await readVersionPack(buildingId, version, publishedAt);
    if (pack) {
      return {
        building: pack.building,
        floors: pack.floors
          .map((floor) => normalizeFloor(versionFloorDocId(buildingId, version, floor.floor_number), floor))
          .sort((a, b) => a.floor_number - b.floor_number),
      };
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[PathGrid] Visitor pack for "${buildingId}" v${version} is unusable; reading the version documents.`, error);
  }
  const metaSnap = await getDoc(doc(db, VERSIONS_COLLECTION, versionDocId(buildingId, version)));
  if (!metaSnap.exists()) return null;
  const meta = metaSnap.data();
  const floorSnaps = await Promise.all((meta.floor_numbers ?? [])
    .map((n) => getDoc(doc(db, VERSION_FLOORS_COLLECTION, versionFloorDocId(buildingId, version, n)))));
  const floors = floorSnaps
    .filter((snap) => snap.exists())
    .map((snap) => normalizeFloor(snap.id, snap.data()))
    .sort((a, b) => a.floor_number - b.floor_number);
  return { building: { ...meta.building, building_id: buildingId }, floors };
}

/** Versions of a building, newest first: [{ version, published_at, published_by, note, floor_numbers }]. */
export const listBuildingVersions = async (buildingId) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const snap = await getDocs(query(collection(firestore, VERSIONS_COLLECTION), where('building_id', '==', buildingId)));
  return snap.docs
    .map((d) => d.data())
    .map(({
      version, published_at: publishedAt, published_by: publishedBy, note, floor_numbers: floorNumbers,
    }) => ({
      version, published_at: publishedAt, published_by: publishedBy, note: note ?? '', floor_numbers: floorNumbers ?? [],
    }))
    .sort((a, b) => b.version - a.version);
};

/**
 * Publishes the building as it is now: writes a new version and makes it
 * the one visitors see, in one transaction.
 *
 * @param {string} buildingId
 * @param {{ note?: string, publishedBy?: string }} [options]
 * @returns {Promise<{ version: number, floors: number }>}
 */
export const publishBuilding = async (buildingId, { note = '', publishedBy = '' } = {}) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorRefs = existing.docs.map((floorDoc) => floorDoc.ref);
  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const [buildingSnap, ...floorSnaps] = await Promise.all([bRef, ...floorRefs].map((ref) => transaction.get(ref)));
    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);
    const building = normalizeBuilding(buildingSnap.id, buildingSnap.data());
    const floors = floorSnaps.filter((snap) => snap.exists()).map((snap) => normalizeFloor(snap.id, snap.data()));
    if (floors.length === 0) throw new Error('This building has no floors to publish yet.');
    const version = nextVersion(building);
    const now = new Date().toISOString();
    const docs = buildVersion({
      building, floors, version, publishedAt: now, publishedBy, note,
    });
    transaction.set(doc(firestore, VERSIONS_COLLECTION, versionDocId(buildingId, version)), docs.version);
    docs.floors.forEach((floor) => transaction.set(
      doc(firestore, VERSION_FLOORS_COLLECTION, versionFloorDocId(buildingId, version, floor.floor_number)),
      floor,
    ));
    // The same version as one document, so visitors load it with one read.
    const pack = await safePackDoc({
      buildingId, version, building: docs.version.building, floors: docs.floors, createdAt: now,
    });
    if (pack) transaction.set(doc(firestore, PACKS_COLLECTION, packDocId(buildingId, version)), pack);
    transaction.update(bRef, {
      published_version: version,
      latest_version: version,
      published_at: now,
      published_by: publishedBy,
      isMapUpdated: true,
      last_updated_timestamp: now,
    });
    logActivity(transaction, firestore, {
      action: 'building.publish',
      target: buildingId,
      summary: `Published version ${version}${docs.version.note ? `: ${docs.version.note}` : ''}`,
    });
    return { version, floors: docs.floors.length, packed: Boolean(pack) };
  });
};

/**
 * Best effort: gives a version published before visitor packs existed its
 * pack. Packs are create-only, so an existing one is left alone.
 */
const ensureVersionPack = async (firestore, buildingId, version, published, createdAt) => {
  try {
    const ref = doc(firestore, PACKS_COLLECTION, packDocId(buildingId, version));
    if ((await getDoc(ref)).exists()) return;
    const { version: meta, floors } = buildVersion({
      building: published.building, floors: published.floors, version, publishedAt: createdAt,
    });
    const pack = await safePackDoc({
      buildingId, version, building: meta.building, floors, createdAt,
    });
    if (pack) await setDoc(ref, pack);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[PathGrid] Could not add a visitor pack for "${buildingId}" v${version}.`, error);
  }
};

/**
 * Restores an earlier version: visitors see it again, and its floors are
 * copied back into the editor so work continues from there. Floors that did
 * not exist in that version stay in the editor (unpublished).
 *
 * @returns {Promise<{ version: number, floors: number }>}
 */
export const restoreBuildingVersion = async (buildingId, version, { restoredBy = '' } = {}) => {
  assertBuildingId(buildingId);
  if (!Number.isInteger(version) || version < 1) throw new TypeError('version must be a positive integer.');
  const firestore = requireDb();
  const published = await loadPublishedVersion(buildingId, version);
  if (!published) throw new Error(`Version ${version} of "${buildingId}" was not found.`);
  const now = new Date().toISOString();
  const batch = writeBatch(firestore);
  published.floors.forEach((floor) => {
    batch.set(floorRef(firestore, buildingId, floor.floor_number), {
      building_id: buildingId,
      floor_number: floor.floor_number,
      floor_plan_image_url: floor.floor_plan_image_url ?? '',
      graph_topology: floor.graph_topology,
      ...(floor.alignment ? { alignment: floor.alignment } : {}),
    });
  });
  batch.update(buildingRef(firestore, buildingId), {
    published_version: version,
    published_at: now,
    published_by: restoredBy,
    isMapUpdated: true,
    last_updated_timestamp: now,
  });
  logActivity(batch, firestore, { action: 'building.restore', target: buildingId, summary: `Restored version ${version}` });
  await batch.commit();
  await ensureVersionPack(firestore, buildingId, version, published, now);
  return { version, floors: published.floors.length };
};

/* ------------------------------------------------------------------------- */
/* Admin writes (require an authenticated admin + Firestore security rules)   */
/* ------------------------------------------------------------------------- */

/**
 * Creates a building with `floorCount` empty floors (numbered from
 * `firstFloor`) in one transaction. Refuses an ID that is already taken.
 *
 * @param {{ building_id, building_name, floorCount, firstFloor }} input
 * @returns {Promise<{ building_id: string, floors: number[] }>}
 */
export const createBuilding = async (input) => {
  const errors = validateNewBuilding(input);
  if (errors.length > 0) throw new Error(errors.join(' '));
  const firestore = requireDb();
  const { building, floors } = newBuildingDocuments(input);
  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, building.building_id);
    if ((await transaction.get(bRef)).exists()) {
      throw new Error(`A building with the ID ${building.building_id} already exists. Choose another ID.`);
    }
    transaction.set(bRef, { ...building, ...mapUpdatedFields() });
    floors.forEach((floor) => transaction.set(floorRef(firestore, building.building_id, floor.floor_number), floor));
    logActivity(transaction, firestore, { action: 'building.create', target: building.building_id, summary: `Created ${building.building_name} with ${floors.length} floor${floors.length === 1 ? '' : 's'}` });
    return { building_id: building.building_id, floors: floors.map((floor) => floor.floor_number) };
  });
};

/**
 * Renames a building and/or changes its default floor.
 * @param {string} buildingId
 * @param {{ building_name: string, default_floor?: number }} changes
 */
export const updateBuildingDetails = async (buildingId, changes) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorNumbers = existing.docs
    .map((floorDoc) => normalizeFloor(floorDoc.id, floorDoc.data()).floor_number)
    .filter((n) => n !== null);
  const errors = validateBuildingDetails(changes, floorNumbers);
  if (errors.length > 0) throw new Error(errors.join(' '));
  const update = { building_name: changes.building_name.trim(), ...mapUpdatedFields() };
  if (Number.isInteger(changes.default_floor)) update.default_floor = changes.default_floor;
  const batch = writeBatch(firestore);
  batch.update(buildingRef(firestore, buildingId), update);
  logActivity(batch, firestore, { action: 'building.update', target: buildingId, summary: `Renamed to ${update.building_name}${update.default_floor !== undefined ? `, default floor ${update.default_floor}` : ''}` });
  await batch.commit();
};

/**
 * Deletes a building, all its floors and floor plan images, and takes it out
 * of its campus (membership, connections, site map doors), in one batch.
 *
 * @returns {Promise<{ deletedFloors: number, campuses: { campus_id, removedConnections, removedDoors }[] }>}
 */
export const deleteBuilding = async (buildingId) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const [floorSnap, campusSnap] = await Promise.all([
    getDocs(query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId))),
    getDocs(query(collection(firestore, CAMPUSES_COLLECTION), where('building_ids', 'array-contains', buildingId))),
  ]);
  const batch = writeBatch(firestore);
  floorSnap.docs.forEach((floorDoc) => {
    batch.delete(floorDoc.ref);
    batch.delete(doc(firestore, FLOOR_PLANS_COLLECTION, floorDoc.id));
  });
  const campuses = campusSnap.docs.map((campusDoc) => {
    const { campus, removedConnections, removedDoors } = removeBuildingFromCampus(
      normalizeCampus(campusDoc.id, campusDoc.data()),
      buildingId,
    );
    const data = Object.fromEntries(CAMPUS_FIELDS
      .filter((field) => campus[field] !== undefined)
      .map((field) => [field, campus[field]]));
    batch.set(campusDoc.ref, { ...data, ...mapUpdatedFields() });
    return { campus_id: campus.campus_id, removedConnections, removedDoors };
  });
  batch.delete(buildingRef(firestore, buildingId));
  logActivity(batch, firestore, { action: 'building.delete', target: buildingId, summary: `Deleted the building and its ${floorSnap.size} floor${floorSnap.size === 1 ? '' : 's'}` });
  await batch.commit();

  // Published versions and their packs go too (there can be more than one batch holds).
  const versionDocs = (await Promise.all([VERSIONS_COLLECTION, VERSION_FLOORS_COLLECTION, PACKS_COLLECTION]
    .map((name) => getDocs(query(collection(firestore, name), where('building_id', '==', buildingId))))))
    .flatMap((snapshot) => snapshot.docs);
  for (let i = 0; i < versionDocs.length; i += 450) {
    const chunk = writeBatch(firestore);
    versionDocs.slice(i, i + 450).forEach((versionDoc) => chunk.delete(versionDoc.ref));
    // eslint-disable-next-line no-await-in-loop
    await chunk.commit();
  }
  return { deletedFloors: floorSnap.size, campuses };
};

/**
 * Creates or merges building metadata.
 */
export const saveBuildingMetadata = async (buildingId, metadata) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.set(
    buildingRef(firestore, buildingId),
    { ...metadata, building_id: buildingId, ...mapUpdatedFields() },
    { merge: true },
  );
  await batch.commit();
};

/**
 * Replaces a floor's packed graph_topology after validation and flags the
 * building as updated, atomically.
 *
 * `linkedNodeUpdates` ([{ floorNumber, nodeId, changes }]) patches nodes on
 * OTHER floors in the same transaction, e.g. giving a staircase on floor 2
 * the transition_id that links it to this floor. Either everything is written
 * or nothing is, so a cross-floor link is never left one-sided.
 */
/**
 * Where a floor sits in the building grid: { dx, dy } in map units
 * (floorAlignment.js); { dx: 0, dy: 0 } resets it.
 */
export const saveFloorAlignment = async (buildingId, floorNumber, alignment) => {
  assertBuildingId(buildingId);
  const value = normalizeAlignment(alignment);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.update(floorRef(firestore, buildingId, floorNumber), { alignment: value });
  batch.update(buildingRef(firestore, buildingId), mapUpdatedFields());
  logActivity(batch, firestore, {
    action: 'floor.align', target: `${buildingId} · Floor ${floorNumber}`, summary: `Aligned the floor (shift ${value.dx}, ${value.dy})`,
  });
  await batch.commit();
};

export const saveFloorTopology = async (
  buildingId,
  floorNumber,
  graphTopology,
  { linkedNodeUpdates = [] } = {},
) => {
  assertBuildingId(buildingId);
  const { valid, errors } = validateTopology(graphTopology);
  if (!valid) throw new Error(`Invalid graph_topology:\n- ${errors.join('\n- ')}`);

  const firestore = requireDb();
  const currentFloor = {
    building_id: buildingId,
    floor_number: floorNumber,
    graph_topology: { nodes: graphTopology.nodes, edges: graphTopology.edges },
  };
  const updates = linkedNodeUpdates.filter((update) => update.floorNumber !== floorNumber);

  if (updates.length === 0) {
    const batch = writeBatch(firestore);
    batch.set(floorRef(firestore, buildingId, floorNumber), currentFloor, { merge: true });
    batch.update(buildingRef(firestore, buildingId), mapUpdatedFields());
    logActivity(batch, firestore, { action: 'floor.save', target: `${buildingId} · Floor ${floorNumber}`, summary: `Saved ${graphTopology.nodes.length} points and ${graphTopology.edges.length} connections` });
    await batch.commit();
    return;
  }

  const linkedFloorNumbers = [...new Set(updates.map((update) => update.floorNumber))];
  await runTransaction(firestore, async (transaction) => {
    // All reads first (Firestore transaction rule).
    const refs = linkedFloorNumbers.map((n) => floorRef(firestore, buildingId, n));
    const snaps = await Promise.all(refs.map((ref) => transaction.get(ref)));

    const patched = snaps.map((snap, index) => {
      const number = linkedFloorNumbers[index];
      if (!snap.exists()) throw new Error(`Floor ${number} no longer exists. Reload and try again.`);
      const topology = normalizeFloor(snap.id, snap.data()).graph_topology;
      const forFloor = updates.filter((update) => update.floorNumber === number);
      const nodes = topology.nodes.map((node) => {
        const update = forFloor.find((u) => u.nodeId === node.id);
        return update ? { ...node, ...update.changes } : node;
      });
      forFloor.forEach((update) => {
        if (!topology.nodes.some((node) => node.id === update.nodeId)) {
          throw new Error(`Linked node "${update.nodeId}" on floor ${number} no longer exists. Reload and try again.`);
        }
      });
      const next = { nodes, edges: topology.edges };
      const check = validateTopology(next);
      if (!check.valid) throw new Error(`Floor ${number} would become invalid:\n- ${check.errors.join('\n- ')}`);
      return next;
    });

    transaction.set(floorRef(firestore, buildingId, floorNumber), currentFloor, { merge: true });
    patched.forEach((topology, index) => {
      transaction.update(refs[index], { graph_topology: topology });
    });
    transaction.update(buildingRef(firestore, buildingId), mapUpdatedFields());
    logActivity(transaction, firestore, { action: 'floor.save', target: `${buildingId} · Floor ${floorNumber}`, summary: `Saved ${graphTopology.nodes.length} points and ${graphTopology.edges.length} connections, with links to Floor ${linkedFloorNumbers.join(', ')}` });
  });
};

/**
 * Stores the Cloud Storage URL of a floor's blueprint image.
 */
export const saveFloorPlanImageUrl = async (buildingId, floorNumber, imageUrl) => {
  assertBuildingId(buildingId);
  if (typeof imageUrl !== 'string' || imageUrl === '') {
    throw new TypeError('imageUrl must be a non-empty string.');
  }
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.set(
    floorRef(firestore, buildingId, floorNumber),
    { building_id: buildingId, floor_number: floorNumber, floor_plan_image_url: imageUrl },
    { merge: true },
  );
  batch.update(buildingRef(firestore, buildingId), mapUpdatedFields());
  await batch.commit();
};

/**
 * Creates the next floor (highest existing floor_number + 1) with an empty
 * graph, and updates the building in the same transaction:
 *   total_floors  -> at least the new floor number
 *   default_floor -> 1 if the building has none
 *   isMapUpdated / last_updated_timestamp -> refreshed
 *
 * Only fields allowed by firestore.rules are written. The transaction re-checks
 * that the target floor document does not exist yet, so two admins clicking
 * at once cannot overwrite each other's floor.
 *
 * @returns {Promise<number>} the new floor number
 */
export const addFloor = async (buildingId) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();

  // Transactions cannot run queries, so discover existing floors first.
  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorNumbers = existing.docs
    .map((floorDoc) => normalizeFloor(floorDoc.id, floorDoc.data()).floor_number)
    .filter((n) => n !== null);
  const nextFloor = getNextFloorNumber(floorNumbers);

  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const fRef = floorRef(firestore, buildingId, nextFloor);
    const [buildingSnap, floorSnap] = await Promise.all([transaction.get(bRef), transaction.get(fRef)]);

    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);
    if (floorSnap.exists()) {
      throw new Error(`Floor ${nextFloor} already exists (another admin may have just added it). Refresh and try again.`);
    }

    const building = buildingSnap.data();
    const currentTotal = Number.isInteger(building.total_floors) ? building.total_floors : 0;
    const buildingChanges = {
      total_floors: Math.max(currentTotal, nextFloor),
      ...mapUpdatedFields(),
    };
    if (!Number.isInteger(building.default_floor)) buildingChanges.default_floor = 1;

    transaction.set(fRef, {
      building_id: buildingId,
      floor_number: nextFloor,
      floor_plan_image_url: '',
      graph_topology: { nodes: [], edges: [] },
    });
    transaction.update(bRef, buildingChanges);
    logActivity(transaction, firestore, { action: 'floor.add', target: `${buildingId} · Floor ${nextFloor}`, summary: 'Added a floor' });
    return nextFloor;
  });
};

/**
 * Deletes one floor document and updates the building in a single
 * transaction (see planFloorDeletion for total_floors / default_floor).
 * Refuses to delete a building's last floor.
 *
 * @returns {Promise<{ deletedFloor: number, remainingFloors: number[], nextActiveFloor: number }>}
 */
export const deleteFloor = async (buildingId, floorNumber) => {
  assertBuildingId(buildingId);
  if (!Number.isInteger(floorNumber)) throw new TypeError('floorNumber must be an integer.');
  const firestore = requireDb();

  // Transactions cannot run queries: discover the floor documents first, then
  // re-read every one inside the transaction so the plan uses fresh data.
  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorRefs = existing.docs.map((floorDoc) => floorDoc.ref);

  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const [buildingSnap, ...floorSnaps] = await Promise.all([
      transaction.get(bRef),
      ...floorRefs.map((ref) => transaction.get(ref)),
    ]);
    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);

    const present = floorSnaps
      .filter((snap) => snap.exists())
      .map((snap) => ({ ref: snap.ref, number: normalizeFloor(snap.id, snap.data()).floor_number }))
      .filter((floor) => floor.number !== null);
    const target = present.find((floor) => floor.number === floorNumber);
    if (!target) throw new Error(`Floor ${floorNumber} no longer exists. Reload and try again.`);

    const plan = planFloorDeletion({
      floorNumbers: present.map((floor) => floor.number),
      floorNumber,
      building: buildingSnap.data(),
    });

    transaction.delete(target.ref);
    // A deleted floor's plan image goes with it (no-op when there is none).
    transaction.delete(doc(firestore, FLOOR_PLANS_COLLECTION, floorDocId(buildingId, floorNumber)));
    transaction.update(bRef, { ...plan.buildingChanges, ...mapUpdatedFields() });
    logActivity(transaction, firestore, { action: 'floor.delete', target: `${buildingId} · Floor ${floorNumber}`, summary: 'Deleted the floor' });
    return {
      deletedFloor: floorNumber,
      remainingFloors: plan.remainingFloors,
      nextActiveFloor: plan.nextActiveFloor,
    };
  });
};

/* ------------------------------------------------------------------------- */
/* Floor plans & scale                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Reads a stored floor plan ({ mime_type, data, width, height, ... }) by its
 * document id, or null when there is none / Firebase is not configured.
 * Public: visitors need the plan to see the map.
 */
export const getFloorPlan = async (docId, collection = FLOOR_PLANS_COLLECTION) => {
  if (!isFirebaseConfigured || !docId) return null;
  if (![FLOOR_PLANS_COLLECTION, SITE_PLANS_COLLECTION].includes(collection)) return null;
  const fromSaved = async () => findOfflinePlan(await listSavedSites(), docId, collection);
  if (isKnownOffline()) {
    const saved = await fromSaved();
    if (saved) return saved;
  }
  try {
    const snap = await getDoc(doc(db, collection, docId));
    return snap.exists() ? snap.data() : null;
  } catch (error) {
    const saved = await fromSaved();
    if (saved) return saved;
    throw error;
  }
};

const assertStorablePlan = (plan) => {
  if (!plan || !STORED_PLAN_TYPES.includes(plan.mime_type)) throw new TypeError('Unsupported floor plan image type.');
  if (typeof plan.data !== 'string' || plan.data.length === 0 || plan.data.length > MAX_PLAN_DATA_CHARS) {
    throw new RangeError('The floor plan image is empty or too large to store.');
  }
  if (!Number.isInteger(plan.width) || !Number.isInteger(plan.height) || plan.width < 1 || plan.height < 1) {
    throw new RangeError('The floor plan image has invalid dimensions.');
  }
};

/**
 * Stores a prepared floor plan (see floorPlanService.prepareFloorPlan) for an
 * existing floor, points the floor at it, and grows the building canvas so
 * the whole plan is visible, in one transaction.
 *
 * @returns {Promise<{ pointer: string, canvas_width: number, canvas_height: number }>}
 */
export const saveFloorPlan = async (buildingId, floorNumber, plan) => {
  assertBuildingId(buildingId);
  assertStorablePlan(plan);
  const firestore = requireDb();
  const docId = floorDocId(buildingId, floorNumber);

  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorRefs = existing.docs.map((floorDoc) => floorDoc.ref);

  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const [buildingSnap, ...floorSnaps] = await Promise.all([
      transaction.get(bRef),
      ...floorRefs.map((ref) => transaction.get(ref)),
    ]);
    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);
    const floors = floorSnaps.filter((snap) => snap.exists()).map((snap) => normalizeFloor(snap.id, snap.data()));
    if (!floors.some((floor) => floor.floor_number === floorNumber)) {
      throw new Error(`Floor ${floorNumber} has not been saved yet. Save the floor first, then upload its plan.`);
    }

    const updatedAt = new Date().toISOString();
    const pointer = floorPlanPointer(docId, Date.parse(updatedAt));
    const canvas = canvasSizeWithPlan(normalizeBuilding(buildingSnap.id, buildingSnap.data()), floors, plan);

    transaction.set(doc(firestore, FLOOR_PLANS_COLLECTION, docId), {
      building_id: buildingId,
      floor_number: floorNumber,
      mime_type: plan.mime_type,
      data: plan.data,
      width: plan.width,
      height: plan.height,
      updated_at: updatedAt,
      ...planLabelFields(plan),
    });
    transaction.update(floorRef(firestore, buildingId, floorNumber), { floor_plan_image_url: pointer });
    transaction.update(bRef, { ...canvas, ...mapUpdatedFields() });
    logActivity(transaction, firestore, { action: 'floor.plan.save', target: `${buildingId} · Floor ${floorNumber}`, summary: `Uploaded a floor plan (${plan.width} × ${plan.height} px)` });
    return { pointer, ...canvas };
  });
};

/** Removes a floor's plan image and clears the floor's pointer. */
export const removeFloorPlan = async (buildingId, floorNumber) => {
  assertBuildingId(buildingId);
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.delete(doc(firestore, FLOOR_PLANS_COLLECTION, floorDocId(buildingId, floorNumber)));
  batch.update(floorRef(firestore, buildingId, floorNumber), { floor_plan_image_url: '' });
  batch.update(buildingRef(firestore, buildingId), mapUpdatedFields());
  logActivity(batch, firestore, { action: 'floor.plan.remove', target: `${buildingId} · Floor ${floorNumber}`, summary: 'Removed the floor plan' });
  await batch.commit();
};

/**
 * Sets the building's floor-change costs ({ elevator, stairs } in metres of
 * walking per floor), which the router adds for each floor changed.
 */
export const saveTransitionWeights = async (buildingId, weights) => {
  assertBuildingId(buildingId);
  const errors = validateTransitionWeights(weights);
  if (errors.length > 0) throw new RangeError(errors.join(' '));
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  batch.update(buildingRef(firestore, buildingId), {
    transition_weights: { elevator: weights.elevator, stairs: weights.stairs },
    ...mapUpdatedFields(),
  });
  logActivity(batch, firestore, { action: 'building.floor_change_costs', target: buildingId, summary: `Set floor change costs: elevator ${weights.elevator} m, stairs ${weights.stairs} m` });
  await batch.commit();
};

const DEFAULT_SCALE = 10;

/**
 * Sets the building scale (map units per metre) and re-weights every floor's
 * auto-computed edge distances to match, in one transaction. Distances an
 * admin typed in by hand are kept (see topologyEditor.rescaleTopology).
 *
 * @returns {Promise<{ unitsPerMeter: number, rescaled: number, kept: number }>}
 */
export const saveBuildingScale = async (buildingId, unitsPerMeter) => {
  assertBuildingId(buildingId);
  if (!Number.isFinite(unitsPerMeter) || unitsPerMeter < MIN_UNITS_PER_METER || unitsPerMeter > MAX_UNITS_PER_METER) {
    throw new RangeError(`units_per_meter must be between ${MIN_UNITS_PER_METER} and ${MAX_UNITS_PER_METER}.`);
  }
  const firestore = requireDb();
  const existing = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const floorRefs = existing.docs.map((floorDoc) => floorDoc.ref);

  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const [buildingSnap, ...floorSnaps] = await Promise.all([
      transaction.get(bRef),
      ...floorRefs.map((ref) => transaction.get(ref)),
    ]);
    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);
    const oldScale = buildingSnap.data().units_per_meter > 0 ? buildingSnap.data().units_per_meter : DEFAULT_SCALE;

    let rescaled = 0;
    let kept = 0;
    floorSnaps.filter((snap) => snap.exists()).forEach((snap) => {
      const floor = normalizeFloor(snap.id, snap.data());
      const result = rescaleTopology(floor.graph_topology, oldScale, unitsPerMeter);
      rescaled += result.rescaled;
      kept += result.kept;
      if (result.rescaled > 0) transaction.update(snap.ref, { graph_topology: result.topology });
    });
    transaction.update(bRef, { units_per_meter: unitsPerMeter, ...mapUpdatedFields() });
    logActivity(transaction, firestore, { action: 'building.scale', target: buildingId, summary: `Set the scale to ${unitsPerMeter} units per metre` });
    return { unitsPerMeter, rescaled, kept };
  });
};

/**
 * Marks an elevator in or out of service on EVERY floor it serves. The
 * elevator is matched by `transition_id` (e.g. "ELEV_1") or by a node id.
 *
 * @returns {Promise<number>} number of elevator nodes updated
 */
export const setElevatorOutOfService = async (buildingId, elevatorKey, outOfService) => {
  assertBuildingId(buildingId);
  if (typeof outOfService !== 'boolean') throw new TypeError('outOfService must be a boolean.');
  const firestore = requireDb();

  // Discover the building's floor documents first (transactions cannot run
  // queries); the documents themselves are then read inside the transaction.
  // This does not depend on `total_floors`, which minimal documents may lack.
  const floorQuery = await getDocs(
    query(collection(firestore, FLOORS_COLLECTION), where('building_id', '==', buildingId)),
  );
  const refs = floorQuery.docs.map((floorDoc) => floorDoc.ref);

  return runTransaction(firestore, async (transaction) => {
    const bRef = buildingRef(firestore, buildingId);
    const buildingSnap = await transaction.get(bRef);
    if (!buildingSnap.exists()) throw new Error(`Building "${buildingId}" was not found.`);

    const floorSnaps = await Promise.all(refs.map((ref) => transaction.get(ref)));

    let updatedCount = 0;
    floorSnaps.forEach((snap, index) => {
      if (!snap.exists()) return;
      const topology = snap.data().graph_topology ?? { nodes: [], edges: [] };
      let changed = false;
      const nodes = (topology.nodes ?? []).map((node) => {
        const matches = node.type === 'elevator'
          && (node.transition_id === elevatorKey || node.id === elevatorKey);
        if (!matches) return node;
        updatedCount += 1;
        if (node.out_of_service === outOfService) return node;
        changed = true;
        return { ...node, out_of_service: outOfService };
      });
      if (changed) {
        transaction.update(refs[index], { graph_topology: { ...topology, nodes } });
      }
    });

    if (updatedCount === 0) {
      throw new Error(`No elevator "${elevatorKey}" found in building "${buildingId}".`);
    }
    transaction.update(bRef, mapUpdatedFields());
    logActivity(transaction, firestore, { action: 'elevator.service', target: `${buildingId} · ${elevatorKey}`, summary: outOfService ? 'Marked the elevator out of service' : 'Put the elevator back in service' });
    return updatedCount;
  });
};

/**
 * Marks a corridor (edge) on one floor in or out of service. The edge is
 * matched in either direction.
 */
export const setEdgeOutOfService = async (
  buildingId,
  floorNumber,
  sourceId,
  targetId,
  outOfService,
) => {
  assertBuildingId(buildingId);
  if (typeof outOfService !== 'boolean') throw new TypeError('outOfService must be a boolean.');
  const firestore = requireDb();

  await runTransaction(firestore, async (transaction) => {
    const fRef = floorRef(firestore, buildingId, floorNumber);
    const snap = await transaction.get(fRef);
    if (!snap.exists()) {
      throw new Error(`Floor ${floorNumber} of "${buildingId}" was not found.`);
    }
    const topology = snap.data().graph_topology ?? { nodes: [], edges: [] };
    let found = false;
    const edges = topology.edges.map((edge) => {
      const matches = (edge.source === sourceId && edge.target === targetId)
        || (edge.source === targetId && edge.target === sourceId);
      if (!matches) return edge;
      found = true;
      return { ...edge, out_of_service: outOfService };
    });
    if (!found) throw new Error(`No edge between "${sourceId}" and "${targetId}" on floor ${floorNumber}.`);

    transaction.update(fRef, { graph_topology: { ...topology, edges } });
    transaction.update(buildingRef(firestore, buildingId), mapUpdatedFields());
    logActivity(transaction, firestore, { action: 'path.service', target: `${buildingId} · Floor ${floorNumber}`, summary: `${outOfService ? 'Closed' : 'Reopened'} the path ${sourceId}–${targetId}` });
  });
};

/**
 * Writes every building and floor from mockMapData.json to Firestore. Useful
 * for populating a fresh development project from the admin panel.
 *
 * @returns {Promise<{ buildings: number, floors: number }>}
 */
export const seedMockData = async () => {
  const firestore = requireDb();
  const batch = writeBatch(firestore);
  mockMapData.buildings.forEach((building) => {
    batch.set(buildingRef(firestore, building.building_id), building);
  });
  mockMapData.floors.forEach((floor) => {
    batch.set(floorRef(firestore, floor.building_id, floor.floor_number), floor);
  });
  logActivity(batch, firestore, { action: 'sample.load', target: 'ENG_MAIN', summary: 'Loaded the sample building' });
  await batch.commit();
  return { buildings: mockMapData.buildings.length, floors: mockMapData.floors.length };
};
