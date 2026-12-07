/**
 * Room details from a spreadsheet: download a building's places as CSV,
 * edit them in Excel or Google Sheets, upload, review the changes, save.
 *
 * Columns (recognised by name, any order):
 *   Floor, ID, Name, Room number, Category, Department, Keywords, Hidden
 *
 * Rows are matched to places by ID, else by room number, else by the
 * current name (a value shared by several places is never guessed).
 * A blank cell clears that detail (the downloaded file had it filled in);
 * a column left out of the file leaves that detail unchanged. A blank name
 * is never applied. Keywords are separated by ";" (or ",").
 *
 * Pure: no React, no Firebase.
 */
import { parseCsv, toCsv } from './csv';
import { normalize } from './placeSearch';
import {
  categoryGroupsForType, categoryLabel, getCategory, isPlace, parseKeywords,
} from './roomCategories';

export const DETAIL_FIELDS = Object.freeze(['name', 'room_number', 'category', 'department', 'keywords', 'hidden']);

const FIELD_LABELS = {
  name: 'name', room_number: 'room number', category: 'category', department: 'department', keywords: 'keywords', hidden: 'hidden',
};

const COLUMN_NAMES = {
  floor: ['floor', 'level'],
  id: ['id', 'node id', 'place id'],
  name: ['name', 'room name', 'place name'],
  room_number: ['room number', 'room no', 'room no.', 'room', 'number'],
  category: ['category', 'type of room', 'use'],
  department: ['department', 'dept', 'dept.', 'unit'],
  keywords: ['keywords', 'search keywords', 'also known as', 'aliases'],
  hidden: ['hidden', 'hide from visitors', 'staff only'],
};

const HEADER = ['Floor', 'ID', 'Name', 'Room number', 'Category', 'Department', 'Keywords', 'Hidden'];

/** The building's places as CSV text, floor by floor (the file admins edit). */
export const roomDetailsToCsv = (floors) => {
  const rows = [...(floors ?? [])]
    .filter((floor) => Number.isInteger(floor?.floor_number))
    .sort((a, b) => a.floor_number - b.floor_number)
    .flatMap((floor) => (floor.graph_topology?.nodes ?? []).filter(isPlace).map((node) => [
      floor.floor_number,
      node.id,
      node.name ?? '',
      node.room_number ?? '',
      categoryLabel(node.category),
      node.department ?? '',
      (node.keywords ?? []).join('; '),
      node.hidden === true ? 'yes' : 'no',
    ]));
  return toCsv([HEADER, ...rows]);
};

const YES = new Set(['yes', 'y', 'true', '1', 'hidden', 'x']);
const NO = new Set(['no', 'n', 'false', '0', 'visible', '']);

/** Everyday words for categories, as people type them in spreadsheets. */
const CATEGORY_SYNONYMS = {
  cafeteria: 'food', canteen: 'food', cafe: 'food', restaurant: 'food', 'dining hall': 'food',
  'lecture theatre': 'lecture_hall', 'lecture theater': 'lecture_hall', theatre: 'auditorium', theater: 'auditorium',
  'class room': 'classroom', laboratory: 'lab', 'computer room': 'computer_lab', 'it lab': 'computer_lab',
  'staff room': 'lounge', 'common room': 'lounge', 'mosque': 'prayer_room', 'musalla': 'prayer_room',
  'bank': 'atm', 'doctor': 'clinic', 'store room': 'storage', 'storeroom': 'storage', 'plant room': 'utility',
  'gents': 'restroom_men', 'ladies': 'restroom_women', 'accessible toilet': 'restroom_accessible',
};

const ALL_CATEGORIES = categoryGroupsForType('room').concat(categoryGroupsForType('restroom')).flatMap((group) => group.categories);

/** Category id from an id, a label, part of a label or an everyday word; '' clears; null = unknown. */
const parseCategory = (text) => {
  const value = text.trim();
  if (!value) return '';
  if (getCategory(value)) return value;
  const forms = (word) => {
    const w = normalize(word);
    return w.endsWith('s') ? [w, w.slice(0, -1)] : [w];
  };
  const wanted = forms(value);
  const synonym = wanted.map((w) => CATEGORY_SYNONYMS[w]).find(Boolean);
  if (synonym) return synonym;
  const match = ALL_CATEGORIES.find((category) => [category.label, ...category.label.split('/'), category.id.replace(/_/g, ' ')]
    .some((name) => wanted.includes(normalize(name))));
  return match ? match.id : null;
};

const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** "Lecture hall", "yes", "Dean; Dr. Rahman" for showing a value in the preview. */
const show = (field, value) => {
  if (field === 'hidden') return value ? 'hidden' : 'shown';
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return '(empty)';
  if (field === 'category') return categoryLabel(value) || value;
  if (field === 'keywords') return value.join('; ');
  return String(value);
};

/**
 * Reads an uploaded file against the building's floors.
 *
 * @returns {{
 *   changes: { floor, nodeId, label, updates: object, lines: string[] }[],
 *   unchanged: number,
 *   problems: string[],
 * }}
 */
