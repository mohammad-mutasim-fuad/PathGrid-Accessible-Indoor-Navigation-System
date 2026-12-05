import { useId } from 'react';
import { Building2 } from 'lucide-react';

/**
 * Building switcher shown on campus maps (roadmap step 7). Buildings the
 * current route passes through are marked so visitors can follow it.
 *
 * @param {object} props
 * @param {{ id: string, name: string }[]} props.buildings
 * @param {string} props.activeBuildingId
 * @param {(id: string) => void} props.onBuildingChange
 * @param {string[]} [props.routeBuildingIds]
 */
export default function BuildingPicker({
  buildings, activeBuildingId, onBuildingChange, routeBuildingIds = [],
}) {
  const id = useId();
  if (!buildings || buildings.length < 2) return null;
  const onRoute = new Set(routeBuildingIds);
  return (
    <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 shadow-lg">
      <Building2 aria-hidden="true" className="h-5 w-5 shrink-0 text-blue-700" />
      <label htmlFor={id} className="sr-only">Building</label>
      <select
        id={id}
        value={activeBuildingId ?? ''}
        onChange={(event) => onBuildingChange(event.target.value)}
        className="h-9 max-w-56 rounded-lg border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900 focus:border-blue-700 focus:outline-none focus-visible:ring-3 focus-visible:ring-blue-200"
      >
        {buildings.map((building) => (
          <option key={building.id} value={building.id}>
            {`${building.name}${onRoute.has(building.id) ? ' (on your route)' : ''}`}
          </option>
        ))}
      </select>
    </div>
  );
}
