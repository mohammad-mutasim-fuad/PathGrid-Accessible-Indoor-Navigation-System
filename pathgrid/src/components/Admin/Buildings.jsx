import {
  useCallback, useEffect, useId, useState,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, Check, LoaderCircle, PenTool, Pencil, Plus, Trash, X,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import EditorPicker from './EditorPicker';
import {
  BUTTON, Card, ErrorNotice, INPUT, PageHeader,
} from './AdminUi';
import { describeFirestoreError, formatTimestamp } from '../../services/adminService';
import {
  makeBuildingId, MAX_NEW_FLOORS, newFloorNumbers, validateNewBuilding,
} from '../../services/buildingService';
import { campusOfBuilding } from '../../services/campusService';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** "Floor 1 to Floor 4" / "Floor 0" */
const floorRange = (numbers) => (numbers.length === 1
  ? `Floor ${numbers[0]}`
  : `Floor ${numbers[0]} to Floor ${numbers[numbers.length - 1]}`);

/** "Add a building" form: name, ID (follows the name until edited), floors, numbering. */
function NewBuildingForm({ buildings, onCreated }) {
  const { createBuilding } = useAdminData();
  const ids = {
    name: useId(), id: useId(), floors: useId(), first: useId(), hint: useId(),
  };
  const [name, setName] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [idEdited, setIdEdited] = useState(false);
  const [floorText, setFloorText] = useState('1');
  const [firstFloor, setFirstFloor] = useState(1);
  const [state, setState] = useState({ status: 'idle', message: '' });

  const floorCount = /^\d+$/.test(floorText) ? Number(floorText) : NaN;
  const input = {
    building_id: buildingId, building_name: name, floorCount, firstFloor,
  };
  const errors = validateNewBuilding(input, buildings);
  const canPreview = Number.isInteger(floorCount) && floorCount >= 1 && floorCount <= MAX_NEW_FLOORS;

  const submit = async (event) => {
    event.preventDefault();
    if (errors.length > 0) {
      setState({ status: 'error', message: errors.join(' ') });
      return;
    }
    setState({ status: 'saving', message: '' });
    try {
      const result = await createBuilding(input);
      const created = name.trim();
      setName('');
      setBuildingId('');
      setIdEdited(false);
      setFloorText('1');
      setState({
        status: 'done',
        message: `Created ${created} (${result.building_id}) with ${plural(result.floors.length, 'empty floor')}. It is now the building you are editing.`,
      });
      onCreated?.(result);
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const saving = state.status === 'saving';

  return (
    <Card title="Add a building" icon={Plus}>
      <form onSubmit={submit} noValidate className="space-y-4 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.name} className="mb-1 block font-medium text-slate-700">Building name</label>
            <input
              id={ids.name}
              className={INPUT}
              value={name}
              maxLength={200}
              placeholder="e.g. Main College Building"
              onChange={(event) => {
                setName(event.target.value);
                if (!idEdited) setBuildingId(makeBuildingId(event.target.value));
              }}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor={ids.id} className="mb-1 block font-medium text-slate-700">Building ID</label>
            <input
              id={ids.id}
              className={`${INPUT} font-mono uppercase`}
              value={buildingId}
              maxLength={60}
              aria-describedby={ids.hint}
              onChange={(event) => {
                setIdEdited(true);
                setBuildingId(event.target.value.toUpperCase());
              }}
              disabled={saving}
            />
            <p id={ids.hint} className="mt-1 text-xs text-slate-500">
              Used in links and QR codes. It cannot be changed later.
            </p>
          </div>
          <div>
            <label htmlFor={ids.floors} className="mb-1 block font-medium text-slate-700">Number of floors</label>
            <input
              id={ids.floors}
              className={INPUT}
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_NEW_FLOORS}
              value={floorText}
              onChange={(event) => setFloorText(event.target.value)}
              disabled={saving}
            />
          </div>
          <div>
            <label htmlFor={ids.first} className="mb-1 block font-medium text-slate-700">Floor numbering</label>
            <select
              id={ids.first}
              className={INPUT}
              value={firstFloor}
              onChange={(event) => setFirstFloor(Number(event.target.value))}
              disabled={saving}
            >
              <option value={1}>Ground floor is Floor 1</option>
              <option value={0}>Ground floor is Floor 0</option>
            </select>
          </div>
        </div>
        {canPreview && (
          <p className="text-slate-600">{`Creates ${floorRange(newFloorNumbers(floorCount, firstFloor))}. You can add or delete floors later in the Map Editor.`}</p>
        )}
        <button type="submit" disabled={saving} className={BUTTON.primary}>
          {saving ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Plus aria-hidden="true" className="h-4 w-4" />}
          {saving ? 'Creating…' : 'Create building'}
        </button>
        {state.status === 'error' && <ErrorNotice message={state.message} />}
        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
      </form>
    </Card>
  );
}

const sameMembers = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Inline rename / default floor editor for one building. */
function EditBuilding({ building, editorAdmins, onDone }) {
  const {
    updateBuildingDetails, loadBuilding, isSuper, setBuildingEditors,
  } = useAdminData();
  const [editors, setEditors] = useState(building.editors ?? []);
  const ids = { name: useId(), floor: useId() };
  const [name, setName] = useState(building.building_name ?? '');
  const [floors, setFloors] = useState(null);
  const [defaultFloor, setDefaultFloor] = useState(building.default_floor);
  const [state, setState] = useState({ status: 'idle', message: '' });

  useEffect(() => {
    let cancelled = false;
    loadBuilding(building.building_id)
      .then((result) => {
        if (!cancelled) setFloors(result.floors.map((floor) => floor.floor_number).filter(Number.isInteger));
      })
      .catch(() => {
        if (!cancelled) setFloors([]);
      });
    return () => { cancelled = true; };
  }, [building.building_id, loadBuilding]);

  const save = async (event) => {
    event.preventDefault();
    setState({ status: 'saving', message: '' });
    try {
      await updateBuildingDetails(building.building_id, {
        building_name: name,
        ...(Number.isInteger(defaultFloor) && floors?.includes(defaultFloor) ? { default_floor: defaultFloor } : {}),
      });
      if (isSuper && !sameMembers(editors, building.editors ?? [])) {
        await setBuildingEditors(building.building_id, editors);
      }
      onDone(`Saved ${name.trim()}.`);
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const saving = state.status === 'saving';

  return (
    <form onSubmit={save} className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={ids.name} className="mb-1 block font-medium text-slate-700">Name</label>
          <input id={ids.name} className={INPUT} value={name} maxLength={200} onChange={(event) => setName(event.target.value)} disabled={saving} />
        </div>
        <div>
          <label htmlFor={ids.floor} className="mb-1 block font-medium text-slate-700">Default floor</label>
          <select
            id={ids.floor}
            className={INPUT}
            value={defaultFloor ?? ''}
            onChange={(event) => setDefaultFloor(Number(event.target.value))}
            disabled={saving || !floors || floors.length === 0}
          >
            {!floors && <option value={defaultFloor ?? ''}>Loading floors…</option>}
            {floors?.length === 0 && <option value="">No floors</option>}
            {floors?.map((n) => <option key={n} value={n}>{`Floor ${n}`}</option>)}
          </select>
        </div>
      </div>
      <p className="text-xs text-slate-500">The default floor is the one visitors see first.</p>
      {isSuper && (
        <EditorPicker editorAdmins={editorAdmins} value={editors} onChange={setEditors} disabled={saving} legend="Editors of this building" />
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={BUTTON.primary}>
          {saving ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Check aria-hidden="true" className="h-4 w-4" />}
          Save
        </button>
        <button type="button" onClick={() => onDone('')} disabled={saving} className={BUTTON.secondary}>
          <X aria-hidden="true" className="h-4 w-4" />
          Cancel
        </button>
      </div>
      {state.status === 'error' && <ErrorNotice message={state.message} />}
    </form>
  );
}

/** Typed confirmation before a building and everything in it is deleted. */
function DeleteBuilding({ building, campus, onDone }) {
  const { deleteBuilding } = useAdminData();
  const confirmId = useId();
  const [typed, setTyped] = useState('');
  const [state, setState] = useState({ status: 'idle', message: '' });
  const name = building.building_name ?? building.building_id;
  const matches = typed.trim() === building.building_id;

  const remove = async () => {
    setState({ status: 'deleting', message: '' });
    try {
      const result = await deleteBuilding(building.building_id);
      const links = result.campuses.reduce((sum, c) => sum + c.removedConnections + c.removedDoors, 0);
      onDone(`Deleted ${name}, its ${plural(result.deletedFloors, 'floor')} and their plans`
        + `${result.campuses.length > 0 ? `, and removed it from ${campus?.campus_name ?? 'its campus'}${links > 0 ? ` (${plural(links, 'link')} removed)` : ''}` : ''}.`);
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const deleting = state.status === 'deleting';

  return (
    <div className="mt-3 space-y-3 rounded-lg border-2 border-red-700 bg-red-50 p-3 text-sm text-red-950">
      <p className="font-semibold">{`Delete ${name}?`}</p>
      <p>
        {`This permanently deletes all its floors, rooms, paths and floor plan images${campus ? `, and removes it from ${campus.campus_name} with its connections and campus map doors` : ''}. QR codes for this building will stop working. This cannot be undone.`}
      </p>
      <div>
        <label htmlFor={confirmId} className="mb-1 block font-medium">
          Type
          {' '}
          <span className="font-mono font-bold">{building.building_id}</span>
          {' '}
          to confirm
        </label>
        <input
          id={confirmId}
          className={`${INPUT} font-mono`}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          disabled={deleting}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={remove} disabled={!matches || deleting} className={BUTTON.danger}>
          {deleting ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Trash aria-hidden="true" className="h-4 w-4" />}
          {deleting ? 'Deleting…' : 'Delete building'}
        </button>
        <button type="button" onClick={() => onDone('')} disabled={deleting} className={BUTTON.secondary}>
          Cancel
        </button>
      </div>
      {state.status === 'error' && <ErrorNotice message={state.message} />}
    </div>
  );
}

/**
 * /admin/buildings: create, open, rename and delete buildings. Also usable
 * when the database has no buildings yet, so the first one can be created.
 */
export default function Buildings() {
  const {
    buildings, allBuildings, buildingId, selectBuilding, listCampuses, isSuper, listAdmins,
  } = useAdminData();
  const [admins, setAdmins] = useState([]);
  useEffect(() => {
    if (!isSuper) return;
    listAdmins().then(setAdmins).catch(() => setAdmins([]));
  }, [isSuper, listAdmins]);
  const editorAdmins = admins.filter((admin) => admin.role === 'editor');
  const emailOf = (uid) => admins.find((admin) => admin.uid === uid)?.email ?? 'a removed admin';
  const navigate = useNavigate();
  const [campuses, setCampuses] = useState([]);
  const [mode, setMode] = useState({ id: null, action: null });
  const [notice, setNotice] = useState('');

  const loadCampuses = useCallback(() => {
    listCampuses().then(setCampuses).catch(() => setCampuses([]));
  }, [listCampuses]);
  useEffect(loadCampuses, [loadCampuses]);

  const finish = (message) => {
    setMode({ id: null, action: null });
    setNotice(message);
    if (message) loadCampuses();
  };

  const sorted = [...buildings].sort((a, b) => (a.building_name ?? a.building_id).localeCompare(b.building_name ?? b.building_id));

  return (
    <>
      <PageHeader
        title="Buildings"
        description="Add the buildings you want to map, rename them, or delete ones you no longer need."
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <NewBuildingForm buildings={allBuildings ?? buildings} onCreated={() => setNotice('')} />

        <Card title={`All buildings (${buildings.length})`} icon={Building2}>
          {notice && <p role="status" className="mb-4 font-medium text-emerald-800">{notice}</p>}
          {sorted.length === 0 ? (
            <p className="text-sm text-slate-600">No buildings yet. Create your first one with the form.</p>
          ) : (
            <ul aria-label="Buildings" className="divide-y divide-slate-200">
              {sorted.map((building) => {
                const id = building.building_id;
                const name = building.building_name ?? id;
                const campus = campusOfBuilding(campuses, id);
                const isCurrent = id === buildingId;
                const busy = mode.id === id;
                return (
                  <li key={id} aria-label={name} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {name}
                          {isCurrent && (
                            <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-900">Selected</span>
                          )}
                        </p>
                        <p className="text-xs text-slate-600">
                          <span className="font-mono">{id}</span>
                          {` · ${Number.isInteger(building.total_floors) ? `top floor ${building.total_floors}` : 'no floors'}`}
                          {` · ${campus ? campus.campus_name : 'no campus'}`}
                          {` · edited ${formatTimestamp(building.last_updated_timestamp)}`}
                        </p>
                        {isSuper && (
                          <p className="text-xs text-slate-600">
                            {(building.editors ?? []).length > 0
                              ? `Editors: ${building.editors.map(emailOf).join(', ')}`
                              : 'Editors: none (super admins only)'}
                          </p>
                        )}
                      </div>
                      {!busy && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              selectBuilding(id);
                              navigate('/admin/editor');
                            }}
                            className={`${BUTTON.secondary} h-9`}
                            aria-label={`Open ${name} in the Map Editor`}
                          >
                            <PenTool aria-hidden="true" className="h-4 w-4" />
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => { setNotice(''); setMode({ id, action: 'edit' }); }}
                            className={`${BUTTON.secondary} h-9`}
                            aria-label={`Edit ${name}`}
                          >
                            <Pencil aria-hidden="true" className="h-4 w-4" />
                            Edit
                          </button>
                          {isSuper && (
                            <button
                              type="button"
                              onClick={() => { setNotice(''); setMode({ id, action: 'delete' }); }}
                              className={`${BUTTON.secondary} h-9 text-red-800 hover:bg-red-50`}
                              aria-label={`Delete ${name}`}
                            >
                              <Trash aria-hidden="true" className="h-4 w-4" />
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {busy && mode.action === 'edit' && <EditBuilding building={building} editorAdmins={editorAdmins} onDone={finish} />}
                    {busy && mode.action === 'delete' && <DeleteBuilding building={building} campus={campus} onDone={finish} />}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
