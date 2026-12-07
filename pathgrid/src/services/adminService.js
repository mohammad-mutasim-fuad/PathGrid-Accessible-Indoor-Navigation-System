/**
 * Admin data layer.
 *
 * The admin UI talks to a "repository" with one interface and two backends:
 *  - live: delegates to dbService.js (Firestore writes, guarded by security rules)
 *  - demo: an in-memory copy of mockMapData.json, used only when Firebase is
 *          not configured so the portal can be explored during development.
 *          Demo changes live in this browser tab and are never persisted.
 */
import {
  addFloor,
  createBuilding,
  listBuildingVersions,
  publishBuilding,
  restoreBuildingVersion,
  saveClosures,
  listReports,
  updateReportStatus,
  listUsage,
  getTimetable,
  saveTimetable,
  removeTimetable,
  deleteBuilding,
  deleteCampus,
  deleteFloor,
  getBuilding,
  getFloorPlan,
  removeFloorPlan,
  saveBuildingScale,
  saveFloorPlan,
  saveTransitionWeights,
  listCampuses,
  saveCampus,
  removeSitePlan,
  saveSitePlan,
  saveSiteScale,
  getBuildingFloors,
  listBuildings,
  normalizeBuilding,
  saveFloorTopology,
  saveFloorAlignment,
  seedMockData,
  setEdgeOutOfService,
  setElevatorOutOfService,
  updateBuildingDetails,
} from './dbService';
import { applyEdgeOutOfService, applyElevatorOutOfService, applyLinkedNodeUpdates } from './topologyEditor';
import {
  floorDocId, getNextFloorNumber, planFloorDeletion, validateTransitionWeights,
} from './graphBuilder';
import {
  canvasSizeWithPlan, floorPlanPointer, planLabelFields, SITE_PLANS_COLLECTION,
} from './floorPlanService';
import { SITE_FIELDS, validateCampus } from './campusService';
import {
  newBuildingDocuments, removeBuildingFromCampus, validateBuildingDetails, validateNewBuilding,
} from './buildingService';
import { buildVersion, nextVersion } from './publishService';
import {
  normalizeEmail, roleLabel, ROLES, validateNewAdmin,
} from './adminRoles';
import {
  MAX_UNITS_PER_METER, MIN_UNITS_PER_METER, rescaleTopology,
} from './distance';
import mockMapData from '../data/mockMapData.json';
import mockTimetable from '../data/mockTimetable.json';
import { localDay } from './closures';
import { normalizeAlignment } from './floorAlignment';

/** Sample usage numbers for demo sessions: a few days of searches, routes and scans. */
const demoUsage = () => {
  const day = (daysAgo) => {
    const date = new Date();
    date.setDate(date.getDate() - daysAgo);
    return localDay(date);
  };
  const rows = [
    [0, 'search', 'cafeteria', 9], [1, 'search', 'cafeteria', 6], [3, 'search', 'cafeteria', 4],
    [0, 'search', 'lecture hall 101', 5], [2, 'search', 'cse 101', 7], [1, 'search', 'restroom', 3],
    [0, 'search_empty', 'library', 6], [2, 'search_empty', 'library', 3], [1, 'search_empty', 'printer', 4],
    [5, 'search_empty', 'prayer room', 2],
    [0, 'route', 'N100>N104', 12], [1, 'route', 'N100>N102', 8], [3, 'route', 'N199>N301', 5],
    [0, 'route_failed', 'N199>N306', 3], [4, 'route_failed', 'N107>N303', 1],
    [0, 'navigation', 'N104', 7], [2, 'navigation', 'N301', 3],
    [0, 'qr_scan', 'N100', 11], [1, 'qr_scan', 'N100', 6], [2, 'qr_scan', 'F1_ELEV_1', 4], [6, 'qr_scan', 'N199', 2],
    [20, 'search', 'cafeteria', 15], [25, 'qr_scan', 'N100', 9],
  ];
  return rows.map(([daysAgo, metric, key, count]) => ({
    building_id: 'ENG_MAIN', day: day(daysAgo), metric, key, count,
  }));
};

const clone = (value) => JSON.parse(JSON.stringify(value));

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Rejects with `message` if `promise` does not settle within `ms`. Keeps the
 * admin UI from waiting forever on a stalled network request.
 */
