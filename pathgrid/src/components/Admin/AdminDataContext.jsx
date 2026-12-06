import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useAdminAuth } from './AdminAuthContext';
import {
  getDemoAdminRepository, liveAdminRepository, resolveBuildingId, withTimeout,
} from '../../services/adminService';

const AdminDataContext = createContext(null);

/** Upper bound for one load so the UI can never sit on "Loading…" forever. */
export const ADMIN_LOAD_TIMEOUT_MS = 20000;

/**
 * Loads the selected building and its floors for the admin pages and exposes
 * write actions that refresh the data afterwards. Uses the in-memory demo
 * repository for demo sessions and Firestore otherwise.
 *
 * Every load ends in exactly one of: 'ready', 'empty' or 'error'.
 */
export function AdminDataProvider({ children }) {
  const { isDemo } = useAdminAuth();
  const repository = useMemo(
    () => (isDemo ? getDemoAdminRepository() : liveAdminRepository),
    [isDemo],
  );

  const [buildings, setBuildings] = useState([]);
  const [requestedBuildingId, setRequestedBuildingId] = useState(null);
  const [buildingId, setBuildingId] = useState(null);
  const [data, setData] = useState({ building: null, floors: [] });
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const mountedRef = useRef(true);
  // When true, the next load skips the 'loading' state so the current page
  // (e.g. Settings after seeding) stays mounted and keeps its messages.
  const silentReloadRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // One sequential load: building list -> pick a building -> its floors.
  useEffect(() => {
    let cancelled = false;
    if (silentReloadRef.current) {
      silentReloadRef.current = false;
    } else {
      setStatus('loading');
    }
    setError('');

    (async () => {
      const list = await withTimeout(
        repository.listBuildings(),
        ADMIN_LOAD_TIMEOUT_MS,
        'Loading the building list timed out.',
      );
      if (cancelled) return;
      setBuildings(list);

      const selectedId = resolveBuildingId(list, requestedBuildingId);
      if (!selectedId) {
        setBuildingId(null);
        setData({ building: null, floors: [] });
        setStatus('empty');
        return;
      }

      const result = await withTimeout(
        repository.loadBuilding(selectedId),
        ADMIN_LOAD_TIMEOUT_MS,
        `Loading building "${selectedId}" timed out.`,
      );
      if (cancelled) return;
      setBuildingId(selectedId);
      setData(result);
      setStatus('ready');
    })().catch((err) => {
      if (cancelled) return;
      setError(err?.message || 'Unknown error.');
      setStatus('error');
    });

    return () => { cancelled = true; };
  }, [repository, requestedBuildingId, reloadKey]);

  /** Re-reads the current building after a write, without a loading flash. */
  const refresh = useCallback(async () => {
    if (!buildingId) return;
    const result = await withTimeout(
      repository.loadBuilding(buildingId),
      ADMIN_LOAD_TIMEOUT_MS,
      `Refreshing building "${buildingId}" timed out.`,
    );
    if (!mountedRef.current) return;
    setData(result);
    setError('');
    setStatus('ready');
    // eslint-disable-next-line consistent-return
    return result;
  }, [repository, buildingId]);

  const setElevatorOutOfService = useCallback(async (elevatorKey, outOfService) => {
    const updated = await repository.setElevatorOutOfService(buildingId, elevatorKey, outOfService);
    await refresh();
    return updated;
  }, [repository, buildingId, refresh]);

  const setEdgeOutOfService = useCallback(async (floorNumber, sourceId, targetId, outOfService) => {
    await repository.setEdgeOutOfService(buildingId, floorNumber, sourceId, targetId, outOfService);
    await refresh();
  }, [repository, buildingId, refresh]);

  /** `options.linkedNodeUpdates` saves cross-floor link changes atomically with this floor. */
  const saveFloorTopology = useCallback(async (floorNumber, topology, options = {}) => {
    await repository.saveFloorTopology(buildingId, floorNumber, topology, options);
    await refresh();
  }, [repository, buildingId, refresh]);

  /**
   * Deletes a floor, reloads the building and resolves to
   * { deletedFloor, remainingFloors, nextActiveFloor, floors } where `floors`
   * is the freshly loaded list (so callers never use stale floor data).
   */
  const deleteFloor = useCallback(async (floorNumber) => {
    const result = await repository.deleteFloor(buildingId, floorNumber);
    const fresh = await refresh();
    return { ...result, floors: fresh?.floors ?? [] };
  }, [repository, buildingId, refresh]);

  /** Reads a stored floor plan by document id (from the current data source). */
  const getFloorPlan = useCallback((docId, collection) => repository.getFloorPlan(docId, collection), [repository]);

  /** Stores a prepared floor plan for `floorNumber`, then reloads the building. */
  const uploadFloorPlan = useCallback(async (floorNumber, plan) => {
    const result = await repository.saveFloorPlan(buildingId, floorNumber, plan);
    await refresh();
    return result;
  }, [repository, buildingId, refresh]);

  const removeFloorPlan = useCallback(async (floorNumber) => {
    await repository.removeFloorPlan(buildingId, floorNumber);
    await refresh();
  }, [repository, buildingId, refresh]);

  /** Sets the building scale and re-weights distances; resolves to { unitsPerMeter, rescaled, kept }. */
  const setBuildingScale = useCallback(async (unitsPerMeter) => {
    const result = await repository.saveBuildingScale(buildingId, unitsPerMeter);
    await refresh();
    return result;
  }, [repository, buildingId, refresh]);

  /** Saves the floor-change costs ({ elevator, stairs }), then reloads the building. */
  const saveTransitionWeights = useCallback(async (weights) => {
    await repository.saveTransitionWeights(buildingId, weights);
    await refresh();
  }, [repository, buildingId, refresh]);

  /* Campuses (step 6): pages load what they need; nothing here is cached. */
  const listCampuses = useCallback(() => repository.listCampuses(), [repository]);
  const saveCampus = useCallback((campus) => repository.saveCampus(campus), [repository]);
  const deleteCampus = useCallback((campusId) => repository.deleteCampus(campusId), [repository]);
  const saveSitePlan = useCallback((campusId, plan) => repository.saveSitePlan(campusId, plan), [repository]);
  const removeSitePlan = useCallback((campusId) => repository.removeSitePlan(campusId), [repository]);
  const saveSiteScale = useCallback((campusId, upm) => repository.saveSiteScale(campusId, upm), [repository]);
  /** Loads any building's { building, floors } (e.g. the other buildings of a campus). */
  const loadBuilding = useCallback((id) => repository.loadBuilding(id), [repository]);

  /** Creates the next floor, reloads the building and resolves to the new floor number. */
  const addFloor = useCallback(async () => {
    const floorNumber = await repository.addFloor(buildingId);
    await refresh();
    return floorNumber;
  }, [repository, buildingId, refresh]);

  /** Re-runs the full load (always, even if the selected building is unchanged). */
  const retry = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  /**
   * Writes the bundled sample building and its floors, then reloads quietly
   * (no loading screen), so an 'empty' Settings page moves straight to 'ready'.
   */
  const seedSampleData = useCallback(async () => {
    const result = await repository.seedSampleData();
    silentReloadRef.current = true;
    setReloadKey((key) => key + 1);
    return result;
  }, [repository]);

  /** Reloads the building list and the selected building without a loading screen. */
  const reloadQuietly = useCallback((selectId) => {
    if (selectId !== undefined) setRequestedBuildingId(selectId);
    silentReloadRef.current = true;
    setReloadKey((key) => key + 1);
  }, []);

  /** Creates a building with empty floors and switches to it. Resolves to { building_id, floors }. */
  const createBuilding = useCallback(async (input) => {
    const result = await repository.createBuilding(input);
    reloadQuietly(result.building_id);
    return result;
  }, [repository, reloadQuietly]);

  /** Renames a building / changes its default floor. */
  const updateBuildingDetails = useCallback(async (id, changes) => {
    await repository.updateBuildingDetails(id, changes);
    reloadQuietly();
  }, [repository, reloadQuietly]);

  /** Deletes a building (floors, plans, campus links); selects another one if it was open. */
  const deleteBuilding = useCallback(async (id) => {
    const result = await repository.deleteBuilding(id);
    reloadQuietly(id === buildingId ? null : undefined);
    return result;
  }, [repository, reloadQuietly, buildingId]);

  const value = useMemo(() => ({
    mode: repository.mode,
    buildings,
    buildingId,
    selectBuilding: setRequestedBuildingId,
    building: data.building,
    floors: data.floors,
    status,
    error,
    refresh,
    retry,
    setElevatorOutOfService,
    setEdgeOutOfService,
    saveFloorTopology,
    seedSampleData,
    createBuilding,
    updateBuildingDetails,
    deleteBuilding,
    addFloor,
    deleteFloor,
    getFloorPlan,
    uploadFloorPlan,
    removeFloorPlan,
    setBuildingScale,
    saveTransitionWeights,
    listCampuses,
    saveCampus,
    deleteCampus,
    loadBuilding,
    saveSitePlan,
    removeSitePlan,
    saveSiteScale,
  }), [
    repository.mode, buildings, buildingId, data, status, error, refresh, retry,
    setElevatorOutOfService, setEdgeOutOfService, saveFloorTopology, seedSampleData, addFloor, deleteFloor,
    createBuilding, updateBuildingDetails, deleteBuilding,
    getFloorPlan, uploadFloorPlan, removeFloorPlan, setBuildingScale, saveTransitionWeights,
    listCampuses, saveCampus, deleteCampus, loadBuilding, saveSitePlan, removeSitePlan, saveSiteScale,
  ]);

  return <AdminDataContext.Provider value={value}>{children}</AdminDataContext.Provider>;
}

export const useAdminData = () => {
  const context = useContext(AdminDataContext);
  if (!context) throw new Error('useAdminData must be used inside <AdminDataProvider>.');
  return context;
};
