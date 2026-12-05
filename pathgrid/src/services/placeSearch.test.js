import { describePlace, normalize, searchPlaces } from './placeSearch';

const place = (id, name, extra = {}) => ({
  id, name, label: name, floor: 1, keywords: [], ...extra,
});
const locations = [
  place('A', 'Chemistry Lab', { roomNumber: '301', categoryLabel: 'Laboratory', department: 'Chemistry' }),
  place('B', "Dean's Office", { keywords: ['Dean', 'Dr. Rahman'], categoryLabel: 'Office' }),
  place('C', 'Pharmacy', { categoryLabel: 'Pharmacy', buildingName: 'Hospital', floor: 0 }),
  place('D', 'Room 3010', { roomNumber: '3010' }),
  place('E', 'Café Lumière', { categoryLabel: 'Restaurant / café' }),
  place('F', 'Physics Lab', { roomNumber: '302', categoryLabel: 'Laboratory', buildingName: 'Science' }),
];
const ids = (query, options) => searchPlaces(locations, query, options).map((r) => r.location.id);

test('normalize ignores case, accents and punctuation', () => {
  expect(normalize("  Café-Lumière's  ")).toBe('cafe lumiere s');
  expect(normalize(undefined)).toBe('');
});

test('room numbers: an exact number beats a longer one starting with it', () => {
  expect(ids('301')).toEqual(['A', 'D']);
});

test('name prefixes, keywords, categories and departments all match', () => {
  expect(ids('chem')).toEqual(['A']);
  expect(ids('rahman')).toEqual(['B']);
  expect(ids('dean')[0]).toBe('B');
  expect(ids('laboratory')).toEqual(['A', 'F']);
  expect(ids('pharmacy')).toEqual(['C']);
  expect(ids('cafe')).toEqual(['E']);
});

test('every word must match; building names narrow results', () => {
  expect(ids('lab science')).toEqual(['F']);
  expect(ids('lab hospital')).toEqual([]);
});

test('empty queries return nothing and results are limited', () => {
  expect(ids('   ')).toEqual([]);
  expect(ids('lab', { limit: 1 })).toHaveLength(1);
});

test('describePlace gives one line of context', () => {
  expect(describePlace(locations[0])).toBe('Laboratory · Room 301 · Floor 1');
  expect(describePlace(locations[2])).toBe('Pharmacy · Hospital, Floor 0');
  expect(describePlace(place('X', 'Room 3010', { roomNumber: '3010' }))).toBe('Floor 1');
});
