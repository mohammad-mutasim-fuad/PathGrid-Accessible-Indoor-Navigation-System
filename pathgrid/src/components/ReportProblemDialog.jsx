import { useId, useRef, useState } from 'react';
import {
  CircleCheck, Flag, LoaderCircle, Send, X,
} from 'lucide-react';
import {
  buildReport, canSendReport, loadSentTimes, MAX_CONTACT_LENGTH, MAX_MESSAGE_LENGTH, recordSent, REPORT_CATEGORIES, validateReport,
} from '../services/reports';
import useDialogFocus from '../hooks/useDialogFocus';

const defaultSubmit = async (report) => (await import('../services/dbService')).submitReport(report);

const field = 'w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-700 focus:outline-none focus-visible:ring-3 focus-visible:ring-blue-200';

/**
 * "Report a problem" for visitors: what kind of problem, a description,
 * optionally the place (the chosen start or destination) and a contact.
 * Goes to the building's admins (Reports inbox). No sign-in.
 *
 * @param {object} props
 * @param {string} props.buildingId
 * @param {{ id, name, floor, buildingId? }[]} [props.places] - places the visitor picked, offered as "where"
 * @param {() => void} props.onClose
 * @param {(report: object) => Promise<void>} [props.submit] - injectable for tests
 */
export default function ReportProblemDialog({
  buildingId, places = [], onClose, submit = defaultSubmit,
}) {
  const ids = {
    title: useId(), category: useId(), message: useId(), place: useId(), contact: useId(),
  };
  const dialogRef = useRef(null);
  const [category, setCategory] = useState('');
  const [message, setMessage] = useState('');
  const [placeId, setPlaceId] = useState(places[0]?.id ?? '');
  const [contact, setContact] = useState('');
  const [state, setState] = useState({ status: 'idle', message: '' });

  const trapTab = useDialogFocus(dialogRef);

  const send = async (event) => {
    event.preventDefault();
    const errors = validateReport({ category, message, contact });
    if (errors.length > 0) {
      setState({ status: 'error', message: errors.join(' ') });
      return;
    }
    if (!canSendReport(loadSentTimes())) {
      setState({ status: 'error', message: 'You have sent several reports in the last hour. Please try again later.' });
      return;
    }
    setState({ status: 'sending', message: '' });
    try {
      const place = places.find((p) => p.id === placeId) ?? null;
      // A place belongs to its own building (on a campus, maybe not the one on screen).
      await submit(buildReport({ category, message, contact }, { buildingId: place?.buildingId ?? buildingId, place, page: window.location.href }));
      recordSent();
      setState({ status: 'sent', message: '' });
    } catch {
      setState({ status: 'error', message: 'Your report could not be sent. Check your connection and try again.' });
    }
  };

  const sending = state.status === 'sending';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/70 sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !sending) {
            event.stopPropagation();
            onClose();
          }
          trapTab(event);
        }}
        className="flex max-h-full w-full max-w-md flex-col overflow-y-auto rounded-t-3xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl focus:outline-none sm:rounded-3xl"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id={ids.title} className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <Flag aria-hidden="true" className="h-5 w-5 text-blue-700" />
            Report a problem
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-blue-700"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        {state.status === 'sent' ? (
          <div className="space-y-4">
            <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 font-medium text-emerald-900">
              <CircleCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
              Thank you. Your report was sent to the people who look after this map.
            </p>
            <button type="button" onClick={onClose} className="flex min-h-12 w-full items-center justify-center rounded-xl bg-blue-700 font-bold text-white hover:bg-blue-800">
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={send} noValidate className="space-y-4">
            <div>
              <label htmlFor={ids.category} className="mb-1 block font-semibold text-slate-800">What went wrong?</label>
              <select id={ids.category} className={`${field} h-12`} value={category} onChange={(event) => setCategory(event.target.value)} disabled={sending}>
                <option value="">Choose…</option>
                {REPORT_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={ids.message} className="mb-1 block font-semibold text-slate-800">Tell us more</label>
              <textarea
                id={ids.message}
                rows={4}
                maxLength={MAX_MESSAGE_LENGTH}
                className={`${field} py-2`}
                value={message}
                placeholder="e.g. The door on the way to room 204 was locked."
                onChange={(event) => setMessage(event.target.value)}
                disabled={sending}
              />
            </div>
            {places.length > 0 && (
              <div>
                <label htmlFor={ids.place} className="mb-1 block font-semibold text-slate-800">Where? (optional)</label>
                <select id={ids.place} className={`${field} h-12`} value={placeId} onChange={(event) => setPlaceId(event.target.value)} disabled={sending}>
                  <option value="">Not about one place</option>
                  {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            <div>
              <label htmlFor={ids.contact} className="mb-1 block font-semibold text-slate-800">Your email or phone (optional)</label>
              <input
                id={ids.contact}
                className={`${field} h-12`}
                value={contact}
                maxLength={MAX_CONTACT_LENGTH}
                autoComplete="email"
                onChange={(event) => setContact(event.target.value)}
                disabled={sending}
              />
              <p className="mt-1 text-xs text-slate-600">Only if you want a reply. Only the map’s admins can see it.</p>
            </div>
            {state.status === 'error' && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 font-medium text-red-900">{state.message}</p>}
            <button type="submit" disabled={sending} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 font-bold text-white hover:bg-blue-800 disabled:opacity-60">
              {sending ? <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" /> : <Send aria-hidden="true" className="h-5 w-5" />}
              {sending ? 'Sending…' : 'Send report'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
