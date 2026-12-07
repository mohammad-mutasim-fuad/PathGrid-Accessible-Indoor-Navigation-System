import { useMemo, useRef, useState } from 'react';
import {
  Download, FileSpreadsheet, FileUp, LoaderCircle, Save, X,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import { BUTTON, Card, ErrorNotice } from './AdminUi';
import { describeFirestoreError } from '../../services/adminService';
import { csvDownloadHref, readTextFile } from '../../services/csv';
import { applyRoomDetails, planRoomDetails, roomDetailsToCsv } from '../../services/roomDetailsCsv';

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');
const slug = (text) => String(text ?? 'building').replace(/[^A-Za-z0-9_-]+/g, '-');

/**
 * Dashboard card: room names, numbers, categories, departments and search
 * keywords for the whole building from a spreadsheet. Download the current
 * details, edit them, upload, check the listed changes, save.
 */
export default function RoomDetailsCard() {
  const {
    building, floors, saveFloorTopology, mode,
  } = useAdminData();
  const inputRef = useRef(null);
  const [plan, setPlan] = useState(null);
  const [state, setState] = useState({ status: 'idle', message: '' });
  const busy = state.status === 'saving';
  const href = useMemo(() => csvDownloadHref(roomDetailsToCsv(floors)), [floors]);
  const placeCount = useMemo(() => (floors ?? []).reduce((sum, floor) => sum + (floor.graph_topology?.nodes ?? [])
    .filter((node) => ['room', 'restroom', 'entrance'].includes(node.type)).length, 0), [floors]);

  const readFile = async (file) => {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setState({ status: 'error', message: 'This file is larger than 2 MB. Is it the right file?' });
      return;
    }
    try {
      setPlan({ name: file.name, ...planRoomDetails(await readTextFile(file), floors) });
      setState({ status: 'idle', message: '' });
    } catch {
      setState({ status: 'error', message: 'This file could not be read. Save it as CSV and try again.' });
    }
  };

  const save = async () => {
    setState({ status: 'saving', message: '' });
    try {
      const changedFloors = applyRoomDetails(floors, plan.changes);
      // One floor at a time: each save is checked and logged like a save in the Map Editor.
      for (const floor of changedFloors) {
        // eslint-disable-next-line no-await-in-loop
        await saveFloorTopology(floor.floor_number, floor.topology);
      }
      setState({
        status: 'done',
        message: `Saved ${plural(plan.changes.length, 'place')} on ${plural(changedFloors.length, 'floor')}${mode === 'demo' ? ' (demo session only)' : ''}. Publish on the Dashboard to show visitors.`,
      });
      setPlan(null);
    } catch (error) {
      setState({ status: 'error', message: `Some changes may not be saved: ${messageOf(error)}` });
    }
  };

  return (
    <Card title="Room details from a spreadsheet" icon={FileSpreadsheet} className="mb-6">
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          {`Update names, room numbers, categories, departments and search keywords of all ${plural(placeCount, 'place')} at once. Download the current details, edit them in Excel or Google Sheets, save as CSV and upload.`}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="Room details CSV file"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            // eslint-disable-next-line no-param-reassign
            event.target.value = '';
            readFile(file);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <a href={href} download={`pathgrid-rooms-${slug(building?.building_id)}.csv`} className={BUTTON.secondary}>
            <Download aria-hidden="true" className="h-4 w-4" />
            Download current details
          </a>
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={BUTTON.secondary}>
            <FileUp aria-hidden="true" className="h-4 w-4" />
            Upload edited file
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Keep the ID column so each row finds its place. A blank cell clears that detail; leave a column out to keep it as it is. Separate keywords with “;”.
        </p>

        {plan && (
          <section aria-label="Changes to review" className="space-y-3 rounded-lg border border-slate-200 p-3">
            <p className="font-semibold text-slate-900">
              {plan.changes.length > 0
                ? `${plan.name}: ${plural(plan.changes.length, 'place')} will change${plan.unchanged > 0 ? `, ${plan.unchanged} unchanged` : ''}.`
                : `${plan.name}: nothing to change.`}
            </p>
            {plan.changes.length > 0 && (
              <ul aria-label="Places that will change" className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-100">
                {plan.changes.map((change) => (
                  <li key={change.nodeId} aria-label={change.label} className="px-3 py-2">
                    <p className="font-medium text-slate-900">{change.label}</p>
                    <ul className="mt-0.5 list-disc pl-5 text-slate-700">
                      {change.lines.map((line) => <li key={line}>{line}</li>)}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
            {plan.problems.length > 0 && (
              <div className="rounded-lg bg-amber-50 p-3 text-amber-950">
                <p className="font-semibold">{`${plural(plan.problems.length, 'row')} need attention (not applied):`}</p>
                <ul className="mt-1 list-disc pl-5">
                  {plan.problems.slice(0, 15).map((problem) => <li key={problem}>{problem}</li>)}
                </ul>
                {plan.problems.length > 15 && <p className="mt-1 text-xs">{`…and ${plan.problems.length - 15} more.`}</p>}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={save} disabled={busy || plan.changes.length === 0} className={BUTTON.primary}>
                {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
                {`Save ${plural(plan.changes.length, 'change')}`}
              </button>
              <button type="button" onClick={() => setPlan(null)} disabled={busy} className={BUTTON.secondary}>
                <X aria-hidden="true" className="h-4 w-4" />
                Cancel
              </button>
            </div>
          </section>
        )}

        {state.status === 'done' && <p role="status" className="font-medium text-emerald-800">{state.message}</p>}
        {state.status === 'error' && <ErrorNotice message={state.message} />}
      </div>
    </Card>
  );
}