export const withTimeout = (promise, ms, message = 'The request timed out.') => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${message} Check your connection and try again.`)), ms);
  Promise.resolve(promise).then(
    (value) => { clearTimeout(timer); resolve(value); },
    (error) => { clearTimeout(timer); reject(error); },
  );
});

/** Ensures every building has building_id / building_name (from doc id / name). */
export const normalizeBuildingList = (list) => (Array.isArray(list) ? list : [])
  .filter(Boolean)
  .map((building) => normalizeBuilding(building.building_id ?? building.id, building))
  .filter((building) => typeof building.building_id === 'string' && building.building_id !== '');

/**
 * Picks the building to show: the requested one if it exists, otherwise the
 * first. Returns null for an empty list.
 */
export const resolveBuildingId = (buildings, requestedId) => {
  if (!Array.isArray(buildings) || buildings.length === 0) return null;
  const ids = buildings.map((b) => b.building_id ?? b.id).filter(Boolean);
  if (requestedId && ids.includes(requestedId)) return requestedId;
  return ids[0] ?? null;
};

/** User-facing explanation for Firestore errors raised by admin writes. */
export const describeFirestoreError = (error) => {
  if (error?.code === 'permission-denied') {
    return 'Firestore rejected this change (permission denied). Make sure your account has an admins/{uid} '
      + 'document and that the building document has a building_id field matching its document ID '
      + 'and only the supported fields (no "name" field). See the setup notes.';
  }
  if (error?.code === 'unavailable') return 'Firestore is unreachable. Check your connection and try again.';
  return error?.message || 'Something went wrong.';
};

/* ------------------------------------------------------------------------- */
/* Repositories                                                               */
/* ------------------------------------------------------------------------- */

const adminUsers = () => import('./adminUsersService');

export const liveAdminRepository = Object.freeze({
  mode: 'live',
  listBuildings: async () => normalizeBuildingList(await listBuildings()),
  loadBuilding: async (buildingId) => {
    const [building, floors] = await Promise.all([getBuilding(buildingId), getBuildingFloors(buildingId)]);
    if (!building) throw new Error(`Building "${buildingId}" was not found.`);
    // A building without floor documents is valid: it simply has no floors yet.
    return { building: normalizeBuilding(buildingId, building), floors: Array.isArray(floors) ? floors : [] };
  },
  setElevatorOutOfService: (buildingId, elevatorKey, outOfService) =>
    setElevatorOutOfService(buildingId, elevatorKey, outOfService),
  setEdgeOutOfService: (buildingId, floorNumber, sourceId, targetId, outOfService) =>
    setEdgeOutOfService(buildingId, floorNumber, sourceId, targetId, outOfService),
  /** `options.linkedNodeUpdates` patches nodes on other floors atomically (cross-floor links). */
  saveFloorTopology: (buildingId, floorNumber, topology, options = {}) =>
    saveFloorTopology(buildingId, floorNumber, topology, options),
  saveFloorAlignment: (buildingId, floorNumber, alignment) => saveFloorAlignment(buildingId, floorNumber, alignment),
  /** Writes the bundled sample building (ENG_MAIN, 3 floors) to Firestore. */
  seedSampleData: () => seedMockData(),
  /* Building management */
  createBuilding: (input) => createBuilding(input),
  updateBuildingDetails: (buildingId, changes) => updateBuildingDetails(buildingId, changes),
  deleteBuilding: (buildingId) => deleteBuilding(buildingId),
  /* Draft and publish */
  publishBuilding: (buildingId, options) => publishBuilding(buildingId, options),
  listBuildingVersions: (buildingId) => listBuildingVersions(buildingId),
  restoreBuildingVersion: (buildingId, version, options) => restoreBuildingVersion(buildingId, version, options),
  /* Temporary closures and notices (live at once, not published) */
  saveClosures: (buildingId, closures, summary) => saveClosures(buildingId, closures, summary),
  /* Problem reports from visitors */
  listReports: (buildingIds) => listReports(buildingIds),
  /* Anonymous usage numbers (visitors write them; admins read). */
  listUsage: (buildingId, fromDay) => listUsage(buildingId, fromDay),
  updateReportStatus: (report, status, handledBy) => updateReportStatus(report, status, handledBy),
  /* Timetables ("find my class") */
  getTimetable: (buildingId) => getTimetable(buildingId),
  saveTimetable: (buildingId, entries, updatedBy) => saveTimetable(buildingId, entries, updatedBy),
  removeTimetable: (buildingId) => removeTimetable(buildingId),
  /** Creates the next floor (empty graph) and updates total_floors. Resolves to its number. */
  addFloor: (buildingId) => addFloor(buildingId),
  /** Deletes a floor and updates total_floors / default_floor atomically. */
  deleteFloor: (buildingId, floorNumber) => deleteFloor(buildingId, floorNumber),
  /** Reads a stored floor plan document by id (null when none). */
  getFloorPlan: (docId, collection) => getFloorPlan(docId, collection),
  /** Stores a prepared floor plan for an existing floor. */
  saveFloorPlan: (buildingId, floorNumber, plan) => saveFloorPlan(buildingId, floorNumber, plan),
  removeFloorPlan: (buildingId, floorNumber) => removeFloorPlan(buildingId, floorNumber),
  /** Sets units_per_meter and re-weights auto-computed distances on every floor. */
  saveBuildingScale: (buildingId, unitsPerMeter) => saveBuildingScale(buildingId, unitsPerMeter),
  /** Sets the floor-change costs ({ elevator, stairs } metres per floor). */
  saveTransitionWeights: (buildingId, weights) => saveTransitionWeights(buildingId, weights),
  listCampuses: () => listCampuses(),
  /** Creates or replaces a campus (validated, incl. one campus per building). */
  saveCampus: async (campus) => saveCampus(campus, { otherCampuses: await listCampuses() }),
  deleteCampus: (campusId) => deleteCampus(campusId),
  /* Site map (step 6b) */
  saveSitePlan: (campusId, plan) => saveSitePlan(campusId, plan),
  removeSitePlan: (campusId) => removeSitePlan(campusId),
  saveSiteScale: (campusId, unitsPerMeter) => saveSiteScale(campusId, unitsPerMeter),
  /* Admins, roles and activity (super admins). Loaded on first use so
     Firebase Auth stays out of the public map bundle. */
  listAdmins: async () => (await adminUsers()).listAdmins(),
  listInvites: async () => (await adminUsers()).listInvites(),
  addAdmin: async (input, actor) => (await adminUsers()).addAdmin(input, actor),
  updateAdminRole: async (admin, role) => (await adminUsers()).updateAdminRole(admin, role),
  removeAdmin: async (admin) => (await adminUsers()).removeAdmin(admin),
  cancelInvite: async (email) => (await adminUsers()).cancelInvite(email),
  setBuildingEditors: async (buildingId, editors) => (await adminUsers()).setBuildingEditors(buildingId, editors),
  setCampusEditors: async (campusId, editors) => (await adminUsers()).setCampusEditors(campusId, editors),
  listActivity: async () => (await adminUsers()).listActivity(),
});

/**
 * Creates an in-memory repository seeded from `seed` (defaults to the bundled
 * mock data). Methods are async to match the live repository.
 */
export const createDemoAdminRepository = (seed = mockMapData) => {
  const store = clone(seed);
  store.campuses = store.campuses ?? [];
  // Admins, invitations and the activity log, like the live collections.
  const admins = clone(seed.admins ?? [{ uid: 'demo-admin', email: 'demo@pathgrid.local', role: 'super' }]);
  let invites = [];
  const activity = [];
  let adminCounter = 0;
  // Published versions by "<building>#<version>": { version, floors }.
  const versions = new Map();
  // Timetables, like the live `timetables` collection.
  const timetables = new Map(Object.entries(clone(seed.timetables ?? mockTimetable)));
  // Visitor reports, like the live `reports` collection.
  const reports = (seed.reports ?? [
    {
      id: 'R1', building_id: 'ENG_MAIN', category: 'directions', message: 'The route sent me through the cafeteria, which was locked after 6 pm.', place_name: 'Cafeteria', floor: 1, node_id: 'N104', status: 'new', created_at: new Date(Date.now() - 3600000),
    },
    {
      id: 'R2', building_id: 'ENG_MAIN', category: 'accessibility', message: 'The ramp at the side entrance is too steep for my wheelchair.', place_name: 'Side Entrance (East, steps)', floor: 1, node_id: 'N199', contact: 'visitor@example.com', status: 'new', created_at: new Date(Date.now() - 86400000),
    },
  ]).map((report) => ({ ...report }));
  // Usage counters, like the live `usage_counts` collection (sample numbers over recent days).
  const usage = clone(seed.usage ?? demoUsage());
  const log = (action, target, summary) => {
    activity.unshift({
      id: `A${activity.length + 1}`, uid: 'demo-admin', email: 'demo@pathgrid.local', action, target, summary, at: new Date(),
    });
  };
  // Floor plan documents by id, like the live `floor_plans` collection.
  const plans = new Map();
  // Site plans by campus id, like `site_plans`.
  const sitePlans = new Map();
  const findCampus = (campusId) => {
    const campus = store.campuses.find((c) => c.campus_id === campusId);
    if (!campus) throw new Error(`Campus "${campusId}" was not found. Save the campus first.`);
    return campus;
  };

  const findBuilding = (buildingId) => {
    const building = store.buildings.find((b) => b.building_id === buildingId);
    if (!building) throw new Error(`Building "${buildingId}" was not found.`);
    return building;
  };
  const buildingFloors = (buildingId) => store.floors
    .filter((floor) => floor.building_id === buildingId)
    .sort((a, b) => a.floor_number - b.floor_number);
  const touch = (building) => {
    building.isMapUpdated = true;
    building.last_updated_timestamp = new Date().toISOString();
  };
  const replaceFloors = (buildingId, nextFloors) => {
    store.floors = [
      ...store.floors.filter((floor) => floor.building_id !== buildingId),
      ...nextFloors,
    ];
  };

  return {
    mode: 'demo',
    listBuildings: async () => clone(store.buildings),
    loadBuilding: async (buildingId) => ({
      building: clone(findBuilding(buildingId)),
      floors: clone(buildingFloors(buildingId)),
    }),
    setElevatorOutOfService: async (buildingId, elevatorKey, outOfService) => {
      const building = findBuilding(buildingId);
      const { floors, updated } = applyElevatorOutOfService(
        buildingFloors(buildingId),
        elevatorKey,
        outOfService,
      );
      if (updated === 0) {
        throw new Error(`No elevator "${elevatorKey}" found in building "${buildingId}".`);
      }
      replaceFloors(buildingId, floors);
      touch(building);
      return updated;
    },
    setEdgeOutOfService: async (buildingId, floorNumber, sourceId, targetId, outOfService) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId).map((floor) => (floor.floor_number === floorNumber
        ? {
          ...floor,
          graph_topology: applyEdgeOutOfService(floor.graph_topology, sourceId, targetId, outOfService),
        }
        : floor));
      if (!floors.some((floor) => floor.floor_number === floorNumber)) {
        throw new Error(`Floor ${floorNumber} of "${buildingId}" was not found.`);
      }
      replaceFloors(buildingId, floors);
      touch(building);
    },
    /** Mirrors dbService.saveFloorAlignment. */
    saveFloorAlignment: async (buildingId, floorNumber, alignment) => {
      const building = findBuilding(buildingId);
      const value = normalizeAlignment(alignment);
      const floor = buildingFloors(buildingId).find((f) => f.floor_number === floorNumber);
      if (!floor) throw new Error(`Floor ${floorNumber} does not exist.`);
      replaceFloors(buildingId, buildingFloors(buildingId).map((f) => (f.floor_number === floorNumber ? { ...f, alignment: value } : f)));
      building.last_updated_timestamp = new Date().toISOString();
      log('floor.align', `${buildingId} · Floor ${floorNumber}`, `Aligned the floor (shift ${value.dx}, ${value.dy})`);
    },
    saveFloorTopology: async (buildingId, floorNumber, topology, { linkedNodeUpdates = [] } = {}) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      const updates = linkedNodeUpdates.filter((u) => u.floorNumber !== floorNumber);
      // Same all-or-nothing contract as the live transaction.
      updates.forEach((update) => {
        const target = floors.find((f) => f.floor_number === update.floorNumber);
        if (!target?.graph_topology?.nodes?.some((node) => node.id === update.nodeId)) {
          throw new Error(`Linked node "${update.nodeId}" on floor ${update.floorNumber} no longer exists. Reload and try again.`);
        }
      });
      const exists = floors.some((floor) => floor.floor_number === floorNumber);
      const withCurrent = exists
        ? floors.map((floor) => (floor.floor_number === floorNumber
          ? { ...floor, graph_topology: clone(topology) }
          : floor))
        : [...floors, {
          building_id: buildingId, floor_number: floorNumber, floor_plan_image_url: '', graph_topology: clone(topology),
        }];
      replaceFloors(buildingId, applyLinkedNodeUpdates(withCurrent, clone(updates)));
      touch(building);
    },
    /** Mirrors dbService.createBuilding in memory. */
    createBuilding: async (input) => {
      const errors = validateNewBuilding(input, store.buildings);
      if (errors.length > 0) throw new Error(errors.join(' '));
      const { building, floors } = newBuildingDocuments(input);
      store.buildings.push(building);
      store.floors.push(...floors);
      touch(building);
      log('building.create', building.building_id, `Created ${building.building_name} with ${floors.length} floor${floors.length === 1 ? '' : 's'}`);
      return { building_id: building.building_id, floors: floors.map((floor) => floor.floor_number) };
    },
    /** Mirrors dbService.updateBuildingDetails in memory. */
    updateBuildingDetails: async (buildingId, changes) => {
      const building = findBuilding(buildingId);
      const errors = validateBuildingDetails(changes, buildingFloors(buildingId).map((floor) => floor.floor_number));
      if (errors.length > 0) throw new Error(errors.join(' '));
      building.building_name = changes.building_name.trim();
      if (Number.isInteger(changes.default_floor)) building.default_floor = changes.default_floor;
      touch(building);
      log('building.update', buildingId, `Renamed to ${building.building_name}`);
    },
    /** Mirrors dbService.deleteBuilding in memory. */
    deleteBuilding: async (buildingId) => {
      findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      floors.forEach((floor) => plans.delete(floorDocId(buildingId, floor.floor_number)));
      store.floors = store.floors.filter((floor) => floor.building_id !== buildingId);
      store.buildings = store.buildings.filter((b) => b.building_id !== buildingId);
      [...versions.keys()].filter((key) => key.startsWith(`${buildingId}#`)).forEach((key) => versions.delete(key));
      const campuses = [];
      store.campuses = store.campuses.map((campus) => {
        if (!(campus.building_ids ?? []).includes(buildingId)) return campus;
        const result = removeBuildingFromCampus(campus, buildingId);
        campuses.push({
          campus_id: campus.campus_id, removedConnections: result.removedConnections, removedDoors: result.removedDoors,
        });
        return { ...result.campus, isMapUpdated: true, last_updated_timestamp: new Date().toISOString() };
      });
      log('building.delete', buildingId, `Deleted the building and its ${floors.length} floor${floors.length === 1 ? '' : 's'}`);
      return { deletedFloors: floors.length, campuses };
    },
    /** Timetables by building (seeded with the sample one). */
    getTimetable: async (buildingId) => clone(timetables.get(buildingId) ?? []),
    saveTimetable: async (buildingId, entries) => {
      findBuilding(buildingId);
      timetables.set(buildingId, clone(entries));
      log('timetable.save', buildingId, `Uploaded a timetable with ${entries.length} class sessions`);
    },
    removeTimetable: async (buildingId) => {
      timetables.delete(buildingId);
      log('timetable.remove', buildingId, 'Removed the timetable');
    },
    /** Usage counters from `fromDay` on (seeded with sample numbers). */
    listUsage: async (buildingId, fromDay) => clone(usage.filter((row) => row.building_id === buildingId && row.day >= fromDay)),
    /** Reports from visitors (seeded for demo sessions; visitors write to Firestore). */
    listReports: async (buildingIds = null) => reports
      .filter((report) => buildingIds === null || buildingIds.includes(report.building_id))
      .map((report) => ({ ...report }))
      .sort((a, b) => b.created_at - a.created_at),
    updateReportStatus: async (report, status, handledBy = '') => {
      const entry = reports.find((r) => r.id === report.id);
      if (!entry) throw new Error('This report no longer exists.');
      Object.assign(entry, { status, handled_by: handledBy, handled_at: new Date().toISOString() });
      log('report.status', report.building_id, `Report "${String(report.message).slice(0, 60)}" marked ${status.replace('_', ' ')}`);
    },
    /** Mirrors dbService.saveClosures in memory. */
    saveClosures: async (buildingId, closures, summary = 'Updated closures') => {
      const building = findBuilding(buildingId);
      building.closures = clone(closures);
      building.closures_updated_at = new Date().toISOString();
      log('building.closures', buildingId, summary);
    },
    /** Mirrors dbService.publishBuilding in memory. */
    publishBuilding: async (buildingId, { note = '', publishedBy = '' } = {}) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      if (floors.length === 0) throw new Error('This building has no floors to publish yet.');
      const version = nextVersion(building);
      const now = new Date().toISOString();
      const docs = buildVersion({
        building, floors, version, publishedAt: now, publishedBy, note,
      });
      versions.set(`${buildingId}#${version}`, clone(docs));
      Object.assign(building, {
        published_version: version, latest_version: version, published_at: now, published_by: publishedBy, isMapUpdated: true, last_updated_timestamp: now,
      });
      log('building.publish', buildingId, `Published version ${version}${docs.version.note ? `: ${docs.version.note}` : ''}`);
      return { version, floors: docs.floors.length };
    },
    listBuildingVersions: async (buildingId) => [...versions.entries()]
      .filter(([key]) => key.startsWith(`${buildingId}#`))
      .map(([, docs]) => {
        const {
          version, published_at: publishedAt, published_by: publishedBy, note, floor_numbers: floorNumbers,
        } = docs.version;
        return {
          version, published_at: publishedAt, published_by: publishedBy, note, floor_numbers: floorNumbers,
        };
      })
      .sort((a, b) => b.version - a.version),
    /** Mirrors dbService.restoreBuildingVersion in memory. */
    restoreBuildingVersion: async (buildingId, version, { restoredBy = '' } = {}) => {
      const building = findBuilding(buildingId);
      const docs = versions.get(`${buildingId}#${version}`);
      if (!docs) throw new Error(`Version ${version} of "${buildingId}" was not found.`);
      const restored = new Map(docs.floors.map((floor) => [floor.floor_number, floor]));
      const kept = buildingFloors(buildingId).filter((floor) => !restored.has(floor.floor_number));
      replaceFloors(buildingId, [...kept, ...docs.floors.map((floor) => ({
        building_id: buildingId,
        floor_number: floor.floor_number,
        floor_plan_image_url: floor.floor_plan_image_url,
        graph_topology: clone(floor.graph_topology),
        ...(floor.alignment ? { alignment: { ...floor.alignment } } : {}),
      }))]);
      const now = new Date().toISOString();
      Object.assign(building, {
        published_version: version, published_at: now, published_by: restoredBy, isMapUpdated: true, last_updated_timestamp: now,
      });
      log('building.restore', buildingId, `Restored version ${version}`);
      return { version, floors: docs.floors.length };
    },
    /** Mirrors dbService.addFloor in memory. */
    addFloor: async (buildingId) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      const nextFloor = getNextFloorNumber(floors.map((floor) => floor.floor_number));
      replaceFloors(buildingId, [...floors, {
        building_id: buildingId,
        floor_number: nextFloor,
        floor_plan_image_url: '',
        graph_topology: { nodes: [], edges: [] },
      }]);
      const currentTotal = Number.isInteger(building.total_floors) ? building.total_floors : 0;
      building.total_floors = Math.max(currentTotal, nextFloor);
      if (!Number.isInteger(building.default_floor)) building.default_floor = 1;
      touch(building);
      return nextFloor;
    },
    /** Mirrors dbService.deleteFloor in memory. */
    deleteFloor: async (buildingId, floorNumber) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      const plan = planFloorDeletion({
        floorNumbers: floors.map((floor) => floor.floor_number),
        floorNumber,
        building,
      });
      replaceFloors(buildingId, floors.filter((floor) => floor.floor_number !== floorNumber));
      plans.delete(floorDocId(buildingId, floorNumber));
      Object.assign(building, plan.buildingChanges);
      touch(building);
      return {
        deletedFloor: floorNumber,
        remainingFloors: plan.remainingFloors,
        nextActiveFloor: plan.nextActiveFloor,
      };
    },
    getFloorPlan: async (docId, collection) => {
      const source = collection === SITE_PLANS_COLLECTION ? sitePlans : plans;
      return source.has(docId) ? clone(source.get(docId)) : null;
    },
    /** Mirrors dbService.saveFloorPlan in memory. */
    saveFloorPlan: async (buildingId, floorNumber, plan) => {
      const building = findBuilding(buildingId);
      const floors = buildingFloors(buildingId);
      const floor = floors.find((f) => f.floor_number === floorNumber);
      if (!floor) throw new Error(`Floor ${floorNumber} has not been saved yet. Save the floor first, then upload its plan.`);
      const docId = floorDocId(buildingId, floorNumber);
      const updatedAt = new Date().toISOString();
      // Date.now() alone could repeat within one millisecond in tests.
      const version = Math.max(Date.parse(updatedAt), (plans.get(docId)?.version ?? 0) + 1);
      plans.set(docId, {
        building_id: buildingId,
        floor_number: floorNumber,
        mime_type: plan.mime_type,
        data: plan.data,
        width: plan.width,
        height: plan.height,
        updated_at: updatedAt,
        version,
        ...planLabelFields(plan),
      });
      const pointer = floorPlanPointer(docId, version);
      floor.floor_plan_image_url = pointer;
      const canvas = canvasSizeWithPlan(building, floors, plan);
      Object.assign(building, canvas);
      touch(building);
      return { pointer, ...canvas };
    },
    removeFloorPlan: async (buildingId, floorNumber) => {
      const building = findBuilding(buildingId);
      const floor = buildingFloors(buildingId).find((f) => f.floor_number === floorNumber);
      if (!floor) throw new Error(`Floor ${floorNumber} of "${buildingId}" was not found.`);
      plans.delete(floorDocId(buildingId, floorNumber));
      floor.floor_plan_image_url = '';
      touch(building);
    },
    /** Mirrors dbService.saveBuildingScale in memory. */
    saveBuildingScale: async (buildingId, unitsPerMeter) => {
      if (!Number.isFinite(unitsPerMeter) || unitsPerMeter < MIN_UNITS_PER_METER || unitsPerMeter > MAX_UNITS_PER_METER) {
        throw new RangeError(`units_per_meter must be between ${MIN_UNITS_PER_METER} and ${MAX_UNITS_PER_METER}.`);
      }
      const building = findBuilding(buildingId);
      const oldScale = building.units_per_meter > 0 ? building.units_per_meter : 10;
      let rescaled = 0;
      let kept = 0;
      replaceFloors(buildingId, buildingFloors(buildingId).map((floor) => {
        const result = rescaleTopology(floor.graph_topology, oldScale, unitsPerMeter);
        rescaled += result.rescaled;
        kept += result.kept;
        return { ...floor, graph_topology: result.topology };
      }));
      building.units_per_meter = unitsPerMeter;
      touch(building);
      return { unitsPerMeter, rescaled, kept };
    },
    /** Mirrors dbService.saveTransitionWeights in memory. */
    saveTransitionWeights: async (buildingId, weights) => {
      const errors = validateTransitionWeights(weights);
      if (errors.length > 0) throw new RangeError(errors.join(' '));
      const building = findBuilding(buildingId);
      building.transition_weights = { elevator: weights.elevator, stairs: weights.stairs };
      touch(building);
    },
    listCampuses: async () => clone(store.campuses),
    /** Mirrors dbService.saveCampus in memory. */
    saveCampus: async (campus) => {
      const { errors } = validateCampus(campus, { otherCampuses: store.campuses });
      if (errors.length > 0) throw new Error(errors.join(' '));
      const saved = {
        campus_id: campus.campus_id,
        campus_name: campus.campus_name.trim(),
        building_ids: clone(campus.building_ids),
        connections: clone(campus.connections),
        ...Object.fromEntries(SITE_FIELDS.filter((f) => campus[f] !== undefined).map((f) => [f, clone(campus[f])])),
        ...(campus.editors !== undefined ? { editors: clone(campus.editors) } : {}),
        isMapUpdated: true,
        last_updated_timestamp: new Date().toISOString(),
      };
      store.campuses = [...store.campuses.filter((c) => c.campus_id !== campus.campus_id), saved];
      log('campus.save', saved.campus_id, `Saved campus ${saved.campus_name}`);
    },
    deleteCampus: async (campusId) => {
      store.campuses = store.campuses.filter((c) => c.campus_id !== campusId);
      sitePlans.delete(campusId);
      log('campus.delete', campusId, 'Deleted the campus and its site plan');
    },
    /* Admins, roles and activity: mirror adminUsersService in memory. */
    listAdmins: async () => clone(admins),
    listInvites: async () => clone(invites),
    addAdmin: async ({ email, role }, actor) => {
      const normalized = normalizeEmail(email);
      const errors = validateNewAdmin({ email: normalized, role }, { admins, invites });
      if (errors.length > 0) throw new Error(errors.join(' '));
      // Demo convention: addresses at "existing.test" already have an account.
      if (normalized.endsWith('@existing.test')) {
        invites = [...invites, {
          email: normalized, role, invited_by: normalizeEmail(actor?.email), invited_at: new Date().toISOString(),
        }];
        log('admin.invite', normalized, `Invited as ${roleLabel(role)}`);
        return { status: 'invited', email: normalized };
      }
      adminCounter += 1;
      const uid = `demo-user-${adminCounter}`;
      admins.push({
        uid, email: normalized, role, added_by: normalizeEmail(actor?.email), added_at: new Date().toISOString(),
      });
      log('admin.add', normalized, `Added as ${roleLabel(role)}`);
      return { status: 'created', email: normalized, uid };
    },
    updateAdminRole: async (admin, role) => {
      if (!ROLES.includes(role)) throw new TypeError(`Unknown role "${role}".`);
      const entry = admins.find((a) => a.uid === admin.uid);
      if (!entry) throw new Error(`${admin.email} is no longer an admin.`);
      if (entry.uid === 'demo-admin' && role !== 'super') throw new Error('You cannot change your own role.');
      entry.role = role;
      log('admin.role', entry.email, `Role changed to ${roleLabel(role)}`);
    },
    removeAdmin: async (admin) => {
      if (admin.uid === 'demo-admin') throw new Error('You cannot remove yourself.');
      const index = admins.findIndex((a) => a.uid === admin.uid);
      if (index >= 0) admins.splice(index, 1);
      log('admin.remove', admin.email, 'Admin access removed');
    },
    cancelInvite: async (email) => {
      invites = invites.filter((invite) => invite.email !== normalizeEmail(email));
      log('admin.invite.cancel', normalizeEmail(email), 'Invitation cancelled');
    },
    setBuildingEditors: async (buildingId, editors) => {
      const building = findBuilding(buildingId);
      building.editors = [...new Set(editors)];
      log('building.editors', buildingId, `Editors set (${building.editors.length})`);
    },
    setCampusEditors: async (campusId, editors) => {
      const campus = findCampus(campusId);
      campus.editors = [...new Set(editors)];
      log('campus.editors', campusId, `Editors set (${campus.editors.length})`);
    },
    listActivity: async () => activity.map((entry) => ({ ...entry })),
    /** Mirrors dbService.saveSitePlan in memory. */
    saveSitePlan: async (campusId, plan) => {
      const campus = findCampus(campusId);
      const updatedAt = new Date().toISOString();
      const version = Math.max(Date.parse(updatedAt), (sitePlans.get(campusId)?.version ?? 0) + 1);
      sitePlans.set(campusId, {
        campus_id: campusId, mime_type: plan.mime_type, data: plan.data, width: plan.width, height: plan.height, updated_at: updatedAt, version,
        ...planLabelFields(plan),
      });
      const canvas = canvasSizeWithPlan(
        { canvas_width: campus.site_canvas_width, canvas_height: campus.site_canvas_height },
        [{ graph_topology: campus.site_topology }],
        plan,
      );
      const pointer = floorPlanPointer(campusId, version, SITE_PLANS_COLLECTION);
      Object.assign(campus, {
        site_plan_image_url: pointer,
        site_canvas_width: canvas.canvas_width,
        site_canvas_height: canvas.canvas_height,
        isMapUpdated: true,
        last_updated_timestamp: updatedAt,
      });
      return { pointer, site_canvas_width: canvas.canvas_width, site_canvas_height: canvas.canvas_height };
    },
    removeSitePlan: async (campusId) => {
      const campus = findCampus(campusId);
      sitePlans.delete(campusId);
      campus.site_plan_image_url = '';
    },
    /** Mirrors dbService.saveSiteScale in memory. */
    saveSiteScale: async (campusId, unitsPerMeter) => {
      if (!Number.isFinite(unitsPerMeter) || unitsPerMeter < MIN_UNITS_PER_METER || unitsPerMeter > MAX_UNITS_PER_METER) {
        throw new RangeError(`units_per_meter must be between ${MIN_UNITS_PER_METER} and ${MAX_UNITS_PER_METER}.`);
      }
      const campus = findCampus(campusId);
      const oldScale = campus.site_units_per_meter > 0 ? campus.site_units_per_meter : 10;
      const result = rescaleTopology(campus.site_topology ?? { nodes: [], edges: [] }, oldScale, unitsPerMeter);
      if (campus.site_topology) campus.site_topology = result.topology;
      campus.site_units_per_meter = unitsPerMeter;
      return { unitsPerMeter, rescaled: result.rescaled, kept: result.kept };
    },
    /** Restores the bundled sample building (mirrors the live seed). */
    seedSampleData: async () => {
      plans.clear();
      sitePlans.clear();
      const fresh = clone(mockMapData);
      store.buildings = fresh.buildings;
      store.floors = fresh.floors;
      return { buildings: fresh.buildings.length, floors: fresh.floors.length };
    },
  };
};

