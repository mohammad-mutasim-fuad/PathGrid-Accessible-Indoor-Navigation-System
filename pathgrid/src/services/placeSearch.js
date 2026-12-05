/**
 * Visitor search over places (roadmap step 8): "301", "chem", "dean",
 * "pharmacy", "library". Matches the name, room number, category,
 * department, search keywords and building, ignoring case and accents, and
 * ranks exact and prefix matches first. Pure, no React.
 */

/** Lower-case, accent-free, punctuation-insensitive form of a string. */
export const normalize = (text) => String(text ?? '')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const words = (text) => normalize(text).split(' ').filter(Boolean);

// Points per field when a query word matches it; exact > word prefix > inside.
const FIELD_WEIGHTS = {
  roomNumber: 12,
  name: 10,
  keywords: 8,
  categoryLabel: 6,
  department: 5,
  buildingName: 3,
};

const scoreWord = (queryWord, fieldText) => {
  if (!fieldText) return 0;
  if (fieldText === queryWord) return 3;
  const fieldWords = fieldText.split(' ');
  if (fieldWords.includes(queryWord)) return 2.5;
  if (fieldWords.some((w) => w.startsWith(queryWord))) return 2;
  if (queryWord.length >= 3 && fieldText.includes(queryWord)) return 1;
  return 0;
};

/**
 * Ranks `locations` (from routeUtils.getSelectableLocations) for `query`.
 * Every query word must match some field. Ties keep building/floor order.
 *
 * @returns {{ location: object, score: number, matched: string[] }[]}
 */
export const searchPlaces = (locations, query, { limit = 8 } = {}) => {
  const queryWords = words(query);
  if (queryWords.length === 0) return [];
  const results = [];
  (locations ?? []).forEach((location, index) => {
    const fields = {
      roomNumber: normalize(location.roomNumber),
      name: normalize(location.name),
      keywords: normalize((location.keywords ?? []).join(' ')),
      categoryLabel: normalize(location.categoryLabel),
      department: normalize(location.department),
      buildingName: normalize(location.buildingName),
    };
    let score = 0;
    const matched = new Set();
    const allMatch = queryWords.every((queryWord) => {
      let best = 0;
      let bestField = null;
      Object.entries(fields).forEach(([field, text]) => {
        const s = scoreWord(queryWord, text) * FIELD_WEIGHTS[field];
        if (s > best) {
          best = s;
          bestField = field;
        }
      });
      if (best === 0) return false;
      score += best;
      matched.add(bestField);
      return true;
    });
    if (allMatch) {
      // A whole-name match beats a single matching word.
      if (fields.name === queryWords.join(' ') || fields.roomNumber === queryWords.join(' ')) score += 15;
      results.push({
        location, score, matched: [...matched], index,
      });
    }
  });
  return results
    .sort((a, b) => (b.score - a.score) || (a.index - b.index))
    .slice(0, limit)
    .map(({ location, score, matched }) => ({ location, score, matched }));
};

/** One-line context for a result: "Lab · Room 301 · Library, Floor 2". */
export const describePlace = (location) => [
  location.categoryLabel,
  location.roomNumber && !String(location.label ?? '').includes(location.roomNumber) ? `Room ${location.roomNumber}` : null,
  location.buildingName ? `${location.buildingName}, Floor ${location.floor}` : `Floor ${location.floor}`,
].filter(Boolean).join(' · ');
