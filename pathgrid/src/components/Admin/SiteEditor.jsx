import {
  useCallback, useEffect, useId, useMemo, useReducer, useState,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, CirclePlus, DoorOpen, LoaderCircle, MousePointer2, Move, Redo2, RotateCcw, Ruler, Save, Spline, Trash, Undo2,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import EditorCanvas from './EditorCanvas';
import FloorPlanPanel from './FloorPlanPanel';
import ScaleCalibrationPanel from './ScaleCalibrationPanel';
import ScanPanel from './ScanPanel';
import {
  BUTTON, Card, ErrorNotice, INPUT, PageHeader,
} from './AdminUi';
import useFloorPlanSource from '../../hooks/useFloorPlanSource';
import { describeFirestoreError } from '../../services/adminService';
import {
  computeEdgeWeight, connects, createNode, editorReducer, initEditorState, isMeasuredWeight, isTopologyChanged, nextNodeId,
} from '../../services/topologyEditor';
import {
  emptySiteTopology, indexBuildingNodes, isBuildingDoor, validateCampus,
} from '../../services/campusService';
import { EDITOR_MIN_CANVAS, getCanvasSize } from '../../services/routeUtils';

const DEFAULT_UNITS_PER_METER = 10;
const SITE_FLOOR = 0;
const TOOLS = [
  { id: 'select', label: 'Select', icon: MousePointer2, cursor: 'default' },
  { id: 'add', label: 'Add point', icon: CirclePlus, cursor: 'crosshair' },
  { id: 'connect', label: 'Connect', icon: Spline, cursor: 'cell' },
  { id: 'move', label: 'Move', icon: Move, cursor: 'move' },
  { id: 'measure', label: 'Measure', icon: Ruler, cursor: 'crosshair' },
];
const NEW_TYPES = [
  { id: 'corridor', label: 'Path point', name: 'Path point' },
  { id: 'entrance', label: 'Building door', name: 'Building door' },
];

const errorText = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

/** Properties of a site node: name, kind, and for doors the building entrance it leads into. */
function SiteNodePanel({
  node, topology, buildingOptions, entrancesOf, onUpdate, onDelete, onSelectEdge, onDeleteEdge,
}) {
  const ids = { name: useId(), type: useId(), building: useId(), entrance: useId() };
  const [name, setName] = useState(node.name ?? '');
  useEffect(() => setName(node.name ?? ''), [node.id, node.name]);
  const nameOf = (id) => topology.nodes.find((n) => n.id === id)?.name ?? id;
  const connections = topology.edges.filter((e) => e.source === node.id || e.target === node.id);
  const entrances = node.building_id ? entrancesOf(node.building_id) : [];

  const chooseEntrance = (nodeId) => {
    const entrance = entrances.find((e) => e.id === nodeId);
    const building = buildingOptions.find((b) => b.id === node.building_id);
    onUpdate({
      node_id: nodeId || undefined,
      ...(entrance ? { name: `${building?.name ?? node.building_id} · ${entrance.name}`, is_accessible: entrance.isAccessible } : {}),
    });
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-slate-500">ID <code className="rounded bg-slate-100 px-1 text-slate-800">{node.id}</code></p>
      <div>
        <label htmlFor={ids.name} className="mb-1 block font-medium text-slate-700">Label</label>
        <input
          id={ids.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => name !== (node.name ?? '') && onUpdate({ name })}
          onKeyDown={(event) => event.key === 'Enter' && name !== (node.name ?? '') && onUpdate({ name })}
          className={INPUT}
        />
      </div>
      <div>
        <label htmlFor={ids.type} className="mb-1 block font-medium text-slate-700">Kind</label>
        <select
          id={ids.type}
          value={node.type}
          onChange={(event) => onUpdate(event.target.value === 'corridor'
            ? { type: 'corridor', building_id: undefined, node_id: undefined }
            : { type: 'entrance' })}
          className={INPUT}
        >
          {NEW_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </div>
      {node.type === 'entrance' && (
        <section aria-label="Door target" className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="font-semibold text-slate-800">Leads into</p>
          <div>
            <label htmlFor={ids.building} className="mb-1 block text-xs font-medium text-slate-600">Building</label>
            <select
              id={ids.building}
              value={node.building_id ?? ''}
              onChange={(event) => onUpdate({ building_id: event.target.value || undefined, node_id: undefined })}
              className={INPUT}
            >
              <option value="">Choose a building…</option>
              {buildingOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={ids.entrance} className="mb-1 block text-xs font-medium text-slate-600">Entrance</label>
            <select
              id={ids.entrance}
              value={node.node_id ?? ''}
              disabled={!node.building_id}
              onChange={(event) => chooseEntrance(event.target.value)}
              className={INPUT}
            >
              <option value="">{entrances.length === 0 && node.building_id ? 'This building has no entrances yet' : 'Choose an entrance…'}</option>
              {entrances.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
            </select>
          </div>
        </section>
      )}
      <label className="flex items-center gap-2 font-medium text-slate-800">
        <input
          type="checkbox"
          checked={node.is_accessible !== false}
          onChange={(event) => onUpdate({ is_accessible: event.target.checked })}
          className="h-4 w-4 accent-blue-700"
        />
        Step-free accessible
      </label>
      <div>
        <h3 className="mb-2 font-semibold text-slate-800">{`Paths (${connections.length})`}</h3>
        {connections.length === 0 && <p className="text-slate-500">Not connected yet. Use the Connect tool.</p>}
        <ul className="space-y-1">
          {connections.map((edge) => {
            const other = edge.source === node.id ? edge.target : edge.source;
            return (
              <li key={`${edge.source}->${edge.target}`} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelectEdge(edge)}
                  className="min-h-9 flex-1 truncate rounded-md px-2 text-left text-blue-800 hover:bg-blue-50"
                >
                  {`${nameOf(other)} · ${edge.weight ?? '—'} m`}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteEdge(edge)}
                  aria-label={`Remove path to ${nameOf(other)}`}
                  className="flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"
                >
                  <Trash aria-hidden="true" className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <button type="button" onClick={onDelete} className={`${BUTTON.danger} w-full`}>
        <Trash aria-hidden="true" className="h-4 w-4" />
        Delete point
      </button>
    </div>
  );
}

function SiteEdgePanel({
  edge, topology, unitsPerMeter, onUpdate, onDelete,
}) {
  const weightId = useId();
  const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));
  const a = nodeById.get(edge.source);
  const b = nodeById.get(edge.target);
  const measured = a && b ? computeEdgeWeight(a, b, unitsPerMeter) : null;
  const [weight, setWeight] = useState(String(edge.weight ?? ''));
  useEffect(() => setWeight(String(edge.weight ?? '')), [edge.weight, edge.source, edge.target]);
  const commit = () => {
    const value = Number(weight);
    if (weight.trim() !== '' && Number.isFinite(value) && value >= 0 && value !== edge.weight) onUpdate({ weight: value });
  };
  const steps = edge.type === 'stairs';
  return (
    <div className="space-y-4 text-sm">
      <p className="font-medium text-slate-900">{`${a?.name ?? edge.source} ↔ ${b?.name ?? edge.target}`}</p>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <label htmlFor={weightId} className="mb-1 block font-medium text-slate-700">Walking distance (m)</label>
          <input
            id={weightId}
            type="number"
            min="0"
            step="any"
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === 'Enter' && commit()}
            className={INPUT}
          />
        </div>
        <button
          type="button"
          onClick={() => onUpdate({ weight: measured })}
          disabled={measured === null || measured === edge.weight}
          className={`${BUTTON.secondary} h-10`}
        >
          {`Use ${measured ?? '—'} m`}
        </button>
      </div>
      <p className="-mt-2 text-xs text-slate-500">
        {edge.weight === undefined || measured === null || isMeasuredWeight(edge.weight, measured)
          ? 'Measured from the map.'
          : `Entered by hand (the map measures ${measured} m).`}
      </p>
      <label className="flex items-center gap-2 font-medium text-slate-800">
        <input
          type="checkbox"
          checked={steps}
          onChange={(event) => onUpdate(event.target.checked
            ? { type: 'stairs', is_accessible: false }
            : { type: 'corridor', is_accessible: true })}
          className="h-4 w-4 accent-blue-700"
        />
        Has steps (not step-free)
      </label>
      <button type="button" onClick={onDelete} className={`${BUTTON.danger} w-full`}>
        <Trash aria-hidden="true" className="h-4 w-4" />
        Delete path
      </button>
    </div>
  );
}

/**
 * /admin/campus/site (roadmap step 6b): the campus outdoor site map. Upload a
 * site plan, set its scale, scan or draw outdoor paths, and place "building
 * doors" that link the paths to each building's entrance. Visitors' campus
 * routes then follow these paths, shown on the site plan.
 */
export default function SiteEditor() {
  const {
    buildings: editableBuildings, allBuildings, buildingId, mode, listCampuses, saveCampus, loadBuilding, getFloorPlan,
    saveSitePlan, removeSitePlan, saveSiteScale, canEdit,
  } = useAdminData();
  // Campus members may be edited by others: names come from every building.
  const buildings = allBuildings ?? editableBuildings;
  const [searchParams] = useSearchParams();
  const [campus, setCampus] = useState(undefined);
  const [allCampuses, setAllCampuses] = useState([]);
  const [floorsByBuilding, setFloorsByBuilding] = useState({});
  const [tool, setTool] = useState('select');
  const [newType, setNewType] = useState('corridor');
  const [selection, setSelection] = useState(null);
  const [connectSourceId, setConnectSourceId] = useState(null);
  const [measurePoints, setMeasurePoints] = useState([]);
  const [scanDraft, setScanDraft] = useState(null);
  const [showPlan, setShowPlan] = useState(true);
  const [planOpacity, setPlanOpacity] = useState(0.6);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState({ status: 'idle', message: '' });

  const savedTopology = useMemo(() => campus?.site_topology ?? emptySiteTopology(), [campus]);
  const [editor, dispatch] = useReducer(editorReducer, savedTopology, initEditorState);
  const { topology } = editor;
  const dirty = Boolean(campus) && isTopologyChanged(topology, savedTopology);
  const unitsPerMeter = campus?.site_units_per_meter ?? DEFAULT_UNITS_PER_METER;

  const reload = useCallback(async () => {
    const list = await listCampuses();
    setAllCampuses(list);
    const wanted = searchParams.get('campus');
    setCampus(list.find((c) => c.campus_id === wanted)
      ?? list.find((c) => c.building_ids.includes(buildingId))
      ?? list[0]
      ?? null);
  }, [listCampuses, searchParams, buildingId]);

  useEffect(() => {
    reload().catch((error) => {
      setCampus(null);
      setState({ status: 'error', message: `Could not load campuses. ${errorText(error)}` });
    });
  }, [reload]);

  useEffect(() => {
    dispatch({ type: 'reset', topology: savedTopology });
    setSelection(null);
    setConnectSourceId(null);
    setScanDraft(null);
  }, [savedTopology]);

  // Member buildings' floors, for the entrances a building door can lead into.
  const memberKey = campus?.building_ids?.join('|') ?? '';
  useEffect(() => {
    let cancelled = false;
    (campus?.building_ids ?? []).forEach((id) => {
      loadBuilding(id)
        .then((result) => !cancelled && setFloorsByBuilding((current) => ({ ...current, [id]: result.floors ?? [] })))
        .catch(() => !cancelled && setFloorsByBuilding((current) => ({ ...current, [id]: [] })));
    });
    return () => { cancelled = true; };
  }, [memberKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const buildingNames = useMemo(
    () => new Map(buildings.map((b) => [b.building_id, b.building_name ?? b.building_id])),
    [buildings],
  );
  const buildingOptions = (campus?.building_ids ?? []).map((id) => ({ id, name: buildingNames.get(id) ?? id }));
  const entrancesOf = useCallback((id) => (floorsByBuilding[id] ?? [])
    .flatMap((floor) => (floor.graph_topology?.nodes ?? [])
      .filter((n) => n.type === 'entrance')
      .map((n) => ({
        id: n.id, name: n.name ?? n.id, label: `${n.name ?? n.id} (Floor ${floor.floor_number})`, isAccessible: n.is_accessible !== false,
      }))), [floorsByBuilding]);
  const nodesByBuilding = useMemo(() => indexBuildingNodes(floorsByBuilding), [floorsByBuilding]);
  const validation = campus
    ? validateCampus({ ...campus, site_topology: topology }, { otherCampuses: allCampuses, nodesByBuilding, buildingNames })
    : { errors: [], warnings: [] };

  const plan = useFloorPlanSource(campus?.site_plan_image_url ?? '', getFloorPlan);
  const canvasSize = getCanvasSize(
    campus?.site_canvas_width ? { canvas_width: campus.site_canvas_width, canvas_height: campus.site_canvas_height } : null,
    topology.nodes,
    EDITOR_MIN_CANVAS,
  );
  const takenIds = useMemo(() => new Set(topology.nodes.map((n) => n.id)), [topology.nodes]);
  const selectedNode = selection?.kind === 'node' ? topology.nodes.find((n) => n.id === selection.id) ?? null : null;
  const selectedEdge = selection?.kind === 'edge'
    ? topology.edges.find((e) => connects(e, selection.source, selection.target)) ?? null
    : null;

  const clearMessage = () => setState({ status: 'idle', message: '' });
  const updateNode = (id, changes) => {
    dispatch({
      type: 'updateNode', id, changes, unitsPerMeter,
    });
    clearMessage();
  };

  const handleCanvasClick = ({
    x, y, nodeId, edge,
  }) => {
    if (tool === 'add') {
      if (nodeId) {
        setSelection({ kind: 'node', id: nodeId });
        return;
      }
      const type = NEW_TYPES.find((t) => t.id === newType);
      const id = nextNodeId(SITE_FLOOR, type.id, takenIds);
      dispatch({
        type: 'addNode',
        node: createNode({
          id, type: type.id, x, y, name: type.name,
        }),
      });
      setSelection({ kind: 'node', id });
    } else if (tool === 'connect') {
      if (!nodeId) setConnectSourceId(null);
      else if (!connectSourceId) setConnectSourceId(nodeId);
      else if (connectSourceId !== nodeId) {
        dispatch({
          type: 'addEdge', source: connectSourceId, target: nodeId, unitsPerMeter,
        });
        setConnectSourceId(nodeId);
      } else setConnectSourceId(null);
      if (nodeId) setSelection({ kind: 'node', id: nodeId });
    } else if (tool === 'move') {
      if (nodeId) setSelection({ kind: 'node', id: nodeId });
      else if (selectedNode) updateNode(selectedNode.id, { x: Math.round(x), y: Math.round(y) });
    } else if (tool === 'measure') {
      setMeasurePoints((points) => (points.length === 1 ? [points[0], { x, y }] : [{ x, y }]));
    } else if (nodeId) setSelection({ kind: 'node', id: nodeId });
    else if (edge) setSelection({ kind: 'edge', source: edge.source, target: edge.target });
    else setSelection(null);
    clearMessage();
  };

  const selectTool = (id) => {
    setTool(id);
    setConnectSourceId(null);
    setMeasurePoints([]);
  };

  const save = async () => {
    setBusy(true);
    try {
      await saveCampus({ ...campus, site_topology: topology });
      await reload();
      setState({ status: 'done', message: `Campus map saved${mode === 'demo' ? ' (demo session only)' : ''}.` });
    } catch (error) {
      setState({ status: 'error', message: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  // Plan and scale changes are written straight away, then the campus reloads.
  const afterWrite = async (task) => {
    const result = await task();
    await reload();
    return result;
  };

  if (campus === undefined) {
    return (
      <div role="status" className="flex items-center gap-2 text-slate-700">
        <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />
        Loading the campus map…
      </div>
    );
  }
  if (campus === null) {
    return (
      <div className="max-w-3xl">
        <PageHeader title="Campus map" description="The map of a campus: its buildings and the outdoor paths between them." />
        {state.status === 'error' && <ErrorNotice message={state.message} />}
        <Card>
          <p className="text-sm text-slate-700">Create a campus first, then come back to add its campus map.</p>
          <Link to="/admin/campus" className={`${BUTTON.secondary} mt-4`}>
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Go to Campus
          </Link>
        </Card>
      </div>
    );
  }

  // Editors may only change campuses that list them (the rules enforce it too).
  if (canEdit && !canEdit(campus)) {
    return (
      <div className="max-w-3xl">
        <PageHeader title={`Campus map · ${campus.campus_name}`} />
        <ErrorNotice message={`Only super admins and the editors of ${campus.campus_name} can change its campus map. Ask a super admin to add you as an editor.`} />
        <Link to="/admin/campus" className={`${BUTTON.secondary} mt-4`}>
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Go to Campus
        </Link>
      </div>
    );
  }

  const doorCounts = new Map((campus.building_ids ?? []).map((id) => [id, 0]));
  topology.nodes.filter(isBuildingDoor).forEach((door) => {
    if (doorCounts.has(door.building_id)) doorCounts.set(door.building_id, doorCounts.get(door.building_id) + 1);
  });

  return (
    <div className="flex flex-col">
      <PageHeader
        title={`Campus map · ${campus.campus_name}`}
        description="Outdoor paths between buildings. Building doors link the paths to each building's entrance."
        actions={(
          <>
            <p role="status" className={`text-sm font-medium ${dirty ? 'text-amber-700' : 'text-slate-600'}`}>
              {state.message || (dirty ? 'Unsaved changes' : 'No unsaved changes')}
            </p>
            <button type="button" onClick={() => dispatch({ type: 'reset', topology: savedTopology })} disabled={!dirty || busy} className={BUTTON.secondary}>
              <RotateCcw aria-hidden="true" className="h-4 w-4" />
              Discard
            </button>
            <button type="button" onClick={save} disabled={!dirty || busy || validation.errors.length > 0} className={BUTTON.primary}>
              {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
              Save campus map
            </button>
          </>
        )}
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <Link to="/admin/campus" className={`${BUTTON.secondary} h-10`}>
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Campus
        </Link>
        <div role="group" aria-label="Site tool">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Tool</span>
          <div className="flex overflow-hidden rounded-lg border border-slate-300">
            {TOOLS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={tool === id}
                onClick={() => selectTool(id)}
                className={`flex h-10 items-center gap-1.5 border-r border-slate-300 px-3 text-sm font-medium last:border-r-0 ${
                  tool === id ? 'bg-blue-700 text-white' : 'bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="site-new-type" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">New point</label>
          <select id="site-new-type" value={newType} onChange={(event) => setNewType(event.target.value)} className={`${INPUT} w-40`}>
            {NEW_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={() => dispatch({ type: 'undo' })} disabled={editor.past.length === 0} aria-label="Undo" className={`${BUTTON.icon} h-10 w-10`}>
            <Undo2 aria-hidden="true" className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => dispatch({ type: 'redo' })} disabled={editor.future.length === 0} aria-label="Redo" className={`${BUTTON.icon} h-10 w-10`}>
            <Redo2 aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>

      {state.status === 'error' && <div className="mb-4"><ErrorNotice message={state.message} /></div>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
        <div className="h-[60vh] min-h-[24rem] xl:h-[calc(100dvh-18rem)]">
          <EditorCanvas
            nodes={topology.nodes}
            edges={topology.edges}
            width={canvasSize.width}
            height={canvasSize.height}
            floorPlanImageUrl={showPlan ? plan.src : ''}
            planOpacity={planOpacity}
            measurement={tool === 'measure' ? measurePoints : null}
            draft={scanDraft}
            selection={selection}
            connectSourceId={connectSourceId}
            cursor={TOOLS.find((t) => t.id === tool)?.cursor}
            onCanvasClick={handleCanvasClick}
            ariaLabel={`Editable campus map: ${topology.nodes.length} points and ${topology.edges.length} paths.`}
          />
        </div>

        <div className="space-y-4 xl:max-h-[calc(100dvh-18rem)] xl:overflow-y-auto xl:pr-1">
          {validation.errors.length > 0 && (
            <div role="alert" className="rounded-lg border-2 border-red-700 bg-red-50 p-4 text-sm text-red-900">
              <p className="mb-2 font-semibold">The campus map can&apos;t be saved yet:</p>
              <ul className="list-disc space-y-1 pl-5">{validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
            </div>
          )}

          <Card title="Building doors" icon={DoorOpen}>
            <ul aria-label="Doors per building" className="space-y-1 text-sm">
              {[...doorCounts.entries()].map(([id, count]) => (
                <li key={id} className={count === 0 ? 'text-amber-800' : 'text-slate-800'}>
                  {`${buildingNames.get(id) ?? id}: ${count === 0 ? 'no door yet' : `${count} door${count === 1 ? '' : 's'}`}`}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-500">Add a “Building door” point where a path meets a building, then choose the entrance it leads into.</p>
          </Card>

          {tool === 'measure' && (
            <ScaleCalibrationPanel
              points={measurePoints}
              unitsPerMeter={unitsPerMeter}
              dirty={dirty}
              subject="the campus map"
              scope="the campus map"
              onClear={() => setMeasurePoints([])}
              onBusyChange={setBusy}
              onSetScale={(upm) => afterWrite(() => saveSiteScale(campus.campus_id, upm))}
            />
          )}

          <FloorPlanPanel
            title="Campus map"
            subject="the campus"
            noun="campus map"
            uploadLabel="Upload campus map"
            readyText="The campus map is uploaded"
            emptyText="Upload the campus map: one picture (PDF, PNG, JPEG or WebP) showing all the buildings and the paths between them. Then scan or draw the paths and mark each building’s doors."
            floorSaved
            floorPlanUrl={campus.site_plan_image_url ?? ''}
            planStatus={plan.status}
            dirty={dirty}
            disabled={busy}
            showPlan={showPlan}
            onShowPlanChange={setShowPlan}
            opacity={planOpacity}
            onOpacityChange={setPlanOpacity}
            unitsPerMeter={unitsPerMeter}
            isScaleSet={Number.isFinite(campus.site_units_per_meter)}
            onCalibrate={() => selectTool('measure')}
            onBusyChange={setBusy}
            onUpload={(sitePlan) => afterWrite(() => saveSitePlan(campus.campus_id, sitePlan))}
            onRemove={() => afterWrite(() => removeSitePlan(campus.campus_id))}
          />

          {plan.src && (
            <ScanPanel
              floorNumber={SITE_FLOOR}
              planSrc={plan.src}
              topology={topology}
              takenIds={takenIds}
              unitsPerMeter={unitsPerMeter}
              isScaleSet={Number.isFinite(campus.site_units_per_meter)}
              kinds={['walkways']}
              pathStyles
              defaultPathStyle="colour"
              scanLabel="Scan for paths"
              onPreview={setScanDraft}
              onAccept={(draft) => {
                dispatch({ type: 'applyDraft', ...draft });
                setSelection(null);
              }}
              disabled={busy}
            />
          )}

          <Card title={selectedNode ? 'Point properties' : selectedEdge ? 'Path properties' : 'Properties'}>
            {selectedNode && (
              <SiteNodePanel
                node={selectedNode}
                topology={topology}
                buildingOptions={buildingOptions}
                entrancesOf={entrancesOf}
                onUpdate={(changes) => updateNode(selectedNode.id, changes)}
                onDelete={() => {
                  dispatch({ type: 'deleteNode', id: selectedNode.id });
                  setSelection(null);
                }}
                onSelectEdge={(edge) => setSelection({ kind: 'edge', source: edge.source, target: edge.target })}
                onDeleteEdge={(edge) => dispatch({ type: 'deleteEdge', source: edge.source, target: edge.target })}
              />
            )}
            {selectedEdge && (
              <SiteEdgePanel
                edge={selectedEdge}
                topology={topology}
                unitsPerMeter={unitsPerMeter}
                onUpdate={(changes) => dispatch({
                  type: 'updateEdge', source: selectedEdge.source, target: selectedEdge.target, changes,
                })}
                onDelete={() => {
                  dispatch({ type: 'deleteEdge', source: selectedEdge.source, target: selectedEdge.target });
                  setSelection(null);
                }}
              />
            )}
            {!selectedNode && !selectedEdge && (
              <p className="text-sm text-slate-600">Select a point or path on the map to edit it.</p>
            )}
          </Card>

          {validation.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-500 bg-amber-50 p-4 text-sm text-amber-900">
              <ul className="list-disc space-y-1 pl-5">{validation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
