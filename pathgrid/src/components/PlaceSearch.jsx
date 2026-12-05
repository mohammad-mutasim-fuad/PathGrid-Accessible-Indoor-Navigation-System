import { useId, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { describePlace, searchPlaces } from '../services/placeSearch';

/**
 * "Find a place" search (roadmap step 8): an accessible combobox over the
 * selectable places. Type a room number, name, category, department or
 * keyword; Arrow keys move, Enter picks, Escape closes.
 *
 * @param {object} props
 * @param {object[]} props.locations - from routeUtils.getSelectableLocations()
 * @param {(id: string) => void} props.onSelect
 */
export default function PlaceSearch({ locations, onSelect }) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  const results = useMemo(() => searchPlaces(locations, query), [locations, query]);
  const showList = open && query.trim() !== '';
  const optionId = (index) => `${listId}-option-${index}`;

  const choose = (location) => {
    onSelect(location.id);
    setQuery('');
    setOpen(false);
    setActive(0);
    setAnnouncement(`Destination set to ${location.label ?? location.name}.`);
  };

  return (
    <div className="relative">
      <label htmlFor={inputId} className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
        <Search aria-hidden="true" className="h-4 w-4" />
        Find a place
      </label>
      <input
        id={inputId}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList && results.length > 0}
        aria-controls={listId}
        aria-activedescendant={showList && results.length > 0 ? optionId(active) : undefined}
        autoComplete="off"
        value={query}
        placeholder="Room number, name, department…"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(0);
          setAnnouncement('');
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && results.length > 0) {
            event.preventDefault();
            setOpen(true);
            setActive((i) => (i + 1) % results.length);
          } else if (event.key === 'ArrowUp' && results.length > 0) {
            event.preventDefault();
            setActive((i) => (i - 1 + results.length) % results.length);
          } else if (event.key === 'Enter' && showList && results.length > 0) {
            event.preventDefault();
            choose(results[Math.min(active, results.length - 1)].location);
          } else if (event.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-12 w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-base text-slate-900 focus:border-blue-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-blue-200"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Matching places"
        hidden={!showList || results.length === 0}
        className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-300 bg-white py-1 shadow-xl"
      >
        {results.map(({ location }, index) => (
          <li
            key={location.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            // mousedown (not click) so choosing does not lose focus first and close the list
            onMouseDown={(event) => {
              event.preventDefault();
              choose(location);
            }}
            onMouseEnter={() => setActive(index)}
            className={`cursor-pointer px-3 py-2 ${index === active ? 'bg-blue-50' : ''}`}
          >
            <span className="block font-semibold text-slate-900">{location.label ?? location.name}</span>
            <span className="block text-sm text-slate-600">{describePlace(location)}</span>
          </li>
        ))}
      </ul>
      {showList && results.length === 0 && (
        <p className="mt-1 text-sm text-slate-600">{`No places match “${query.trim()}”.`}</p>
      )}
      <p role="status" className="sr-only">{announcement}</p>
    </div>
  );
}
