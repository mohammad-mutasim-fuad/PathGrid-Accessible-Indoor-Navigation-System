import {
  useEffect, useId, useRef, useState,
} from 'react';
import { Link2, Layers } from 'lucide-react';
import { BUTTON, Card, INPUT } from './AdminUi';

const suggestionKey = (s) => `${s.node.id}>${s.targets.map((t) => `${t.floor}:${t.node.id}`).join(',')}`;

/**
 * "Suggested floor links" (roadmap step 5): staircases/elevators on this
 * floor that sit on top of a same-type node on another floor. Link applies
 * one suggestion; Link all applies them one at a time, re-planning from the
 * updated floor after each, so earlier links never make later plans stale.
 * Changes to other floors are saved together with this floor.
 */
export default function VerticalSuggestionsPanel({
  floorNumber, suggestions, unlinkedCount, maxMeters, onMaxMetersChange, onApply,
}) {
  const distanceId = useId();
  const [autoLinking, setAutoLinking] = useState(false);
  const attemptedRef = useRef(new Set());

  useEffect(() => {
    if (!autoLinking) return;
    const next = suggestions.find((s) => !s.error && !attemptedRef.current.has(suggestionKey(s)));
    if (!next) {
      setAutoLinking(false);
      return;
    }
    attemptedRef.current.add(suggestionKey(next));
    onApply(next);
  }, [autoLinking, suggestions, onApply]);

  const linkable = suggestions.filter((s) => !s.error);
  if (suggestions.length === 0 && unlinkedCount === 0) return null;

  return (
    <Card title="Suggested floor links" icon={Layers}>
      <div className="space-y-3 text-sm">
        {unlinkedCount > 0 && (
          <p className="text-amber-800">
            {`${unlinkedCount} staircase${unlinkedCount === 1 ? '' : 's'}/elevator${unlinkedCount === 1 ? '' : 's'} on Floor ${floorNumber} ${unlinkedCount === 1 ? 'is' : 'are'} not linked to any other floor.`}
          </p>
        )}
        <div className="flex items-end gap-2">
          <div className="w-28">
            <label htmlFor={distanceId} className="mb-1 block font-medium text-slate-700">Within (m)</label>
            <input
              id={distanceId}
              type="number"
              min="0.5"
              max="50"
              step="0.5"
              value={maxMeters}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value) && value > 0) onMaxMetersChange(value);
              }}
              className={INPUT}
            />
          </div>
          <p className="pb-2 text-xs text-slate-500">Same-type stairs or elevators this close on another floor.</p>
        </div>

        {suggestions.length === 0 ? (
          <p className="text-slate-600">No matches nearby. Link them by hand from Node properties, or increase the distance.</p>
        ) : (
          <ul aria-label="Suggested links" className="space-y-2">
            {suggestions.map((s) => (
              <li key={suggestionKey(s)} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                <p className="font-medium text-slate-900">{s.node.name ?? s.node.id}</p>
                <p className="text-slate-700">
                  {s.targets.map((t) => `Floor ${t.floor}: ${t.node.name ?? t.node.id} (${t.distanceMeters} m)`).join(' · ')}
                </p>
                {s.error ? (
                  <p className="mt-1 text-xs text-red-800">{s.error}</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => onApply(s)}
                    aria-label={`Link ${s.node.name ?? s.node.id}`}
                    className={`${BUTTON.secondary} mt-2 h-8`}
                  >
                    <Link2 aria-hidden="true" className="h-4 w-4" />
                    Link
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {linkable.length > 1 && (
          <button
            type="button"
            onClick={() => {
              attemptedRef.current = new Set();
              setAutoLinking(true);
            }}
            disabled={autoLinking}
            className={BUTTON.primary}
          >
            <Link2 aria-hidden="true" className="h-4 w-4" />
            {`Link all (${linkable.length})`}
          </button>
        )}
        <p className="text-xs text-slate-500">{`Links are saved when you save Floor ${floorNumber}.`}</p>
      </div>
    </Card>
  );
}
