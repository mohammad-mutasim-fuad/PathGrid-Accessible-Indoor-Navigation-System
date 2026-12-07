import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import {
  CalendarDays, Download, FileUp, LoaderCircle, Save, Trash, X,
} from 'lucide-react';
import { useAdminData } from './AdminDataContext';
import { BUTTON, Card, ErrorNotice } from './AdminUi';
import { describeFirestoreError } from '../../services/adminService';
import { matchRooms, parseTimetableCsv, TEMPLATE_CSV } from '../../services/timetable';

const messageOf = (error) => (error?.code ? describeFirestoreError(error) : error?.message ?? 'Something went wrong.');
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const MAX_CSV_BYTES = 2 * 1024 * 1024;

const readText = (file) => (typeof file.text === 'function'
  ? file.text()
  : new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  }));

/**
 * Dashboard card for "find my class": upload a timetable CSV, check the
 * preview (rows with problems, rooms not found on the map), then save.
 * Visitors can then search for a course code.
 */
export default function TimetableCard() {
  const {
    floors, getTimetable, saveTimetable, removeTimetable, mode,
  } = useAdminData();
  const inputRef = useRef(null);
  const [current, setCurrent] = useState(null);
  const [preview, setPreview] = useState(null);
  const [state, setState] = useState({ status: 'idle', message: '' });
  const busy = state.status === 'saving';
  const demoNote = mode === 'demo' ? ' (demo session only)' : '';

  const load = useCallback(() => {
    getTimetable().then(setCurrent).catch(() => setCurrent([]));
  }, [getTimetable]);
  useEffect(load, [load]);

  const courseCount = (entries) => new Set((entries ?? []).map((e) => e.code)).size;

  const readFile = async (file) => {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setState({ status: 'error', message: 'This file is larger than 2 MB. Is it the right file?' });
      return;
    }
    try {
      const { rows, errors } = parseTimetableCsv(await readText(file));
      const { entries, unmatched } = matchRooms(rows, floors);
      setPreview({
        name: file.name, entries, unmatched, errors,
      });
      setState({ status: 'idle', message: '' });
    } catch {
      setState({ status: 'error', message: 'This file could not be read. Save it as CSV and try again.' });
    }
  };

  const save = async () => {
    setState({ status: 'saving', message: '' });
    try {
      await saveTimetable(preview.entries);
      setState({ status: 'done', message: `Saved ${plural(courseCount(preview.entries), 'course')}, ${plural(preview.entries.length, 'class session')}. Visitors can now search for them${demoNote}.` });
      setPreview(null);
      load();
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const remove = async () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm('Remove the timetable? Visitors will no longer find classes by course code.')) return;
    setState({ status: 'saving', message: '' });
    try {
      await removeTimetable();
      setState({ status: 'done', message: `Timetable removed${demoNote}.` });
      load();
    } catch (error) {
      setState({ status: 'error', message: messageOf(error) });
    }
  };

  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`;

  return (
    <Card title="Find my class (timetable)" icon={CalendarDays} className="mb-6">
      <div className="space-y-4 text-sm">
        <p className="text-slate-700">
          {current === null && 'Loading…'}
          {current?.length === 0 && 'No timetable yet. Upload one so visitors can type a course code (e.g. “CSE 101”) and be guided to its room.'}
          {current?.length > 0 && `Visitors can search ${plural(courseCount(current), 'course')} (${plural(current.length, 'class session')}) by course code.`}
        </p>

        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="Timetable CSV file"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            // eslint-disable-next-line no-param-reassign
            event.target.value = '';
            readFile(file);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className={BUTTON.secondary}>
            <FileUp aria-hidden="true" className="h-4 w-4" />
            {current?.length > 0 ? 'Upload a new timetable' : 'Upload timetable (CSV)'}
          </button>
          <a href={templateHref} download="pathgrid-timetable-template.csv" className={BUTTON.secondary}>
            <Download aria-hidden="true" className="h-4 w-4" />
            Download template
          </a>
          {current?.length > 0 && (
            <button type="button" onClick={remove} disabled={busy} className={`${BUTTON.secondary} text-red-800 hover:bg-red-50`}>
              <Trash aria-hidden="true" className="h-4 w-4" />
              Remove
            </button>
          )}
        </div>
        <p className="text-xs text-slate-500">
          Columns: course code, course title (optional), room (room number or name as on the map), day (e.g. “Mon” or “Tue/Thu”), start, end. Export from your spreadsheet as CSV.
        </p>

        {preview && (
          <section aria-label="Timetable preview" className="space-y-3 rounded-lg border border-slate-200 p-3">
            <p className="font-semibold text-slate-900">
              {`${preview.name}: ${plural(courseCount(preview.entries), 'course')}, ${plural(preview.entries.length, 'class session')} ready.`}
            </p>
            {preview.unmatched.length > 0 && (
              <div className="rounded-lg bg-amber-50 p-3 text-amber-950">
                <p className="font-semibold">{`${plural(preview.unmatched.length, 'room')} not found on the map (those classes are left out):`}</p>
                <ul className="mt-1 list-disc pl-5">
                  {preview.unmatched.slice(0, 10).map((u) => <li key={u.room}>{`“${u.room}” (row${u.lines.length === 1 ? '' : 's'} ${u.lines.slice(0, 5).join(', ')}${u.lines.length > 5 ? '…' : ''})`}</li>)}
                </ul>
                <p className="mt-1 text-xs">Use the room number or name exactly as on the map, or give the place a room number in the Map Editor.</p>
              </div>
            )}
            {preview.errors.length > 0 && (
              <div className="rounded-lg bg-red-50 p-3 text-red-900">
                <p className="font-semibold">{`${plural(preview.errors.length, 'row')} could not be read:`}</p>
                <ul className="mt-1 list-disc pl-5">
                  {preview.errors.slice(0, 10).map((e) => <li key={e}>{e}</li>)}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={save} disabled={busy || preview.entries.length === 0} className={BUTTON.primary}>
                {busy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />}
                {current?.length > 0 ? 'Replace the timetable' : 'Save timetable'}
              </button>
              <button type="button" onClick={() => setPreview(null)} disabled={busy} className={BUTTON.secondary}>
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