let demoRepository = null;

/** Shared demo repository so changes survive navigation within the session. */
export const getDemoAdminRepository = () => {
  if (!demoRepository) demoRepository = createDemoAdminRepository();
  return demoRepository;
};

/** Discards demo changes (used on demo logout and in tests). */
export const resetDemoAdminRepository = () => {
  demoRepository = null;
};

/* ------------------------------------------------------------------------- */
/* Read models for the dashboard                                              */
/* ------------------------------------------------------------------------- */

/** Aggregate counts for a building. */
export const summarizeBuilding = (building, floors) => {
  const nodes = floors.flatMap((floor) => floor.graph_topology?.nodes ?? []);
  const edges = floors.flatMap((floor) => floor.graph_topology?.edges ?? []);
  const elevators = listElevators(floors);
  return {
    buildingName: building?.building_name ?? building?.building_id ?? '',
    floorCount: floors.length,
    totalNodes: nodes.length,
    totalEdges: edges.length,
    destinations: nodes.filter((node) => ['room', 'restroom', 'entrance'].includes(node.type)).length,
    elevatorCount: elevators.length,
    elevatorsOutOfService: elevators.filter((elevator) => elevator.outOfService).length,
    closedPassages: edges.filter((edge) => edge.out_of_service === true).length,
    lastUpdated: building?.last_updated_timestamp ?? null,
  };
};

