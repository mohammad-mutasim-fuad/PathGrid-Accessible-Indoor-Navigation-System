import {
  useEffect, useId, useMemo, useState,
} from 'react';
import { GraduationCap, Search } from 'lucide-react';
import { describePlace, searchPlaces } from '../services/placeSearch';
import { describeSession, searchCourses } from '../services/timetable';

/** How long a search must find nothing before it counts as "nothing found". */
const EMPTY_SEARCH_DELAY_MS = 1500;

/**
 * "Find a place" search (roadmap step 8): an accessible combobox over the
 * selectable places. Type a room number, name, category, department or
 * keyword; Arrow keys move, Enter picks, Escape closes.
 *
 * @param {object} props
 * Course codes from the timetable ("CSE 101") are listed first: choosing
 * one picks the room of its current or next class.
 *
 * @param {object[]} props.locations - from routeUtils.getSelectableLocations()
 * @param {(id: string) => void} props.onSelect
 * @param {{ buildingId: string, entries: object[] }[]} [props.timetables]
 * @param {(buildingId: string, nodeId: string) => string} [props.toLocationId] - timetable room -> location id
 * @param {(term: string, found: boolean) => void} [props.onSearchResult] - for anonymous usage numbers:
 *   a search that led to a choice, or one that found nothing (after a pause in typing)
 */
export default function PlaceSearch({
  locations, onSelect, timetables = [], toLocationId = (buildingId, nodeId) => nodeId, onSearchResult,
}) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [announcement, setAnnouncement] = useState('');

  const results = useMemo(() => {
    const byId = new Map((locations ?? []).map((location) => [location.id, location]));
    const now = new Date();
    const courses = searchCourses(timetables, query, { now })
      .map((course) => ({ course, location: byId.get(toLocationId(course.buildingId, course.session?.node_id)), now }))
      .filter((item) => item.location)
      .map((item) => ({ ...item, kind: 'course', key: `course:${item.course.buildingId}:${item.course.code}` }));
    const places = searchPlaces(locations, query, { limit: courses.length > 0 ? 5 : 8 })
      .map(({ location }) => ({ kind: 'place', location, key: `place:${location.id}` }));
    return [...courses, ...places];
  }, [locations, query, timetables, toLocationId]);
  const showList = open && query.trim() !== '';

  // A search that still finds nothing after a pause in typing is worth knowing about.
  const nothingFound = query.trim().length >= 2 && results.length === 0;
  useEffect(() => {
    if (!nothingFound || !onSearchResult) return undefined;
    const timer = setTimeout(() => onSearchResult(query, false), EMPTY_SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [nothingFound, query, onSearchResult]);
  const optionId = (index) => `${listId}-option-${index}`;

  const choose = (item) => {
    const { location } = item;
    if (query.trim()) onSearchResult?.(query, true);
    onSelect(location.id);
    setQuery('');
    setOpen(false);
    setActive(0);
    setAnnouncement(item.kind === 'course'
      ? `Destination set to ${location.label ?? location.name} for ${item.course.code} (${describeSession(item.course.session, item.now)}).`
      : `Destination set to ${location.label ?? location.name}.`);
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
        placeholder={timetables.length > 0 ? 'Room, name or course code…' : 'Room number, name, department…'}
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
            choose(results[Math.min(active, results.length - 1)]);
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
        {results.map((item, index) => (
          <li
            key={item.key}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            // mousedown (not click) so choosing does not lose focus first and close the list
            onMouseDown={(event) => {
              event.preventDefault();
              choose(item);
            }}
            onMouseEnter={() => setActive(index)}
            className={`cursor-pointer px-3 py-2 ${index === active ? 'bg-blue-50' : ''}`}
          >
            {item.kind === 'course' ? (
              <>
                <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <GraduationCap aria-hidden="true" className="h-4 w-4 text-blue-700" />
                  {`${item.course.code}${item.course.title ? ` · ${item.course.title}` : ''}`}
                </span>
                <span className="block text-sm text-slate-600">
                  {`${describeSession(item.course.session, item.now)} · ${item.location.label ?? item.location.name}, ${describePlace(item.location)}`}
                </span>
              </>
            ) : (
              <>
                <span className="block font-semibold text-slate-900">{item.location.label ?? item.location.name}</span>
                <span className="block text-sm text-slate-600">{describePlace(item.location)}</span>
              </>
            )}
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
