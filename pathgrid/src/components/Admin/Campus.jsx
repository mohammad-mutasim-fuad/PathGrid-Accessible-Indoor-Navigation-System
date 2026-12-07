import {
  useCallback, useEffect, useId, useMemo, useState,
} from 'react';
import { Link } from 'react-router-dom';
import {
  Building2, LoaderCircle, Map as MapIcon, Plus, Route, Save, Trash, TriangleAlert, UsersRound, Waypoints,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import EditorPicker from './EditorPicker';
import {
  BUTTON, Card, ErrorNotice, INPUT, PageHeader,
} from './AdminUi';
import { describeFirestoreError } from '../../services/adminService';
import {
  connectablePlaces, emptyCampus, endpointLabel, indexBuildingNodes, makeCampusId, nextConnectionId, validateCampus,
} from '../../services/campusService';
import CampusHealthCard from './CampusHealthCard';

const clone = (value) => JSON.parse(JSON.stringify(value));
const errorText = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');

function CreateCampusCard({ onCreate, busy }) {
  const nameId = useId();
  const [name, setName] = useState('');
  const id = makeCampusId(name);
  return (
    <Card title="Create a campus" icon={Waypoints}>
      <p className="mb-4 text-sm text-slate-700">
        A campus groups buildings and the paths between them, so visitors can be guided from any room to any other
        room on the site.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (id) onCreate(name);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="min-w-64 flex-1">
          <label htmlFor={nameId} className="mb-1 block text-sm font-medium text-slate-700">Campus name</label>
          <input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Main Campus"
            className={INPUT}
          />
          <p className="mt-1 text-xs text-slate-500">{id ? `ID: ${id}` : 'The ID is made from the name.'}</p>
        </div>
        <button type="submit" disabled={!id || busy} className={BUTTON.primary}>
          {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Plus aria-hidden="true" className="h-4 w-4" />}
          Create campus
        </button>
      </form>
    </Card>
  );
}

function PlaceSelect({
  id, label, buildingId, buildingOptions, places, placeId, onBuildingChange, onPlaceChange, loading,
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-slate-800">{label}</legend>
      <div>
        <label htmlFor={`${id}-building`} className="mb-1 block text-xs font-medium text-slate-600">Building</label>
        <select
          id={`${id}-building`}
          value={buildingId}
          onChange={(event) => onBuildingChange(event.target.value)}
          className={INPUT}
        >
          <option value="">Choose a building…</option>
          {buildingOptions.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-place`} className="mb-1 block text-xs font-medium text-slate-600">Place</label>
        <select
          id={`${id}-place`}
          value={placeId}
          disabled={!buildingId || loading}
          onChange={(event) => onPlaceChange(event.target.value)}
          className={INPUT}
        >
          <option value="">{loading ? 'Loading…' : 'Choose a place…'}</option>
          {places.some((p) => p.isEntrance) && (
            <optgroup label="Entrances">
              {places.filter((p) => p.isEntrance).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </optgroup>
          )}
          {places.some((p) => !p.isEntrance) && (
            <optgroup label="Other places">
              {places.filter((p) => !p.isEntrance).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </optgroup>
          )}
        </select>
      </div>
    </fieldset>
  );
}

function AddConnectionForm({
  buildingOptions, floorsByBuilding, loadingIds, onAdd,
}) {
  const formId = useId();
  const blank = {
    fromBuilding: '', fromPlace: '', toBuilding: '', toPlace: '', distance: '', accessible: true, description: '',
  };
  const [form, setForm] = useState(blank);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const placesOf = (buildingId) => connectablePlaces(floorsByBuilding[buildingId]);
  const distance = Number(form.distance);
  const complete = form.fromBuilding && form.fromPlace && form.toBuilding && form.toPlace
    && form.distance.trim() !== '' && Number.isFinite(distance) && distance > 0;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!complete) return;
        onAdd({
          from: { building_id: form.fromBuilding, node_id: form.fromPlace },
          to: { building_id: form.toBuilding, node_id: form.toPlace },
          distance_m: Math.round(distance * 10) / 10,
          is_accessible: form.accessible,
          ...(form.description.trim() ? { description: form.description.trim() } : {}),
        });
        setForm(blank);
      }}
      aria-label="Add connection"
      className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <PlaceSelect
          id={`${formId}-from`}
          label="From"
          buildingId={form.fromBuilding}
          buildingOptions={buildingOptions}
          places={placesOf(form.fromBuilding)}
          placeId={form.fromPlace}
          loading={loadingIds.has(form.fromBuilding)}
          onBuildingChange={(fromBuilding) => set({ fromBuilding, fromPlace: '' })}
          onPlaceChange={(fromPlace) => set({ fromPlace })}
        />
        <PlaceSelect
          id={`${formId}-to`}
          label="To"
          buildingId={form.toBuilding}
          buildingOptions={buildingOptions}
          places={placesOf(form.toBuilding)}
          placeId={form.toPlace}
          loading={loadingIds.has(form.toBuilding)}
          onBuildingChange={(toBuilding) => set({ toBuilding, toPlace: '' })}
          onPlaceChange={(toPlace) => set({ toPlace })}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-[10rem_1fr]">
        <div>
          <label htmlFor={`${formId}-distance`} className="mb-1 block text-sm font-medium text-slate-700">Walking distance (m)</label>
          <input
            id={`${formId}-distance`}
            type="number"
            min="0.1"
            step="0.1"
            value={form.distance}
            onChange={(event) => set({ distance: event.target.value })}
            className={INPUT}
          />
        </div>
        <div>
          <label htmlFor={`${formId}-description`} className="mb-1 block text-sm font-medium text-slate-700">Description (optional)</label>
          <input
            id={`${formId}-description`}
            value={form.description}
            placeholder="e.g. Covered walkway past the cafeteria"
            onChange={(event) => set({ description: event.target.value })}
            className={INPUT}
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
        <input
          type="checkbox"
          checked={form.accessible}
          onChange={(event) => set({ accessible: event.target.checked })}
          className="h-4 w-4 accent-blue-700"
        />
        Step-free (no stairs or steps on the way)
      </label>
      <button type="submit" disabled={!complete} className={BUTTON.secondary}>
        <Plus aria-hidden="true" className="h-4 w-4" />
        Add connection
      </button>
    </form>
  );
}

/** Where the campus map stands (uploaded, paths, doors) and the way to it. */
function CampusMapCard({ saved }) {
  const hasMap = Boolean(saved?.site_plan_image_url);
  const nodes = saved?.site_topology?.nodes ?? [];
  const doors = nodes.filter((n) => n.type === 'entrance').length;
  return (
    <Card title="Campus map" icon={MapIcon}>
      <ul aria-label="Campus map status" className="space-y-1 text-sm text-slate-700">
        <li>{hasMap ? '✓ Campus map uploaded' : '○ No campus map uploaded yet'}</li>
        <li>{nodes.length > 0 ? `✓ Outdoor paths drawn (${nodes.length} points)` : '○ No outdoor paths yet'}</li>
        <li>{doors > 0 ? `✓ ${doors} building door${doors === 1 ? '' : 's'} marked` : '○ No building doors marked yet'}</li>
      </ul>
      <p className="mt-3 text-sm text-slate-600">
        Upload one map of the whole campus (PDF or image), then scan or draw the outdoor paths and mark where they meet each building. Routes between buildings then follow the paths and are shown on the map.
      </p>
      {saved ? (
        <Link to={`/admin/campus/site?campus=${encodeURIComponent(saved.campus_id)}`} className={`${BUTTON.primary} mt-4`}>
          <MapIcon aria-hidden="true" className="h-4 w-4" />
          {hasMap ? 'Open the campus map' : 'Upload campus map'}
        </Link>
      ) : (
        <p className="mt-2 text-xs text-slate-500">Save the campus first.</p>
      )}
    </Card>
  );
}

/**
 * /admin/campus (roadmap step 6a): create a campus, choose its buildings and
 * list the walking connections between them. Campus-wide routing (step 7)
 * uses these connections.
 */
export default function Campus() {
  const {
    buildings: editableBuildings, allBuildings, buildingId, mode, listCampuses, saveCampus, deleteCampus, loadBuilding,
    isSuper, canEdit, listAdmins, setCampusEditors,
  } = useAdminData();
  // Every building is shown (campus members may belong to other editors);
  // editors can only add or remove buildings they edit themselves.
  const buildings = allBuildings ?? editableBuildings;
  const mayEdit = canEdit ?? (() => true);
  const [admins, setAdmins] = useState([]);
  const [editorDraft, setEditorDraft] = useState([]);
  useEffect(() => {
    if (!isSuper || !listAdmins) return;
    listAdmins().then(setAdmins).catch(() => setAdmins([]));
  }, [isSuper, listAdmins]);
  const campusSelectId = useId();
  const [campuses, setCampuses] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [floorsByBuilding, setFloorsByBuilding] = useState({});
  const [loadingIds, setLoadingIds] = useState(new Set());
  const [state, setState] = useState({ status: 'idle', message: '' });
  const [creating, setCreating] = useState(false);

  const buildingNames = useMemo(
    () => new Map(buildings.map((b) => [b.building_id, b.building_name ?? b.building_id])),
    [buildings],
  );

  const reload = useCallback(async (preferId) => {
    try {
      // Editors only see campuses that list them.
      const list = (await listCampuses()).filter((c) => mayEdit(c));
      setCampuses(list);
      const chosen = list.find((c) => c.campus_id === preferId)
        ?? list.find((c) => c.building_ids.includes(buildingId))
        ?? list[0]
        ?? null;
      setSelectedId(chosen?.campus_id ?? null);
      setDraft(chosen ? clone(chosen) : null);
      setEditorDraft(chosen?.editors ?? []);
    } catch (error) {
      setCampuses([]);
      setState({ status: 'error', message: `Could not load campuses. ${errorText(error)}` });
    }
  }, [listCampuses, buildingId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { reload(); }, [reload]);

  // Load the floors of every building in the campus (for place lists and checks).
  const memberKey = draft?.building_ids?.join('|') ?? '';
  useEffect(() => {
    const missing = (draft?.building_ids ?? []).filter((id) => !(id in floorsByBuilding) && !loadingIds.has(id));
    if (missing.length === 0) return;
    setLoadingIds((current) => new Set([...current, ...missing]));
    missing.forEach((id) => {
      loadBuilding(id)
        .then((result) => setFloorsByBuilding((current) => ({ ...current, [id]: result.floors ?? [] })))
        .catch(() => setFloorsByBuilding((current) => ({ ...current, [id]: [] })))
        .finally(() => setLoadingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        }));
    });
  }, [memberKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const saved = campuses?.find((c) => c.campus_id === selectedId) ?? null;
  const dirty = Boolean(draft && saved && JSON.stringify({
    n: draft.campus_name, b: draft.building_ids, c: draft.connections,
  }) !== JSON.stringify({ n: saved.campus_name, b: saved.building_ids, c: saved.connections }));
  const nodesByBuilding = useMemo(() => indexBuildingNodes(floorsByBuilding), [floorsByBuilding]);
  // Campus health needs every member building's floors.
  const healthBuildings = useMemo(() => {
    const ids = draft?.building_ids ?? [];
    if (ids.some((id) => !(id in floorsByBuilding))) return null;
    return ids.map((id) => ({
      building: buildings.find((b) => b.building_id === id) ?? { building_id: id },
      floors: floorsByBuilding[id],
    }));
  }, [draft?.building_ids, floorsByBuilding, buildings]);
  const validation = draft
    ? validateCampus(draft, { otherCampuses: campuses ?? [], nodesByBuilding, buildingNames })
    : { errors: [], warnings: [] };
  const busy = state.status === 'saving' || state.status === 'deleting';
  const demoNote = mode === 'demo' ? ' (demo session only)' : '';

  const create = async (name) => {
    const campus = emptyCampus(name, buildingId ? [buildingId] : []);
    const { errors } = validateCampus(campus, { otherCampuses: campuses ?? [], buildingNames });
    if ((campuses ?? []).some((c) => c.campus_id === campus.campus_id)) errors.push(`A campus with the ID ${campus.campus_id} already exists.`);
    if (errors.length > 0) {
      setState({ status: 'error', message: errors.join(' ') });
      return;
    }
    setState({ status: 'saving', message: '' });
    try {
      await saveCampus(campus);
      await reload(campus.campus_id);
      setCreating(false);
      setState({ status: 'done', message: `Campus "${campus.campus_name}" created${demoNote}. Add its buildings and connections below.` });
    } catch (error) {
      setState({ status: 'error', message: errorText(error) });
    }
  };

  const save = async () => {
    setState({ status: 'saving', message: '' });
    try {
      await saveCampus(draft);
      await reload(draft.campus_id);
      setState({ status: 'done', message: `Campus saved${demoNote}.` });
    } catch (error) {
      setState({ status: 'error', message: errorText(error) });
    }
  };

  const remove = async () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete the campus "${saved.campus_name}"? Its buildings are not affected, but routes between them stop working.`)) return;
    setState({ status: 'deleting', message: '' });
    try {
      await deleteCampus(saved.campus_id);
      await reload();
      setState({ status: 'done', message: `Campus deleted${demoNote}.` });
    } catch (error) {
      setState({ status: 'error', message: errorText(error) });
    }
  };

  const toggleBuilding = (id, include) => {
    if (include) {
      setDraft((d) => ({ ...d, building_ids: [...d.building_ids, id] }));
      return;
    }
    const affected = draft.connections.filter((c) => c.from.building_id === id || c.to.building_id === id);
    if (affected.length > 0
      // eslint-disable-next-line no-alert
      && !window.confirm(`Remove ${buildingNames.get(id) ?? id} from the campus? Its ${affected.length} connection${affected.length === 1 ? '' : 's'} will be removed too.`)) {
      return;
    }
    setDraft((d) => ({
      ...d,
      building_ids: d.building_ids.filter((b) => b !== id),
      connections: d.connections.filter((c) => c.from.building_id !== id && c.to.building_id !== id),
    }));
  };

  const updateConnection = (connectionId, changes) => setDraft((d) => ({
    ...d,
    connections: d.connections.map((c) => (c.id === connectionId ? { ...c, ...changes } : c)),
  }));

  if (campuses === null) {
    return (
      <div role="status" className="flex items-center gap-2 text-slate-700">
        <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" />
        Loading campuses…
      </div>
    );
  }

  const buildingOptions = (draft?.building_ids ?? []).map((id) => ({ id, name: buildingNames.get(id) ?? id }));
  const otherCampusOf = (id) => campuses.find((c) => c.campus_id !== selectedId && c.building_ids.includes(id));

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Campus"
        description="Connect buildings so visitors can be guided between them."
        actions={draft && (
          <>
            <p role="status" className={`text-sm font-medium ${dirty ? 'text-amber-700' : 'text-slate-600'}`}>
              {dirty ? 'Unsaved changes' : 'No unsaved changes'}
            </p>
            <button type="button" onClick={() => setDraft(clone(saved))} disabled={!dirty || busy} className={BUTTON.secondary}>
              Discard
            </button>
            <button type="button" onClick={save} disabled={!dirty || busy || validation.errors.length > 0} className={BUTTON.primary}>
              {state.status === 'saving' ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
              Save campus
            </button>
          </>
        )}
      />

      <div className="space-y-6">
        {state.status === 'done' && <p role="status" className="text-sm font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}

        {campuses.length > 1 && (
          <div className="flex items-end gap-2">
            <div>
              <label htmlFor={campusSelectId} className="mb-1 block text-sm font-medium text-slate-700">Campus</label>
              <select
                id={campusSelectId}
                value={selectedId ?? ''}
                onChange={(event) => {
                  // eslint-disable-next-line no-alert
                  if (dirty && !window.confirm('Discard unsaved campus changes?')) return;
                  const next = campuses.find((c) => c.campus_id === event.target.value);
                  setSelectedId(next.campus_id);
                  setDraft(clone(next));
                }}
                className={`${INPUT} w-64`}
              >
                {campuses.map((c) => <option key={c.campus_id} value={c.campus_id}>{c.campus_name}</option>)}
              </select>
            </div>
          </div>
        )}

        {(!draft || creating) && <CreateCampusCard onCreate={create} busy={busy} />}
        {draft && !creating && (
          <button type="button" onClick={() => setCreating(true)} className={`${BUTTON.secondary} h-9`}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            New campus
          </button>
        )}

        {draft && (
          <>
            {validation.errors.length > 0 && (
              <div role="alert" className="rounded-lg border-2 border-red-700 bg-red-50 p-4 text-sm text-red-900">
                <p className="mb-2 font-semibold">This campus can&apos;t be saved yet:</p>
                <ul className="list-disc space-y-1 pl-5">{validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
              </div>
            )}
            {validation.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-500 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="mb-2 flex items-center gap-2 font-semibold">
                  <TriangleAlert aria-hidden="true" className="h-4 w-4" />
                  Needs attention
                </p>
                <ul className="list-disc space-y-1 pl-5">{validation.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}

            {healthBuildings && <CampusHealthCard campus={draft} buildings={healthBuildings} />}

            <Card title="Campus details" icon={Waypoints}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${campusSelectId}-name`} className="mb-1 block text-sm font-medium text-slate-700">Name</label>
                  <input
                    id={`${campusSelectId}-name`}
                    value={draft.campus_name}
                    onChange={(event) => setDraft((d) => ({ ...d, campus_name: event.target.value }))}
                    className={INPUT}
                  />
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">ID</p>
                  <p className="flex h-10 items-center"><code className="rounded bg-slate-100 px-2 text-sm">{draft.campus_id}</code></p>
                </div>
              </div>
              {isSuper && (
                <button type="button" onClick={remove} disabled={busy || !saved} className={`${BUTTON.secondary} mt-4 text-red-800 hover:bg-red-50`}>
                  <Trash aria-hidden="true" className="h-4 w-4" />
                  Delete campus
                </button>
              )}
            </Card>

            {isSuper && saved && (
              <Card title="Editors" icon={UsersRound}>
                <div className="space-y-3 text-sm">
                  <EditorPicker
                    editorAdmins={admins.filter((admin) => admin.role === 'editor')}
                    value={editorDraft}
                    onChange={setEditorDraft}
                    disabled={busy}
                    legend="Who may edit this campus besides super admins"
                  />
                  <button
                    type="button"
                    disabled={busy || JSON.stringify([...editorDraft].sort()) === JSON.stringify([...(saved.editors ?? [])].sort())}
                    onClick={async () => {
                      setState({ status: 'saving', message: '' });
                      try {
                        await setCampusEditors(saved.campus_id, editorDraft);
                        await reload(saved.campus_id);
                        setState({ status: 'done', message: `Editors of ${saved.campus_name} saved${demoNote}.` });
                      } catch (error) {
                        setState({ status: 'error', message: errorText(error) });
                      }
                    }}
                    className={BUTTON.secondary}
                  >
                    Save editors
                  </button>
                </div>
              </Card>
            )}

            <Card title={`Buildings (${draft.building_ids.length})`} icon={Building2}>
              <ul aria-label="Campus buildings" className="space-y-2">
                {buildings.map((b) => {
                  const other = otherCampusOf(b.building_id);
                  const locked = !mayEdit(b);
                  if (locked && !draft.building_ids.includes(b.building_id)) return null;
                  return (
                    <li key={b.building_id}>
                      <label className={`flex items-center gap-2 text-sm ${other ? 'text-slate-400' : 'text-slate-800'}`}>
                        <input
                          type="checkbox"
                          checked={draft.building_ids.includes(b.building_id)}
                          disabled={Boolean(other) || busy || locked}
                          onChange={(event) => toggleBuilding(b.building_id, event.target.checked)}
                          className="h-4 w-4 accent-blue-700"
                        />
                        <span className="font-medium">{b.building_name ?? b.building_id}</span>
                        {other && <span className="text-xs">{`(in ${other.campus_name})`}</span>}
                        {locked && <span className="text-xs text-slate-500">(edited by others)</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <CampusMapCard saved={saved} />

            <Card title={`Connections (${draft.connections.length})`} icon={Route}>
              <p className="mb-4 text-sm text-slate-700">
                A connection is a walk between two places, usually entrances of different buildings. Use one per
                path; add the distance a visitor actually walks.
              </p>
              {draft.connections.length > 0 && (
                <ul aria-label="Connections" className="mb-6 divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {draft.connections.map((c) => {
                    const broken = [c.from, c.to].some((end) => nodesByBuilding.has(end.building_id)
                      && !nodesByBuilding.get(end.building_id).has(end.node_id));
                    return (
                      <li key={c.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-slate-900">
                            {`${endpointLabel(c.from, { buildingNames, nodesByBuilding })} ↔ ${endpointLabel(c.to, { buildingNames, nodesByBuilding })}`}
                          </p>
                          <p className="text-slate-600">
                            {`${c.distance_m} m · ${c.is_accessible ? 'step-free' : 'has steps'}${c.description ? ` · ${c.description}` : ''}`}
                            {broken && <span className="ml-2 font-medium text-amber-800">Missing place</span>}
                          </p>
                        </div>
                        <label className="flex items-center gap-2 text-slate-700">
                          <input
                            type="checkbox"
                            checked={c.out_of_service === true}
                            onChange={(event) => updateConnection(c.id, { out_of_service: event.target.checked || undefined })}
                            className="h-4 w-4 accent-red-700"
                          />
                          Closed
                        </label>
                        <button
                          type="button"
                          onClick={() => setDraft((d) => ({ ...d, connections: d.connections.filter((x) => x.id !== c.id) }))}
                          aria-label={`Remove connection ${c.id}`}
                          className="flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-red-700"
                        >
                          <Trash aria-hidden="true" className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {draft.building_ids.length === 0 ? (
                <p className="text-sm text-slate-600">Add buildings to the campus first.</p>
              ) : (
                <AddConnectionForm
                  buildingOptions={buildingOptions}
                  floorsByBuilding={floorsByBuilding}
                  loadingIds={loadingIds}
                  onAdd={(connection) => setDraft((d) => ({
                    ...d,
                    connections: [...d.connections, { id: nextConnectionId(d.connections), ...connection }],
                  }))}
                />
              )}
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
