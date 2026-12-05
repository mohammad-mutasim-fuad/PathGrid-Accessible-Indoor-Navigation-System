/**
 * Room categories and labelling rules (roadmap step 4).
 *
 * Places (room, restroom and entrance nodes) can carry optional details:
 *   room_number  "301", "B-12"
 *   category     one of the ids below
 *   department   free text
 *   keywords     string[] of extra search terms ("Dean", "Dr. Rahman")
 *   hidden       true = routable but not offered to visitors (storage, plant rooms)
 *
 * The list covers universities, hospitals and malls; anything else can be
 * described with the name and keywords.
 */

export const ROOM_CATEGORY_GROUPS = Object.freeze([
  {
    id: 'teaching',
    label: 'Teaching & study',
    categories: [
      { id: 'classroom', label: 'Classroom' },
      { id: 'lecture_hall', label: 'Lecture hall' },
      { id: 'seminar_room', label: 'Seminar room' },
      { id: 'lab', label: 'Laboratory' },
      { id: 'computer_lab', label: 'Computer lab' },
      { id: 'library', label: 'Library' },
      { id: 'study_area', label: 'Study area' },
    ],
  },
  {
    id: 'offices',
    label: 'Offices & services',
    categories: [
      { id: 'office', label: 'Office' },
      { id: 'meeting_room', label: 'Meeting room' },
      { id: 'reception', label: 'Reception' },
      { id: 'info_desk', label: 'Information desk' },
      { id: 'student_services', label: 'Student services' },
    ],
  },
  {
    id: 'health',
    label: 'Health care',
    categories: [
      { id: 'ward', label: 'Ward' },
      { id: 'clinic', label: 'Clinic / consultation room' },
      { id: 'emergency', label: 'Emergency' },
      { id: 'pharmacy', label: 'Pharmacy' },
      { id: 'imaging', label: 'X-ray & imaging' },
      { id: 'medical_lab', label: 'Medical laboratory' },
      { id: 'waiting_area', label: 'Waiting area' },
    ],
  },
  {
    id: 'shops',
    label: 'Shops & food',
    categories: [
      { id: 'shop', label: 'Shop' },
      { id: 'food', label: 'Restaurant / café' },
      { id: 'food_court', label: 'Food court' },
      { id: 'atm', label: 'ATM / bank' },
    ],
  },
  {
    id: 'facilities',
    label: 'Facilities',
    categories: [
      { id: 'auditorium', label: 'Auditorium' },
      { id: 'prayer_room', label: 'Prayer room' },
      { id: 'first_aid', label: 'First aid' },
      { id: 'lounge', label: 'Lounge' },
      { id: 'gym', label: 'Gym / sports' },
      { id: 'lockers', label: 'Lockers' },
      { id: 'parking', label: 'Parking' },
    ],
  },
  {
    id: 'restrooms',
    label: 'Restrooms',
    categories: [
      { id: 'restroom_men', label: 'Men' },
      { id: 'restroom_women', label: 'Women' },
      { id: 'restroom_all_gender', label: 'All-gender' },
      { id: 'restroom_accessible', label: 'Accessible' },
    ],
  },
  {
    id: 'staff',
    label: 'Staff only',
    categories: [
      { id: 'storage', label: 'Storage', staffOnly: true },
      { id: 'utility', label: 'Plant / utility room', staffOnly: true },
      { id: 'server_room', label: 'Server room', staffOnly: true },
    ],
  },
]);

const CATEGORY_BY_ID = new Map(ROOM_CATEGORY_GROUPS.flatMap((group) => group.categories
  .map((category) => [category.id, { ...category, group: group.id }])));

/** Node types that are "places" people look for and label. */
export const PLACE_TYPES = Object.freeze(['room', 'restroom', 'entrance']);

export const isPlace = (node) => PLACE_TYPES.includes(node?.type);

export const getCategory = (id) => CATEGORY_BY_ID.get(id) ?? null;

export const categoryLabel = (id) => CATEGORY_BY_ID.get(id)?.label ?? '';

/** Category groups that make sense for a node type (none for entrances). */
export const categoryGroupsForType = (type) => {
  if (type === 'restroom') return ROOM_CATEGORY_GROUPS.filter((group) => group.id === 'restrooms');
  if (type === 'room') return ROOM_CATEGORY_GROUPS.filter((group) => group.id !== 'restrooms');
  return [];
};

/** A short list of one-click categories for the labelling queue. */
export const QUICK_CATEGORIES = Object.freeze({
  room: ['classroom', 'office', 'lab', 'lecture_hall', 'shop', 'ward', 'storage'],
  restroom: ['restroom_men', 'restroom_women', 'restroom_all_gender', 'restroom_accessible'],
  entrance: [],
});

/** Names the editor or scanner gives automatically: these still need a real name. */
const PLACEHOLDER_NAME = /^(Room|Entrance|New room|New entrance|Restroom|Doorway|Walkway point|New node)(\s+\d+)?$/i;

/** True when a place still has an automatic or empty name. */
export const needsName = (node) => isPlace(node)
  && (typeof node.name !== 'string' || node.name.trim() === '' || PLACEHOLDER_NAME.test(node.name.trim()));

const MIN_ROW_TOLERANCE = 40;

/**
 * Places in reading order: rows top to bottom (a new row starts when a place
 * is more than the row tolerance below the row's top: 40 map units, or 4% of
 * the places' vertical spread on large plans), then left to right.
 */
export const placesInReadingOrder = (nodes) => {
  const byY = (nodes ?? []).filter(isPlace).slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const spread = byY.length > 1 ? byY[byY.length - 1].y - byY[0].y : 0;
  const tolerance = Math.max(MIN_ROW_TOLERANCE, spread * 0.04);
  const rows = [];
  byY.forEach((node) => {
    const row = rows[rows.length - 1];
    if (row && node.y - row.top <= tolerance) row.nodes.push(node);
    else rows.push({ top: node.y, nodes: [node] });
  });
  return rows.flatMap((row) => row.nodes.sort((a, b) => (a.x - b.x) || a.id.localeCompare(b.id)));
};

/** The next place after `currentId` (wrapping around) that still needs a name, or null. */
export const nextUnnamedPlace = (nodes, currentId = null) => {
  const ordered = placesInReadingOrder(nodes);
  const start = Math.max(0, ordered.findIndex((node) => node.id === currentId) + 1);
  for (let k = 0; k < ordered.length; k += 1) {
    const node = ordered[(start + k) % ordered.length];
    if (needsName(node) && node.id !== currentId) return node;
  }
  return null;
};

/** "Dean, Dr. Rahman ,, dean" -> ['Dean', 'Dr. Rahman'] (trimmed, case-insensitively unique). */
export const parseKeywords = (text) => {
  const seen = new Set();
  return String(text ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const key = part.toLowerCase();
      if (!part || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

export const formatKeywords = (keywords) => (Array.isArray(keywords) ? keywords.join(', ') : '');

/**
 * Visitor-facing name: the name plus the room number when the name does not
 * already contain it, e.g. "Chemistry Lab · 301".
 */
export const placeDisplayName = (node) => {
  const name = (typeof node?.name === 'string' && node.name.trim()) || node?.id || '';
  const number = typeof node?.room_number === 'string' ? node.room_number.trim() : '';
  return number && !name.toLowerCase().includes(number.toLowerCase()) ? `${name} · ${number}` : name;
};
