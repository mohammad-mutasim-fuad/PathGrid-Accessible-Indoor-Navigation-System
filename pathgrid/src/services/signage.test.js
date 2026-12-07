import {
  buildSigns, getPosterOptions, MAX_SIGNS, signInstruction, signParamsFromSearch, signSearch,
} from './signage';
import mockMapData from '../data/mockMapData.json';

const building = mockMapData.buildings[0];
const { floors } = mockMapData;
const base = { building, floors, origin: 'https://map.example.edu' };

test('"You are here" signs: chosen types, all floors or one, entrances first', () => {
  const all = buildSigns({ ...base, kind: 'start' });
  expect(all).toHaveLength(14);
  expect(all.slice(0, 2).map((s) => s.name)).toEqual(['Main Entrance (West)', 'Side Entrance (East, steps)']);
  expect(all[0]).toMatchObject({ kind: 'start', floor: 1, url: 'https://map.example.edu/?building=ENG_MAIN&floor=1&start=N100' });
  expect(buildSigns({ ...base, kind: 'start', types: ['elevator'], floor: 2 }).map((s) => s.name)).toEqual(['Elevator 1 (Central)', 'Elevator 2 (East)']);
  expect(buildSigns({ ...base, kind: 'start', types: [] })).toEqual([]);
});

test('"Directions to" posters: only chosen destinations that exist, once each', () => {
  const signs = buildSigns({ ...base, kind: 'to', nodeIds: ['N104', 'N104', 'NOPE', 'F1_HALL_1'] });
  expect(signs.map((s) => s.name)).toEqual(['Cafeteria']);
  expect(signs[0].url).toBe('https://map.example.edu/?building=ENG_MAIN&floor=1&to=N104');
  expect(getPosterOptions(floors).some((o) => o.type === 'corridor' || o.type === 'stairs')).toBe(false);
});

test('nothing without a building or with an unknown kind; at most MAX_SIGNS', () => {
  expect(buildSigns({ ...base, building: null, kind: 'start' })).toEqual([]);
  expect(buildSigns({ ...base, kind: 'banner' })).toEqual([]);
  const many = [{
    floor_number: 1,
    graph_topology: { nodes: Array.from({ length: MAX_SIGNS + 5 }, (_, i) => ({ id: `E${i}`, name: `Door ${i}`, type: 'entrance' })), edges: [] },
  }];
  expect(buildSigns({ ...base, floors: many, kind: 'start' })).toHaveLength(MAX_SIGNS);
});

test('the choice survives the trip through the print page URL', () => {
  const start = { buildingId: 'ENG_MAIN', kind: 'start', types: ['entrance', 'stairs'], floor: 2, nodeIds: [], size: 'a5' };
  expect(signParamsFromSearch(new URLSearchParams(signSearch(start)))).toEqual(start);
  const to = { buildingId: 'ENG_MAIN', kind: 'to', types: ['entrance', 'elevator', 'stairs'], floor: null, nodeIds: ['N104', 'N201'], size: 'a4' };
  expect(signParamsFromSearch(new URLSearchParams(signSearch(to)))).toEqual(to);
  expect(signParamsFromSearch(new URLSearchParams('kind=x&size=huge&floor=abc'))).toMatchObject({ kind: 'start', size: 'a4', floor: null });
});

test('sign wording', () => {
  expect(signInstruction({ kind: 'start', name: 'Door' })).toMatch(/^Scan with your phone camera to see the map/);
  expect(signInstruction({ kind: 'to', name: 'Cafeteria' })).toMatch(/directions to Cafeteria\./);
});
