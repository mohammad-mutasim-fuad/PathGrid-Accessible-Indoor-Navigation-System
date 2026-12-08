import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpDown, CircleAlert, LoaderCircle, RefreshCw } from 'lucide-react';
import AppHeader from '../components/AppHeader';
import MapCanvas from '../components/MapCanvas';
import FloorPicker from '../components/FloorPicker';
import BuildingPicker from '../components/BuildingPicker';
import RoomSelector from '../components/RoomSelector';
import NavigationMode from '../components/NavigationMode';
import SkipLink from '../components/SkipLink';
import { trackUsage } from '../services/usageClient';
import { applyDisplayPreferences, loadPreferences, savePreferences } from '../services/preferences';
import { ROUTE_PANEL_ID } from '../components/RoomSelector';
import QrScanner from '../components/QrScanner';
import ReportProblemDialog from '../components/ReportProblemDialog';
import OfflineSaveCard from '../components/OfflineSaveCard';
import useOnlineStatus from '../hooks/useOnlineStatus';
import { parseScannedCode, resolveScannedStart, SCAN_MESSAGES } from '../services/qrScan';
import { buildNavigationSteps, stepSegments } from '../services/navigationSteps';
import { buildVisitorNotices } from '../services/closures';
import { findNearest, findShortestPath } from '../services/aStarEngine';
import {
  getFloorPlan, getSavedHomeBuildingId, getTimetable, listBuildings, loadBuildingGraph, loadCampusForBuilding,
  subscribeToMapUpdates,
} from '../services/dbService';
import { campusNodeId, createCampusSite } from '../services/campusGraph';
import { SITE_ID } from '../services/campusService';
import useFloorPlanSource from '../hooks/useFloorPlanSource';
import {
  buildMapUrl,
  describeRouteFailure,
  getCanvasSize,
  getFloorGraph,
  getNextRouteLevel,
  getRouteFloors,
  getRouteLevels,
  getSelectableLocations,
  indexNodes,
  parseQrParams,
  routeSignature,
  withQrStartLocation,
} from '../services/routeUtils';

const TOAST_DURATION_MS = 6000;

/** App base path (CRA PUBLIC_URL may be empty, a path or an absolute URL). */
const basePath = () => new URL(process.env.PUBLIC_URL || '/', window.location.origin).pathname;

/** "Nearest …" shortcuts: node types they look for, and how to name them. */
const NEAREST = [
  { id: 'restroom', label: 'Nearest restroom', types: ['restroom'], noun: 'restroom' },
  { id: 'exit', label: 'Nearest exit', types: ['entrance'], noun: 'exit' },
];

const resolveBuildingId = async (requestedId) => {
  if (requestedId) return requestedId;
  let buildings = [];
  try {
    buildings = await listBuildings();
  } catch (error) {
    // Offline with nothing cached: open the map the visitor saved, if any.
    const savedId = await getSavedHomeBuildingId();
    if (savedId) return savedId;
    throw error;
  }
  if (buildings.length > 0) return buildings[0].building_id;
  const savedId = await getSavedHomeBuildingId();
  if (savedId) return savedId;
  throw new Error('No buildings are available yet.');
};

/**
 * The requested building plus, when it belongs to a routable campus, the
 * whole campus (step 7), fetched side by side so the network round trips
 * overlap. Campus problems never block the building's map.
 */
const loadSite = async (buildingId) => {
  const campusLoad = Promise.resolve().then(() => loadCampusForBuilding(buildingId)).catch((error) => {
    // eslint-disable-next-line no-console
    console.warn('[PathGrid] Campus could not be loaded; showing the building only.', error);
    return null;
  });
  const [data, campus] = await Promise.all([loadBuildingGraph(buildingId), campusLoad]);
  let site = null;
  try {
    if (campus) site = createCampusSite(campus);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[PathGrid] Campus could not be loaded; showing the building only.', error);
  }
  return { data, site };
};

/**
 * Public, login-free navigation screen: map + floor picker + route planner.
 */
