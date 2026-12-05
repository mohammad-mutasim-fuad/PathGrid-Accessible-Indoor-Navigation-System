import {
  categoryGroupsForType,
  categoryLabel,
  formatKeywords,
  getCategory,
  isPlace,
  needsName,
  nextUnnamedPlace,
  parseKeywords,
  placeDisplayName,
  placesInReadingOrder,
  ROOM_CATEGORY_GROUPS,
} from './roomCategories';

const place = (id, x, y, name, type = 'room') => ({
  id, x, y, name, type,
});

test('category ids are unique and labelled', () => {
  const ids = ROOM_CATEGORY_GROUPS.flatMap((group) => group.categories.map((c) => c.id));
  expect(new Set(ids).size).toBe(ids.length);
  expect(categoryLabel('lecture_hall')).toBe('Lecture hall');
  expect(categoryLabel('nope')).toBe('');
  expect(getCategory('storage')).toMatchObject({ staffOnly: true, group: 'staff' });
  expect(getCategory('classroom').staffOnly).toBeUndefined();
});

test('category groups depend on the node type', () => {
  expect(categoryGroupsForType('restroom').map((g) => g.id)).toEqual(['restrooms']);
  expect(categoryGroupsForType('room').map((g) => g.id)).not.toContain('restrooms');
  expect(categoryGroupsForType('entrance')).toEqual([]);
  expect(categoryGroupsForType('corridor')).toEqual([]);
});

test('needsName spots automatic and empty names on places only', () => {
  expect(needsName(place('a', 0, 0, 'Room 3'))).toBe(true);
  expect(needsName(place('a', 0, 0, 'New room'))).toBe(true);
  expect(needsName(place('a', 0, 0, '  '))).toBe(true);
  expect(needsName(place('a', 0, 0, undefined))).toBe(true);
  expect(needsName(place('a', 0, 0, 'Entrance 2', 'entrance'))).toBe(true);
  expect(needsName(place('a', 0, 0, 'Restroom', 'restroom'))).toBe(true);
  expect(needsName(place('a', 0, 0, 'Room 301 Chemistry'))).toBe(false);
  expect(needsName(place('a', 0, 0, "Dean's Office"))).toBe(false);
  expect(needsName(place('a', 0, 0, 'Walkway point', 'corridor'))).toBe(false);
  expect(isPlace({ type: 'stairs' })).toBe(false);
});

test('places are ordered top to bottom, then left to right', () => {
  const nodes = [
    place('c', 50, 300, 'C'), place('b', 400, 10, 'B'), place('a', 20, 25, 'A'),
    { id: 'h', x: 0, y: 0, type: 'corridor' },
  ];
  expect(placesInReadingOrder(nodes).map((n) => n.id)).toEqual(['a', 'b', 'c']);
});

test('nextUnnamedPlace walks forward from the current place and wraps around', () => {
  const nodes = [place('a', 0, 0, 'Room 1'), place('b', 100, 0, 'Lab'), place('c', 200, 0, 'Room 2')];
  expect(nextUnnamedPlace(nodes).id).toBe('a');
  expect(nextUnnamedPlace(nodes, 'a').id).toBe('c');
  expect(nextUnnamedPlace(nodes, 'c').id).toBe('a');
  expect(nextUnnamedPlace([place('a', 0, 0, 'Room 1')], 'a')).toBeNull();
  expect(nextUnnamedPlace([place('b', 0, 0, 'Lab')])).toBeNull();
});

test('keywords are parsed and formatted', () => {
  expect(parseKeywords('Dean, Dr. Rahman ,, dean')).toEqual(['Dean', 'Dr. Rahman']);
  expect(parseKeywords('')).toEqual([]);
  expect(parseKeywords(undefined)).toEqual([]);
  expect(formatKeywords(['Dean', 'Dr. Rahman'])).toBe('Dean, Dr. Rahman');
  expect(formatKeywords(undefined)).toBe('');
});

test('display names add the room number when the name lacks it', () => {
  expect(placeDisplayName({ name: 'Chemistry Lab', room_number: '301' })).toBe('Chemistry Lab · 301');
  expect(placeDisplayName({ name: 'Room 301', room_number: '301' })).toBe('Room 301');
  expect(placeDisplayName({ name: 'Lab' })).toBe('Lab');
  expect(placeDisplayName({ id: 'X1' })).toBe('X1');
});

test('reading order does not split a row at an arbitrary band edge', () => {
  const nodes = [place('right', 300, 41), place('left', 10, 39), place('next', 0, 200)];
  expect(placesInReadingOrder(nodes).map((n) => n.id)).toEqual(['left', 'right', 'next']);
});

test('on large plans the row tolerance grows with the spread of places', () => {
  // Rooms in one row whose points differ by 60 units, on a 2000-unit-tall plan.
  const nodes = [place('b', 600, 460), place('a', 100, 400), place('c', 1100, 430), place('low', 0, 2000)];
  expect(placesInReadingOrder(nodes).map((n) => n.id)).toEqual(['a', 'b', 'c', 'low']);
});
