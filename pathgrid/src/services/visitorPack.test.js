/**
 * Visitor packs: encoding round trips, size limit, and the checks that make
 * a wrong or damaged pack fall back to the version documents.
 */
import { CompressionStream, DecompressionStream } from 'stream/web';
import {
  buildPackDoc, decodePackContent, encodePackContent, MAX_PACK_CHARS, packDocId, readPackDoc,
} from './visitorPack';

const floor = (n, nodes = 2) => ({
  building_id: 'LIB',
  version: 3,
  floor_number: n,
  floor_plan_image_url: '',
  graph_topology: {
    nodes: Array.from({ length: nodes }, (_, i) => ({ id: `F${n}_${i}`, name: `Room ${i}`, type: 'room', x: i, y: n })),
    edges: [],
  },
});
const INPUT = {
  buildingId: 'LIB', version: 3, building: { building_name: 'Library', default_floor: 1 }, floors: [floor(1), floor(2)], createdAt: '2026-12-08T10:00:00.000Z',
};

describe('with gzip support', () => {
  beforeAll(() => {
    global.CompressionStream = CompressionStream;
    global.DecompressionStream = DecompressionStream;
  });
  afterAll(() => {
    delete global.CompressionStream;
    delete global.DecompressionStream;
  });

  test('packs compress and read back to the same content', async () => {
    const pack = await buildPackDoc(INPUT);
    expect(pack).toMatchObject({
      building_id: 'LIB', version: 3, format: 1, encoding: 'gzip-base64', floor_count: 2, created_at: INPUT.createdAt,
    });
    const read = await readPackDoc(pack, 'LIB', 3);
    expect(read.building).toEqual({ building_name: 'Library', default_floor: 1, building_id: 'LIB' });
    expect(read.floors).toEqual(INPUT.floors);
  });

  test('compression makes large maps much smaller than JSON', async () => {
    const content = { format: 1, building: {}, floors: [floor(1, 2000)] };
    const gz = await encodePackContent(content);
    const plain = await encodePackContent(content, { compress: false });
    expect(gz.data.length).toBeLessThan(plain.data.length / 3);
  });

  test('damaged compressed data is refused', async () => {
    await expect(decodePackContent({ encoding: 'gzip-base64', data: 'bm90IGd6aXA=' })).rejects.toThrow();
  });
});

describe('without gzip support', () => {
  test('falls back to plain JSON', async () => {
    const pack = await buildPackDoc(INPUT);
    expect(pack.encoding).toBe('json');
    expect((await readPackDoc(pack, 'LIB', 3)).floors).toHaveLength(2);
  });

  test('a compressed pack cannot be read, so the caller falls back', async () => {
    await expect(decodePackContent({ encoding: 'gzip-base64', data: 'H4sI' })).rejects.toThrow(/cannot read/);
  });
});

test('a pack too large for one document is not built', async () => {
  const huge = { ...INPUT, floors: [floor(1, Math.ceil(MAX_PACK_CHARS / 60))] };
  expect(await buildPackDoc(huge, { compress: false })).toBeNull();
});

test('packs share the version document id', () => {
  expect(packDocId('LIB', 3)).toBe('LIB__v3');
});

test('a pack for another building, version or format is refused', async () => {
  const pack = await buildPackDoc(INPUT, { compress: false });
  await expect(readPackDoc(pack, 'ENG', 3)).rejects.toThrow(/match/);
  await expect(readPackDoc(pack, 'LIB', 4)).rejects.toThrow(/match/);
  await expect(readPackDoc({ ...pack, format: 9 }, 'LIB', 3)).rejects.toThrow(/format/);
  await expect(readPackDoc({ ...pack, floor_count: 5 }, 'LIB', 3)).rejects.toThrow(/incomplete/);
  await expect(readPackDoc({ ...pack, encoding: 'zip' }, 'LIB', 3)).rejects.toThrow(/encoding/);
  await expect(readPackDoc(null, 'LIB', 3)).rejects.toThrow();
  const mixed = { ...INPUT, floors: [floor(1), { ...floor(2), version: 2 }] };
  await expect(readPackDoc(await buildPackDoc(mixed, { compress: false }), 'LIB', 3)).rejects.toThrow(/another version/);
});