export default function NavigationPage() {
  const [searchParams] = useSearchParams();
  const qr = useMemo(() => parseQrParams(searchParams), [searchParams]);

  const [loadState, setLoadState] = useState({ status: 'loading', error: '' });
  const [buildingData, setBuildingData] = useState(null);
  // Campus mode (step 7): { campus, buildings: Map, graph } or null.
  const [site, setSite] = useState(null);
  const [homeBuildingId, setHomeBuildingId] = useState(null);
  const [activeBuildingId, setActiveBuildingId] = useState(null);
  const [activeFloor, setActiveFloor] = useState(null);
  const [startNodeId, setStartNodeId] = useState(null);
  const [targetNodeId, setTargetNodeId] = useState(null);
  const [isWheelchairMode, setIsWheelchairMode] = useState(false);
  // Route options besides wheelchair mode, and display options (kept on the device).
  const [preferences, setPreferences] = useState(loadPreferences);
  const handlePreferencesChange = useCallback((patch) => setPreferences((current) => ({ ...current, ...patch })), []);
  useEffect(() => {
    savePreferences(preferences);
    applyDisplayPreferences(preferences);
  }, [preferences]);
  const { avoidStairs, fewerTurns } = preferences;
  const [routeRequest, setRouteRequest] = useState(null);
  const [toast, setToast] = useState('');
  // Turn-by-turn navigation: index of the current step, or null when not navigating.
  const [navIndex, setNavIndex] = useState(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // Timetables of the buildings on the map, for course-code search.
  const [timetables, setTimetables] = useState([]);
  const [reloadKey, setReloadKey] = useState(0);
  const isOnline = useOnlineStatus();

  const facilityUpdateRef = useRef(false);
  // Destination links (?to=): applied once; route automatically when a start is known.
  const appliedLinkTargetRef = useRef(false);
  const autoRouteRef = useRef(false);
  const lastSignatureRef = useRef('');

  /* ---------------------------- data loading ---------------------------- */

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => {};

    const load = async () => {
      setLoadState({ status: 'loading', error: '' });
      try {
        const buildingId = await resolveBuildingId(qr.buildingId);
        // Load the campus too before showing anything, so a QR start is
        // resolved against the final (campus) node ids.
        const { data, site: loadedSite } = await loadSite(buildingId);
        if (cancelled) return;

        setBuildingData(data);
        setSite(loadedSite);
        setHomeBuildingId(buildingId);
        setActiveBuildingId((current) => (loadedSite?.buildings.has(current) ? current : buildingId));
        const floorNumbers = data.floors.map((floor) => floor.floor_number);
        let initialFloor = floorNumbers[0] ?? null;
        if (floorNumbers.includes(qr.floor)) initialFloor = qr.floor;
        else if (floorNumbers.includes(data.building.default_floor)) initialFloor = data.building.default_floor;
        setActiveFloor((current) => (floorNumbers.includes(current) ? current : initialFloor));
        setLoadState({ status: 'ready', error: '' });

        // PRD 5.2: refresh the graph when an admin publishes a facility change
        // in this building (or, on a campus, in any of its buildings).
        const refresh = async () => {
          try {
            const fresh = await loadSite(buildingId);
            if (cancelled) return;
            facilityUpdateRef.current = true;
            setBuildingData(fresh.data);
            setSite(fresh.site);
          } catch (error) {
            // eslint-disable-next-line no-console
            console.warn('[PathGrid] Could not refresh map after facility update.', error);
          }
        };
        const watched = loadedSite ? [...loadedSite.buildings.keys()] : [buildingId];
        const unsubscribers = watched.map((id) => subscribeToMapUpdates(id, refresh));
        unsubscribe = () => unsubscribers.forEach((stop) => stop?.());
      } catch (error) {
        if (!cancelled) setLoadState({ status: 'error', error: error.message });
      }
    };

    load();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [qr.buildingId, qr.floor, reloadKey]);

  /* ------------------------------ derived ------------------------------- */

  const campusMode = Boolean(site);
  const graph = site?.graph ?? buildingData?.graph ?? null;
  // The building shown on the map (on a campus: the one picked; else the building).
  const activeBuilding = campusMode ? site.buildings.get(activeBuildingId) ?? null : buildingData;
  const viewBuildingId = campusMode ? activeBuildingId : undefined;
  const nodeById = useMemo(() => indexNodes(graph), [graph]);
  // QR links name a node inside a building; campus graphs namespace node ids.
  const qrStartId = useMemo(() => {
    if (!qr.startNodeId) return null;
    return campusMode ? campusNodeId(qr.buildingId ?? homeBuildingId, qr.startNodeId) : qr.startNodeId;
  }, [qr.startNodeId, qr.buildingId, campusMode, homeBuildingId]);
  const linkTargetId = useMemo(() => {
    if (!qr.targetNodeId) return null;
    return campusMode ? campusNodeId(qr.buildingId ?? homeBuildingId, qr.targetNodeId) : qr.targetNodeId;
  }, [qr.targetNodeId, qr.buildingId, campusMode, homeBuildingId]);
  // A QR code may name a non-room start (elevator, stairs); keep it selectable.
  const locations = useMemo(
    () => withQrStartLocation(getSelectableLocations(graph), graph, qrStartId),
    [graph, qrStartId],
  );
  const floorNumbers = useMemo(
    () => (activeBuilding?.floors ?? []).map((floor) => floor.floor_number).sort((a, b) => a - b),
    [activeBuilding],
  );
  const floorGraph = useMemo(
    () => getFloorGraph(graph, activeFloor, viewBuildingId),
    [graph, activeFloor, viewBuildingId],
  );
  // What "Use without internet" saves and compares against.
  const offlineCurrent = useMemo(() => {
    if (!buildingData) return null;
    if (!site) return { campus: null, buildings: [buildingData.building] };
    return {
      campus: site.campus,
      buildings: [...site.buildings.values()]
        .map(({ building }) => building)
        .filter((building) => building.building_id !== SITE_ID),
    };
  }, [buildingData, site]);
  // A map opened from the saved copy switches to the live one once back online.
  const showingSavedCopy = buildingData?.source === 'offline';
  useEffect(() => {
    if (isOnline && showingSavedCopy) setReloadKey((key) => key + 1);
  }, [isOnline, showingSavedCopy]);
  const campusBuildings = useMemo(() => (campusMode
    ? [...site.buildings.values()]
      .map(({ building }) => ({ id: building.building_id, name: building.building_name ?? building.building_id }))
      .sort((a, b) => a.name.localeCompare(b.name))
    : []), [campusMode, site]);

  // A facility update may delete floors or nodes (e.g. an admin deleted a
  // floor): move off a vanished floor and drop selections that no longer exist.
  useEffect(() => {
    if (campusMode && !site.buildings.has(activeBuildingId)) {
      setActiveBuildingId(homeBuildingId);
      return;
    }
    if (!activeBuilding || floorNumbers.length === 0) return;
    if (activeFloor === null || !floorNumbers.includes(activeFloor)) {
      const defaultFloor = activeBuilding.building?.default_floor;
      setActiveFloor(floorNumbers.includes(defaultFloor) ? defaultFloor : floorNumbers[0]);
    }
    const exists = (id) => !id || nodeById.has(id);
    if (!exists(startNodeId)) setStartNodeId(null);
    if (!exists(targetNodeId)) setTargetNodeId(null);
    setRouteRequest((current) => (current && (!nodeById.has(current.start) || !nodeById.has(current.target))
      ? null
      : current));
  }, [campusMode, site, activeBuildingId, homeBuildingId, activeBuilding, floorNumbers, activeFloor, nodeById, startNodeId, targetNodeId]);
  const canvasSize = useMemo(
    () => getCanvasSize(
      activeBuilding?.building,
      (graph?.nodes ?? []).filter((node) => !campusMode || node.building_id === activeBuildingId),
    ),
    [activeBuilding, graph, campusMode, activeBuildingId],
  );
  // Uploaded plans are stored in Firestore; the floor holds a pointer to them.
  const floorPlan = useFloorPlanSource(
    activeBuilding?.floors.find((floor) => floor.floor_number === activeFloor)?.floor_plan_image_url ?? '',
    getFloorPlan,
  );

  // The route is recomputed whenever the request or the graph changes, so a
  // facility update or a wheelchair toggle re-routes automatically.
  const routeResult = useMemo(() => {
    if (!routeRequest || !graph) return null;
    return findShortestPath(graph, routeRequest.start, routeRequest.target, {
      wheelchair: routeRequest.wheelchair, avoidStairs, fewerTurns,
    });
  }, [routeRequest, graph, avoidStairs, fewerTurns]);

  // "Find my class": load the timetables once the buildings are known.
  const timetableKey = campusMode
    ? [...site.buildings.keys()].filter((id) => id !== SITE_ID).sort().join('|')
    : homeBuildingId ?? '';
  useEffect(() => {
    if (!timetableKey) return undefined;
    let cancelled = false;
    Promise.all(timetableKey.split('|').map(async (buildingId) => ({ buildingId, entries: await getTimetable(buildingId) })))
      .then((loaded) => {
        if (!cancelled) setTimetables(loaded.filter((t) => t.entries.length > 0));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [timetableKey]);
  const toLocationId = useCallback(
    (buildingId, nodeId) => (campusMode ? campusNodeId(buildingId, nodeId) : nodeId),
    [campusMode],
  );

  // Temporary closures and notices of the building (or every campus building).
  const notices = useMemo(() => buildVisitorNotices(campusMode
    ? [...site.buildings.values()].filter(({ building }) => building.building_id !== SITE_ID)
    : (buildingData ? [buildingData] : [])), [campusMode, site, buildingData]);
  const destinationNotices = useMemo(() => {
    const target = targetNodeId ? nodeById.get(targetNodeId) : null;
    if (!target) return [];
    const localId = target.local_id ?? target.id;
    const buildingOf = target.building_id ?? homeBuildingId;
    return notices.filter((notice) => notice.place === localId && (!campusMode || notice.buildingId === buildingOf));
  }, [notices, targetNodeId, nodeById, homeBuildingId, campusMode]);

  const route = routeResult?.found ? routeResult : null;
  const navSteps = useMemo(() => buildNavigationSteps(route), [route]);
  const navigating = navIndex !== null && navSteps.length > 0;
  const navStep = navigating ? navSteps[Math.min(navIndex, navSteps.length - 1)] : null;
  const navSegments = useMemo(
    () => (navStep ? stepSegments(navStep, route?.path, { floor: activeFloor, buildingId: viewBuildingId }) : []),
    [navStep, route, activeFloor, viewBuildingId],
  );
  const navFocus = navStep && navStep.floor === activeFloor && (!campusMode || navStep.buildingId === activeBuildingId)
    ? navStep.focus
    : null;
  const routeFloors = useMemo(() => getRouteFloors(route?.path, viewBuildingId), [route, viewBuildingId]);
  const routeLevels = useMemo(() => getRouteLevels(route?.path), [route]);
  const routeBuildingIds = useMemo(
    () => [...new Set(routeLevels.map((level) => level.buildingId).filter(Boolean))],
    [routeLevels],
  );
  const nextLevel = route ? getNextRouteLevel(route.path, campusMode ? activeBuildingId : null, activeFloor) : null;
  let nextLevelLabel = null;
  if (nextLevel?.buildingId === SITE_ID) nextLevelLabel = 'Continue outside';
  else if (nextLevel?.buildingId && nextLevel.buildingId !== activeBuildingId) {
    nextLevelLabel = `Continue in ${nextLevel.buildingName ?? nextLevel.buildingId}, Floor ${nextLevel.floor}`;
  } else if (nextLevel) nextLevelLabel = `Switch to Floor ${nextLevel.floor}`;
  const viewingSite = campusMode && activeBuildingId === SITE_ID;
  const routeError = routeResult && !routeResult.found
    ? describeRouteFailure(routeResult, {
      isWheelchairMode: routeRequest.wheelchair,
      startNode: nodeById.get(routeRequest.start),
      targetNode: nodeById.get(routeRequest.target),
    })
    : '';

  // Navigation follows the steps: show each step's building and floor. A
  // re-route (facility change, wheelchair toggle) keeps the step in range;
  // losing the route ends navigation.
  useEffect(() => {
    if (navIndex === null) return;
    if (navSteps.length === 0) {
      setNavIndex(null);
      return;
    }
    if (navIndex > navSteps.length - 1) {
      setNavIndex(navSteps.length - 1);
      return;
    }
    const step = navSteps[navIndex];
    if (campusMode && step.buildingId) setActiveBuildingId(step.buildingId);
    if (Number.isFinite(step.floor)) setActiveFloor(step.floor);
  }, [navIndex, navSteps, campusMode]);

  /* Anonymous usage numbers (services/usage.js): counts only, nothing about the visitor. */

  // A place as counted: its real building (not the campus site) and its id there.
  const usagePlace = useCallback((nodeId) => {
    const node = nodeById.get(nodeId);
    const buildingId = node?.building_id && node.building_id !== SITE_ID ? node.building_id : homeBuildingId;
    return { buildingId, key: node?.local_id ?? nodeId ?? '' };
  }, [nodeById, homeBuildingId]);

  useEffect(() => {
    if (!routeRequest || !routeResult) return;
    const from = usagePlace(routeRequest.start);
    const to = usagePlace(routeRequest.target);
    trackUsage(from.buildingId, routeResult.found ? 'route' : 'route_failed', `${from.key}>${to.key}`);
  }, [routeResult, routeRequest, usagePlace]);

  // Opened from a "You are here" sign.
  useEffect(() => {
    if (!qrStartId || !nodeById.has(qrStartId)) return;
    const sign = usagePlace(qrStartId);
    trackUsage(sign.buildingId, 'qr_scan', sign.key);
  }, [qrStartId, nodeById, usagePlace]);

  const handleSearchResult = useCallback((term, found) => {
    const shown = campusMode ? activeBuilding?.building?.building_id : null;
    trackUsage(shown && shown !== SITE_ID ? shown : homeBuildingId, found ? 'search' : 'search_empty', term);
  }, [campusMode, activeBuilding, homeBuildingId]);

  // Toast when a facility change altered the active route.
  useEffect(() => {
    const signature = routeSignature(routeResult);
    if (facilityUpdateRef.current) {
      facilityUpdateRef.current = false;
      if (routeRequest && signature !== lastSignatureRef.current) {
        setToast('Route updated due to facility change.');
      }
    }
    lastSignatureRef.current = signature;
  }, [routeResult, routeRequest]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  // Destination link (?to=): pick the destination once the places are known.
  useEffect(() => {
    if (appliedLinkTargetRef.current || !linkTargetId || locations.length === 0) return;
    appliedLinkTargetRef.current = true;
    if (nodeById.has(linkTargetId)) {
      setTargetNodeId(linkTargetId);
      autoRouteRef.current = true;
    } else {
      setToast('The destination in this link was not found. Please choose one.');
    }
  }, [linkTargetId, locations, nodeById]);

  // With a destination from a link and a start (e.g. from a QR code), show the route straight away.
  useEffect(() => {
    if (!autoRouteRef.current || !startNodeId || !targetNodeId || startNodeId === targetNodeId) return;
    autoRouteRef.current = false;
    setRouteRequest({ start: startNodeId, target: targetNodeId, wheelchair: isWheelchairMode });
  }, [startNodeId, targetNodeId, isWheelchairMode]);

  // Link that opens the map with the chosen destination ("Share directions").
  const shareUrl = useMemo(() => {
    const node = targetNodeId ? nodeById.get(targetNodeId) : null;
    if (!node) return null;
    return buildMapUrl({
      origin: window.location.origin,
      basePath: basePath(),
      buildingId: node.building_id ?? homeBuildingId,
      to: node.local_id ?? node.id,
    });
  }, [targetNodeId, nodeById, homeBuildingId]);

  /* ------------------------------ handlers ------------------------------ */

  /** Shows the floor (and, on a campus, the building) a node is on. */
  const focusNodeFloor = useCallback((nodeId) => {
    const node = nodeById.get(nodeId);
    if (!node) return;
    if (node.building_id) setActiveBuildingId(node.building_id);
    setActiveFloor(node.floor);
  }, [nodeById]);

  const handleStartChange = useCallback((nodeId) => {
    setStartNodeId(nodeId);
    setRouteRequest(null);
    if (nodeId) focusNodeFloor(nodeId);
  }, [focusNodeFloor]);

  const handleTargetChange = useCallback((nodeId) => {
    setTargetNodeId(nodeId);
    setRouteRequest(null);
  }, []);

  const handleSwap = useCallback(() => {
    setStartNodeId(targetNodeId);
    setTargetNodeId(startNodeId);
    setRouteRequest(null);
    if (targetNodeId) focusNodeFloor(targetNodeId);
  }, [startNodeId, targetNodeId, focusNodeFloor]);

  const handleFindRoute = useCallback(() => {
    if (!startNodeId || !targetNodeId) return;
    setRouteRequest({ start: startNodeId, target: targetNodeId, wheelchair: isWheelchairMode });
    focusNodeFloor(startNodeId);
  }, [startNodeId, targetNodeId, isWheelchairMode, focusNodeFloor]);

  const handleWheelchairModeChange = useCallback((value) => {
    setIsWheelchairMode(value);
    setRouteRequest((current) => (current ? { ...current, wheelchair: value } : current));
  }, []);

  const quickActions = useMemo(() => NEAREST.map((kind) => ({
    id: kind.id,
    label: kind.label,
    onSelect: () => {
      const candidates = (graph?.nodes ?? [])
        .filter((node) => kind.types.includes(node.type) && node.hidden !== true)
        .map((node) => node.id);
      const nearest = findNearest(graph, startNodeId, candidates, { wheelchair: isWheelchairMode, avoidStairs, fewerTurns });
      if (!nearest) {
        setToast(`No ${kind.noun} can be reached${isWheelchairMode ? ' step-free' : ''} from here.`);
        return;
      }
      setTargetNodeId(nearest.targetNodeId);
      setRouteRequest({ start: startNodeId, target: nearest.targetNodeId, wheelchair: isWheelchairMode });
    },
  })), [graph, startNodeId, isWheelchairMode, avoidStairs, fewerTurns]);

  const handleStartNavigation = useCallback(() => {
    setNavIndex(0);
    const target = usagePlace(routeRequest?.target);
    trackUsage(target.buildingId, 'navigation', target.key);
  }, [usagePlace, routeRequest]);

  /**
   * A code scanned from a "you are here" sign: start from there and, with a
   * destination chosen, re-route (navigation restarts on the new route).
   * Returns a message for the scanner when the code cannot be used.
   */
  const handleScannedCode = useCallback((text) => {
    const parsed = parseScannedCode(text, { origin: window.location.origin });
    if (!parsed.ok) return SCAN_MESSAGES[parsed.reason];
    const resolved = resolveScannedStart(parsed, {
      homeBuildingId,
      siteBuildingIds: campusMode ? new Set(site.buildings.keys()) : null,
      nodeById,
      toGraphId: campusNodeId,
    });
    if (resolved.action === 'error') return SCAN_MESSAGES[resolved.reason];
    if (resolved.action === 'open') {
      // A sign in another building: open that building's map.
      window.location.assign(resolved.url);
      return null;
    }
    const here = nodeById.get(resolved.nodeId);
    const name = here?.name ?? 'the scanned place';
    const scanned = usagePlace(resolved.nodeId);
    trackUsage(scanned.buildingId, 'qr_scan', scanned.key);
    setScannerOpen(false);
    setStartNodeId(resolved.nodeId);
    focusNodeFloor(resolved.nodeId);
    if (targetNodeId && targetNodeId === resolved.nodeId) {
      setRouteRequest(null);
      setNavIndex(null);
      setToast(`You are at ${name}, your destination.`);
    } else if (targetNodeId) {
      setRouteRequest({ start: resolved.nodeId, target: targetNodeId, wheelchair: isWheelchairMode });
      setNavIndex((current) => (current === null ? null : 0));
      setToast(`You are at ${name}. Route recalculated from here.`);
    } else {
      setRouteRequest(null);
      setToast(`You are at ${name}. Now choose your destination.`);
    }
    return null;
  }, [homeBuildingId, campusMode, site, nodeById, targetNodeId, isWheelchairMode, focusNodeFloor, usagePlace]);
  // Ending navigation puts focus back on "Start navigation" (the panel it came from).
  const [focusStartNavigation, setFocusStartNavigation] = useState(false);
  const handleExitNavigation = useCallback(() => {
    setNavIndex(null);
    setFocusStartNavigation(true);
  }, []);

  const handleStepSelect = useCallback((step) => {
    focusNodeFloor(step.maneuver === 'change-floor' ? step.toNodeId : step.fromNodeId);
  }, [focusNodeFloor]);

  /* ------------------------------- render ------------------------------- */

  return (
    <div className="flex h-dvh flex-col bg-slate-100">
      <SkipLink targetId={ROUTE_PANEL_ID}>Skip to route planner</SkipLink>
      <AppHeader
        isPageTitle
        onReport={buildingData ? () => setReportOpen(true) : undefined}
        subtitle={campusMode
          ? `${site.campus.campus_name} · ${activeBuilding?.building.building_name ?? ''}`
          : buildingData?.building.building_name ?? ''}
        isDemoData={buildingData?.source === 'mock'}
      />

      <main className="relative flex flex-1 overflow-hidden">
        {loadState.status === 'loading' && !buildingData && (
          <div role="status" className="flex flex-1 items-center justify-center gap-2 text-slate-700">
            <LoaderCircle aria-hidden="true" className="h-6 w-6 animate-spin" />
            Loading map…
          </div>
        )}

        {loadState.status === 'error' && (
          <div role="alert" className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <CircleAlert aria-hidden="true" className="h-10 w-10 text-red-700" />
            <p className="text-lg font-semibold text-slate-900">The map could not be loaded.</p>
            <p className="text-slate-700">{loadState.error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="flex h-12 items-center gap-2 rounded-xl bg-blue-700 px-5 font-bold text-white hover:bg-blue-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-900"
            >
              <RefreshCw aria-hidden="true" className="h-5 w-5" />
              Try again
            </button>
            {qr.buildingId && (
              <Link
                to="/"
                className="flex h-12 items-center rounded-xl px-4 font-semibold text-blue-800 underline hover:bg-blue-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-900"
              >
                Open the default map
              </Link>
            )}
          </div>
        )}

        {!campusMode && buildingData && buildingData.floors.length === 0 && loadState.status !== 'error' && (
          <div role="status" className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-lg font-semibold text-slate-900">
              {`${buildingData.building.building_name ?? 'This building'} has no floor maps yet.`}
            </p>
            <p className="text-slate-700">Please check back soon, or ask facility staff for directions.</p>
          </div>
        )}

        {buildingData && loadState.status !== 'error'
          && (campusMode || (buildingData.floors.length > 0 && activeFloor !== null)) && (
          <>
            {navigating ? (
              <NavigationMode
                steps={navSteps}
                index={navStep.index}
                onIndexChange={setNavIndex}
                onExit={handleExitNavigation}
                destinationName={nodeById.get(routeRequest?.target)?.name ?? 'your destination'}
                wheelchair={Boolean(routeRequest?.wheelchair)}
                onScanSign={() => setScannerOpen(true)}
              />
            ) : (
              <RoomSelector
                onStartNavigation={handleStartNavigation}
                focusStartNavigation={focusStartNavigation}
                onStartNavigationFocused={() => setFocusStartNavigation(false)}
                onScanSign={() => setScannerOpen(true)}
                notices={notices}
                destinationNotices={destinationNotices}
                timetables={timetables}
                toLocationId={toLocationId}
                onSearchResult={handleSearchResult}
                qrStartNodeId={qrStartId}
                quickActions={quickActions}
                shareUrl={shareUrl}
                locations={locations}
                startNodeId={startNodeId}
                targetNodeId={targetNodeId}
                onStartChange={handleStartChange}
                onTargetChange={handleTargetChange}
                onSwap={handleSwap}
                isWheelchairMode={isWheelchairMode}
                preferences={preferences}
                onPreferencesChange={handlePreferencesChange}
                onWheelchairModeChange={handleWheelchairModeChange}
                onFindRoute={handleFindRoute}
                route={route}
                steps={navSteps}
                routeFloorCount={new Set(routeLevels
                  .filter((level) => level.buildingId !== SITE_ID)
                  .map((level) => `${level.buildingId}#${level.floor}`)).size}
                routeError={routeError}
                onStepSelect={handleStepSelect}
                footer={homeBuildingId && offlineCurrent && (
                  <OfflineSaveCard
                    buildingId={homeBuildingId}
                    placeName={site?.campus.campus_name ?? buildingData.building.building_name ?? 'this building'}
                    current={offlineCurrent}
                    source={buildingData.source}
                  />
                )}
              />
            )}

            <div className="relative min-w-0 flex-1">
              {campusMode && (
                <div className="pointer-events-none absolute left-3 top-3 z-20">
                  <BuildingPicker
                    buildings={campusBuildings}
                    activeBuildingId={activeBuildingId}
                    onBuildingChange={setActiveBuildingId}
                    routeBuildingIds={routeBuildingIds}
                  />
                </div>
              )}

              {floorNumbers.length === 0 || activeFloor === null ? (
                <div role="status" className="flex h-full items-center justify-center px-6 text-center text-slate-700">
                  {`${activeBuilding?.building.building_name ?? 'This building'} has no floor maps yet.`}
                </div>
              ) : (
                <MapCanvas
                  buildingId={viewBuildingId}
                  floor={activeFloor}
                nodes={floorGraph.nodes}
                edges={floorGraph.edges}
                routePath={route?.path ?? []}
                startNodeId={startNodeId}
                targetNodeId={targetNodeId}
                width={canvasSize.width}
                height={canvasSize.height}
                floorPlanImageUrl={floorPlan.src}
                focusPoint={navFocus}
                activeSegments={navSegments}
                />
              )}

              <FloorPicker
                floors={viewingSite ? [] : floorNumbers}
                activeFloor={activeFloor}
                onFloorChange={setActiveFloor}
                routeFloors={routeFloors}
              />

              {nextLevel && !navigating && (
                <div className={`pointer-events-none absolute inset-x-0 z-10 flex justify-center px-20 ${campusMode ? 'top-20' : 'top-3'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (nextLevel.buildingId) setActiveBuildingId(nextLevel.buildingId);
                      setActiveFloor(nextLevel.floor);
                    }}
                    className="pointer-events-auto flex min-h-12 items-center gap-2 rounded-full bg-blue-700 px-4 text-sm font-bold text-white shadow-lg hover:bg-blue-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-900"
                  >
                    <ArrowUpDown aria-hidden="true" className="h-5 w-5" />
                    {nextLevelLabel}
                  </button>
                </div>
              )}

              {toast && (
                <div className="pointer-events-none absolute inset-x-0 top-20 z-30 flex justify-center px-4">
                  <p
                    role="status"
                    aria-live="polite"
                    className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-xl"
                  >
                    <RefreshCw aria-hidden="true" className="h-4 w-4" />
                    {toast}
                  </p>
                </div>
              )}
            </div>
          </>
        )}
      </main>
      {scannerOpen && <QrScanner onResult={handleScannedCode} onClose={() => setScannerOpen(false)} />}
      {reportOpen && (
        <ReportProblemDialog
          buildingId={campusMode && activeBuildingId !== SITE_ID ? activeBuildingId : homeBuildingId}
          places={[targetNodeId, startNodeId]
            .filter((id, i, all) => id && all.indexOf(id) === i)
            .map((id) => nodeById.get(id))
            .filter((node) => node && node.building_id !== SITE_ID)
            .map((node) => ({
              id: node.local_id ?? node.id, name: node.name ?? node.id, floor: node.floor, buildingId: node.building_id ?? homeBuildingId,
            }))}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