/**
 * Elevators grouped by shaft (transition_id), each listing the floors it
 * serves. An elevator counts as out of service if any of its nodes is.
 */
export function listElevators(floors) {
  const groups = new Map();
  floors.forEach((floor) => {
    (floor.graph_topology?.nodes ?? [])
      .filter((node) => node.type === 'elevator')
      .forEach((node) => {
        const key = node.transition_id ?? node.id;
        if (!groups.has(key)) {
          groups.set(key, { key, name: node.name ?? key, floors: [], outOfService: false });
        }
        const group = groups.get(key);
        group.floors.push(floor.floor_number);
        group.outOfService = group.outOfService || node.out_of_service === true;
      });
  });
  return [...groups.values()]
    .map((group) => ({ ...group, floors: group.floors.sort((a, b) => a - b) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A floor's edges with human-readable endpoint names, for closure toggles. */
export const listFloorEdges = (floor) => {
  const nodes = floor?.graph_topology?.nodes ?? [];
  const nameOf = new Map(nodes.map((node) => [node.id, node.name ?? node.id]));
  return (floor?.graph_topology?.edges ?? []).map((edge) => ({
    key: `${edge.source}->${edge.target}`,
    source: edge.source,
    target: edge.target,
    label: `${nameOf.get(edge.source) ?? edge.source} ↔ ${nameOf.get(edge.target) ?? edge.target}`,
    type: edge.type ?? 'corridor',
    isAccessible: edge.is_accessible !== false,
    outOfService: edge.out_of_service === true,
  }));
};

/** Locale-formatted timestamp, or a fallback for missing/invalid values. */
export const formatTimestamp = (value, fallback = 'Never') => {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
