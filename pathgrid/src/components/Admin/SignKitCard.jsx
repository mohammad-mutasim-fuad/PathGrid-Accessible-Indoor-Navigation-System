import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer, Signpost } from 'lucide-react';
import { Card, BUTTON, INPUT } from './AdminUi';
import { QR_NODE_TYPES, QR_TYPE_LABELS } from '../../services/qrService';
import {
  buildSigns, DEFAULT_SIGN_TYPES, getPosterOptions, signSearch,
} from '../../services/signage';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * QR Codes page: choose a set of signs to print at once — "You are here"
 * signs for entrances, lifts, stairs… or "Directions to" posters — then
 * open the printable sheet (/admin/signs).
 */
export default function SignKitCard({ building, floors }) {
  const floorSelectId = useId();
  const [kind, setKind] = useState('start');
  const [types, setTypes] = useState([...DEFAULT_SIGN_TYPES]);
  const [floor, setFloor] = useState(null);
  const [nodeIds, setNodeIds] = useState([]);
  const [size, setSize] = useState('a4');

  const floorNumbers = useMemo(() => (floors ?? [])
    .map((f) => f.floor_number).filter(Number.isInteger).sort((a, b) => a - b), [floors]);
  const posterOptions = useMemo(() => getPosterOptions(floors), [floors]);
  const count = useMemo(() => buildSigns({
    building, floors, kind, types, floor, nodeIds, origin: 'https://example.invalid',
  }).length, [building, floors, kind, types, floor, nodeIds]);

  const toggle = (list, setList, value) => setList(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const what = kind === 'start' ? 'sign' : 'poster';

  return (
    <Card title="Print a sign kit" icon={Signpost} className="mt-6">
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          Print every sign for this building at once, ready to put up. Each has a large QR code, the place name and floor, and the web address for anyone who can’t scan.
        </p>

        <fieldset>
          <legend className="mb-1 font-semibold text-slate-800">What to print</legend>
          <div className="flex flex-wrap gap-4">
            {[['start', '“You are here” signs', 'For entrances, lifts and stairs: the map opens with that spot as the start.'],
              ['to', '“Directions to” posters', 'For a destination, e.g. on a noticeboard: the map opens with directions to it.']].map(([id, label, help]) => (
              <label key={id} className="flex max-w-xs items-start gap-2">
                <input type="radio" name="sign-kind" value={id} checked={kind === id} onChange={() => setKind(id)} className="mt-1 h-4 w-4" />
                <span>
                  <span className="block font-medium text-slate-900">{label}</span>
                  <span className="block text-slate-600">{help}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {kind === 'start' ? (
          <div className="flex flex-wrap gap-6">
            <fieldset>
              <legend className="mb-1 font-semibold text-slate-800">Places</legend>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                {QR_NODE_TYPES.map((type) => (
                  <label key={type} className="flex items-center gap-2">
                    <input type="checkbox" checked={types.includes(type)} onChange={() => toggle(types, setTypes, type)} className="h-4 w-4" />
                    {`${QR_TYPE_LABELS[type]}s`}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor={floorSelectId} className="mb-1 block font-semibold text-slate-800">Floors to include</label>
              <select
                id={floorSelectId}
                value={floor === null ? 'all' : String(floor)}
                onChange={(event) => setFloor(event.target.value === 'all' ? null : Number(event.target.value))}
                className={`${INPUT} w-40`}
              >
                <option value="all">All floors</option>
                {floorNumbers.map((n) => <option key={n} value={n}>{`Floor ${n}`}</option>)}
              </select>
            </div>
          </div>
        ) : (
          <fieldset>
            <legend className="mb-1 font-semibold text-slate-800">Destinations</legend>
            {posterOptions.length === 0 ? (
              <p className="text-slate-600">No rooms, entrances or restrooms on the map yet.</p>
            ) : (
              <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-slate-200 p-2 sm:grid-cols-2">
                {posterOptions.map((option) => (
                  <label key={`${option.floor}:${option.id}`} className="flex items-center gap-2">
                    <input type="checkbox" checked={nodeIds.includes(option.id)} onChange={() => toggle(nodeIds, setNodeIds, option.id)} className="h-4 w-4" />
                    {`${option.name} · Floor ${option.floor}`}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}

        <fieldset>
          <legend className="mb-1 font-semibold text-slate-800">Size</legend>
          <div className="flex flex-wrap gap-4">
            {[['a4', 'Full page (A4)'], ['a5', 'Half page (2 per A4 sheet)']].map(([id, label]) => (
              <label key={id} className="flex items-center gap-2">
                <input type="radio" name="sign-size" value={id} checked={size === id} onChange={() => setSize(id)} className="h-4 w-4" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          {count > 0 ? (
            <Link
              to={`/admin/signs${signSearch({
                buildingId: building.building_id, kind, types, floor, nodeIds, size,
              })}`}
              className={BUTTON.primary}
            >
              <Printer aria-hidden="true" className="h-4 w-4" />
              {`Open ${plural(count, what)} to print`}
            </Link>
          ) : (
            <p className="text-slate-600">{kind === 'start' ? 'No places of these types. Tick some place types.' : 'Tick the destinations to print.'}</p>
          )}
        </div>
      </div>
    </Card>
  );
}
