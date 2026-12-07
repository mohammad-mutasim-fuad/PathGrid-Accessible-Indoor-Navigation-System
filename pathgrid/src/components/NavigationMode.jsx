import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Flag, QrCode, Volume2, VolumeX, X,
} from 'lucide-react';
import { maneuverIcon } from './maneuverIcons';
import { ROUTE_PANEL_ID } from './RoomSelector';
import { formatDistance } from '../services/routeUtils';
import {
  formatDuration, remainingDistance, remainingSeconds, spokenInstruction,
} from '../services/navigationSteps';
import {
  isSpeechSupported, loadReadAloud, saveReadAloud, speak, stopSpeaking,
} from '../services/speech';

const bigButton = 'flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl px-4 text-base font-bold focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-40';

/** Keeps the screen on while navigating, where the browser allows it. */
const useWakeLock = () => {
  useEffect(() => {
    let lock = null;
    let released = false;
    navigator.wakeLock?.request?.('screen')
      .then((sentinel) => {
        if (released) sentinel.release?.();
        else lock = sentinel;
      })
      .catch(() => {});
    return () => {
      released = true;
      lock?.release?.();
    };
  }, []);
};

/**
 * Turn-by-turn navigation: one step at a time, in large type, with the map
 * following along (the page moves the map to each step's floor and spot).
 * Arrow keys or the big buttons move between steps; "Read aloud" speaks
 * each step; screen readers hear every step through a live region.
 *
 * @param {object} props
 * @param {object[]} props.steps - from navigationSteps.buildNavigationSteps
 * @param {number} props.index - current step
 * @param {(index: number) => void} props.onIndexChange
 * @param {() => void} props.onExit
 * @param {string} props.destinationName
 * @param {boolean} [props.wheelchair]
 * @param {() => void} [props.onScanSign] - "Lost?": scan the nearest sign to re-locate
 */
export default function NavigationMode({
  steps, index, onIndexChange, onExit, destinationName, wheelchair = false, onScanSign,
}) {
  const [readAloud, setReadAloud] = useState(() => isSpeechSupported() && loadReadAloud());
  const headingRef = useRef(null);
  useWakeLock();

  const step = steps[index];
  const isLast = index >= steps.length - 1;
  const arrived = step?.maneuver === 'arrive';
  const Icon = arrived ? Flag : maneuverIcon(step?.maneuver);
  const metresLeft = remainingDistance(steps, index);
  const timeLeft = formatDuration(remainingSeconds(steps, index, { wheelchair }));

  // Read each new step aloud (when chosen); stop speaking when leaving.
  useEffect(() => {
    if (readAloud && step) speak(spokenInstruction(step));
  }, [readAloud, step]);
  useEffect(() => () => stopSpeaking(), []);

  // Focus the instruction when navigation starts, so keyboard and screen reader users land on it.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Arrow keys step through the route; Escape ends navigation.
  useEffect(() => {
    const onKey = (event) => {
      if (event.target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) return;
      if (event.key === 'ArrowRight' && !isLast) onIndexChange(index + 1);
      else if (event.key === 'ArrowLeft' && index > 0) onIndexChange(index - 1);
      else if (event.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, isLast, onIndexChange, onExit]);

  const toggleReadAloud = () => {
    const next = !readAloud;
    setReadAloud(next);
    saveReadAloud(next);
    if (!next) stopSpeaking();
  };

  if (!step) return null;

  return (
    <section
      id={ROUTE_PANEL_ID}
      tabIndex={-1}
      aria-label="Navigation"
      className="focus:outline-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 rounded-t-3xl border-t border-slate-300 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 shadow-[0_-8px_30px_rgba(15,23,42,0.18)] md:relative md:inset-auto md:h-full md:w-96 md:shrink-0 md:rounded-none md:border-t-0 md:border-r md:shadow-lg"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-600">
          {arrived ? `Destination: ${destinationName}` : `Step ${index + 1} of ${steps.length} · to ${destinationName}`}
        </p>
        <button
          type="button"
          onClick={onExit}
          className="flex h-11 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-blue-700"
        >
          <X aria-hidden="true" className="h-5 w-5" />
          End
        </button>
      </div>

      <div className={`flex items-start gap-4 rounded-2xl p-4 ${arrived ? 'bg-emerald-50' : 'bg-blue-50'}`}>
        <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white ${arrived ? 'bg-emerald-700' : 'bg-blue-700'}`}>
          <Icon aria-hidden="true" className="h-8 w-8" />
        </span>
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold leading-snug text-slate-900 focus:outline-none">
            {arrived ? `You have arrived at ${destinationName}` : step.instruction}
          </h2>
          {!arrived && step.distance > 0 && (
            <p className="mt-1 text-base font-semibold tabular-nums text-slate-700">{formatDistance(step.distance)}</p>
          )}
          {step.buildingName && !arrived && (
            <p className="mt-1 text-sm text-slate-600">{`${step.buildingName}${Number.isFinite(step.floor) && step.buildingId !== '__site__' ? `, Floor ${step.floor}` : ''}`}</p>
          )}
        </div>
      </div>

      {/* Screen readers hear every step as it changes. */}
      <p aria-live="polite" className="sr-only">
        {arrived ? `You have arrived at ${destinationName}.` : `Step ${index + 1} of ${steps.length}. ${spokenInstruction(step)}`}
      </p>

      {!arrived && (
        <p className="text-sm text-slate-700">
          <span className="font-semibold tabular-nums">{formatDistance(metresLeft)}</span>
          {` left · ${timeLeft}${wheelchair ? ' · step-free route' : ''}`}
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onIndexChange(index - 1)}
          disabled={index === 0}
          className={`${bigButton} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50 focus-visible:outline-blue-700`}
        >
          <ChevronLeft aria-hidden="true" className="h-6 w-6" />
          Previous
        </button>
        {arrived ? (
          <button type="button" onClick={onExit} className={`${bigButton} bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:outline-emerald-900`}>
            <Flag aria-hidden="true" className="h-5 w-5" />
            Done
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onIndexChange(index + 1)}
            disabled={isLast}
            className={`${bigButton} bg-blue-700 text-white hover:bg-blue-800 focus-visible:outline-blue-900`}
          >
            Next
            <ChevronRight aria-hidden="true" className="h-6 w-6" />
          </button>
        )}
      </div>

      {onScanSign && !arrived && (
        <button
          type="button"
          onClick={onScanSign}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 text-sm font-semibold text-blue-900 hover:bg-blue-100 focus-visible:outline-3 focus-visible:outline-blue-700"
        >
          <QrCode aria-hidden="true" className="h-5 w-5" />
          Lost? Scan the nearest sign
        </button>
      )}

      {isSpeechSupported() && (
        <button
          type="button"
          onClick={toggleReadAloud}
          aria-pressed={readAloud}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-blue-700"
        >
          {readAloud ? <Volume2 aria-hidden="true" className="h-5 w-5" /> : <VolumeX aria-hidden="true" className="h-5 w-5" />}
          {readAloud ? 'Reading steps aloud' : 'Read steps aloud'}
        </button>
      )}
    </section>
  );
}