export const planRoomDetails = (text, floors) => {
  const [header, ...body] = parseCsv(text);
  if (!header) return { changes: [], unchanged: 0, problems: ['The file is empty.'] };
  const names = header.map((h) => h.trim().toLowerCase());
  const column = Object.fromEntries(Object.entries(COLUMN_NAMES)
    .map(([key, options]) => [key, options.map((o) => names.indexOf(o)).find((i) => i >= 0) ?? -1]));
  const present = DETAIL_FIELDS.filter((field) => column[field] >= 0);
  if (present.length === 0) {
    return { changes: [], unchanged: 0, problems: ['No detail columns found (Name, Room number, Category, Department, Keywords, Hidden). Download the current details to see the expected columns.'] };
  }
  if (column.id < 0 && column.room_number < 0 && column.name < 0) {
    return { changes: [], unchanged: 0, problems: ['Add an ID, Room number or Name column so rows can be matched to places.'] };
  }

  const places = (floors ?? []).flatMap((floor) => (floor.graph_topology?.nodes ?? [])
    .filter(isPlace).map((node) => ({ node, floor: floor.floor_number })));
  const index = (keyOf) => {
    const map = new Map();
    places.forEach((place) => {
      const key = keyOf(place.node);
      if (!key) return;
      map.set(key, [...(map.get(key) ?? []), place]);
    });
    return map;
  };
  const byId = new Map(places.map((place) => [place.node.id, [place]]));
  const byNumber = index((node) => (node.room_number ? normalize(node.room_number) : ''));
  const byName = index((node) => (node.name ? normalize(node.name) : ''));

  const problems = [];
  const updatesById = new Map();
  body.forEach((cells, i) => {
    const line = i + 2;
    const get = (key) => (column[key] >= 0 ? String(cells[column[key]] ?? '').trim() : null);
    const floorText = get('floor');
    const onFloor = (list) => (floorText && Number.isInteger(Number(floorText))
      ? list.filter((place) => place.floor === Number(floorText)) : list);

    let found = null;
    const attempts = [
      ['ID', get('id'), (v) => byId.get(v)],
      ['room number', get('room_number'), (v) => byNumber.get(normalize(v))],
      ['name', get('name'), (v) => byName.get(normalize(v))],
    ];
    for (const [what, value, lookup] of attempts) {
      if (value) {
        const matches = onFloor(lookup(value) ?? []);
        if (matches.length === 1) {
          [found] = matches;
          break;
        }
        if (matches.length > 1) {
          problems.push(`Row ${line}: ${matches.length} places have the ${what} “${value}”. Add the ID column (download the current details) to tell them apart.`);
          return;
        }
        if (what === 'ID') {
          problems.push(`Row ${line}: no place with the ID “${value}”.`);
          return;
        }
      }
    }
    if (!found) {
      problems.push(`Row ${line}: no matching place${get('name') ? ` for “${get('name')}”` : ''}.`);
      return;
    }
    if (updatesById.has(found.node.id)) {
      problems.push(`Row ${line}: “${found.node.name ?? found.node.id}” is already changed by an earlier row; this row is ignored.`);
      return;
    }

    const { node } = found;
    const next = {};
    if (column.name >= 0) {
      const name = get('name');
      if (name) next.name = name.slice(0, 120);
    }
    if (column.room_number >= 0) next.room_number = get('room_number').slice(0, 40) || undefined;
    if (column.department >= 0) next.department = get('department').slice(0, 120) || undefined;
    if (column.keywords >= 0) {
      const keywords = parseKeywords(get('keywords').replace(/;/g, ',')).slice(0, 20);
      next.keywords = keywords.length > 0 ? keywords : undefined;
    }
    if (column.category >= 0) {
      const category = parseCategory(get('category'));
      if (category === null) problems.push(`Row ${line}: category “${get('category')}” not recognised (see the Category list in the Map Editor); the category of “${node.name ?? node.id}” is left as it was.`);
      else if (category && !categoryGroupsForType(node.type).some((g) => g.categories.some((c) => c.id === category))) {
        problems.push(`Row ${line}: “${categoryLabel(category)}” does not fit a ${node.type}; left as it was.`);
      } else next.category = category || undefined;
    }
    if (column.hidden >= 0) {
      const value = get('hidden').toLowerCase();
      if (YES.has(value)) next.hidden = true;
      else if (NO.has(value)) next.hidden = undefined;
      else problems.push(`Row ${line}: hidden “${get('hidden')}” should be yes or no; left as it was.`);
    } else if (next.category && getCategory(next.category)?.staffOnly) {
      // Staff-only rooms are hidden from visitors, as in the Map Editor.
      next.hidden = true;
    }

    const updates = {};
    const lines = [];
    // Listed in column order, whatever order the cells were read in.
    DETAIL_FIELDS.filter((field) => field in next).forEach((field) => {
      const value = next[field];
      const before = field === 'hidden' ? (node.hidden === true || undefined) : node[field];
      if (sameValue(before, value)) return;
      updates[field] = value;
      lines.push(`${FIELD_LABELS[field]}: ${show(field, before)} → ${show(field, value)}`);
    });
    updatesById.set(node.id, true);
    if (lines.length > 0) {
      updatesById.set(node.id, {
        floor: found.floor, nodeId: node.id, label: `${node.name ?? node.id} · Floor ${found.floor}`, updates, lines,
      });
    }
  });

  const changes = [...updatesById.values()].filter((value) => value !== true);
  return { changes, unchanged: updatesById.size - changes.length, problems };
};

/**
 * Floors with the planned changes applied (only floors that change), as
 * { floor_number, topology } for saving. Fields set to undefined are removed.
 */
export const applyRoomDetails = (floors, changes) => {
  const byFloor = new Map();
  changes.forEach((change) => byFloor.set(change.floor, [...(byFloor.get(change.floor) ?? []), change]));
  return (floors ?? []).filter((floor) => byFloor.has(floor.floor_number)).map((floor) => {
    const updates = new Map(byFloor.get(floor.floor_number).map((change) => [change.nodeId, change.updates]));
    const nodes = (floor.graph_topology?.nodes ?? []).map((node) => {
      if (!updates.has(node.id)) return node;
      const merged = { ...node, ...updates.get(node.id) };
      Object.keys(merged).forEach((key) => merged[key] === undefined && delete merged[key]);
      return merged;
    });
    return { floor_number: floor.floor_number, topology: { ...floor.graph_topology, nodes } };
  });
};
