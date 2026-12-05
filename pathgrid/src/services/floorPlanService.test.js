import {
  canvasSizeWithPlan,
  fitWithin,
  floorPlanPointer,
  isFloorPlanPointer,
  MAX_PLAN_DATA_CHARS,
  parseFloorPlanPointer,
  planToDataUrl,
  prepareFloorPlan,
  validatePlanFile,
} from './floorPlanService';

const file = (type = 'image/png', size = 1000) => ({ type, size, name: 'plan' });

describe('pointers', () => {
  test('round-trip a versioned pointer', () => {
    const pointer = floorPlanPointer('ENG_MAIN_FL01', 1765000000000);
    expect(pointer).toBe('firestore:floor_plans/ENG_MAIN_FL01#1765000000000');
    expect(parseFloorPlanPointer(pointer)).toEqual({ collection: 'floor_plans', docId: 'ENG_MAIN_FL01', version: '1765000000000' });
    expect(isFloorPlanPointer(pointer)).toBe(true);
  });

  test('campus site plans use the site_plans collection', () => {
    const pointer = floorPlanPointer('MAIN_CAMPUS', 7, 'site_plans');
    expect(pointer).toBe('firestore:site_plans/MAIN_CAMPUS#7');
    expect(parseFloorPlanPointer(pointer)).toEqual({ collection: 'site_plans', docId: 'MAIN_CAMPUS', version: '7' });
    expect(() => floorPlanPointer('X', 1, 'secrets')).toThrow(TypeError);
    expect(parseFloorPlanPointer('firestore:secrets/X#1')).toBeNull();
  });

  test('anything else is not a pointer', () => {
    ['', null, undefined, 'https://x/plan.png', 'data:image/png;base64,AA', 'firestore:floor_plans/'].forEach((value) => {
      expect(parseFloorPlanPointer(value)).toBeNull();
    });
    expect(() => floorPlanPointer('', 1)).toThrow(TypeError);
  });

  test('planToDataUrl builds a data URL only for complete plans', () => {
    expect(planToDataUrl({ mime_type: 'image/webp', data: 'QUJD' })).toBe('data:image/webp;base64,QUJD');
    expect(planToDataUrl(null)).toBe('');
    expect(planToDataUrl({ mime_type: 'image/webp' })).toBe('');
  });
});

describe('validatePlanFile', () => {
  test('accepts PNG, JPEG and WebP', () => {
    ['image/png', 'image/jpeg', 'image/webp'].forEach((type) => expect(validatePlanFile(file(type))).toBe(''));
  });

  test('explains what is wrong otherwise', () => {
    expect(validatePlanFile(null)).toMatch(/Choose an image/);
    expect(validatePlanFile(file('application/pdf'))).toMatch(/Export PDF or CAD drawings as PNG/);
    expect(validatePlanFile(file('image/svg+xml'))).toMatch(/PNG, JPEG or WebP/);
    expect(validatePlanFile(file('image/png', 26 * 1024 * 1024))).toMatch(/larger than 25 MB/);
    expect(validatePlanFile(file('image/png', 0))).toMatch(/empty/);
  });
});

test('fitWithin keeps the aspect ratio and never upscales', () => {
  expect(fitWithin(4800, 2400, 2400)).toEqual({ width: 2400, height: 1200 });
  expect(fitWithin(1200, 3600, 2400)).toEqual({ width: 800, height: 2400 });
  expect(fitWithin(800, 600, 2400)).toEqual({ width: 800, height: 600 });
  expect(() => fitWithin(0, 10, 100)).toThrow(RangeError);
});

test('canvasSizeWithPlan fits both the plan and every existing node', () => {
  const floors = [{ graph_topology: { nodes: [{ x: 2500, y: 100 }] } }];
  expect(canvasSizeWithPlan({}, floors, { width: 1600, height: 900 }))
    .toEqual({ canvas_width: 2560, canvas_height: 900 });
  expect(canvasSizeWithPlan({ canvas_width: 1000, canvas_height: 1200 }, [], { width: 1600, height: 900 }))
    .toEqual({ canvas_width: 1600, canvas_height: 1200 });
});

describe('prepareFloorPlan', () => {
  /** Fake browser primitives: records canvas sizes and returns blobs of a chosen size. */
  const makeDeps = ({
    width = 4800, height = 2400, blobType = 'image/webp', sizes = [100], decodeError = null,
  } = {}) => {
    const canvases = [];
    let call = 0;
    const released = jest.fn();
    return {
      canvases,
      released,
      deps: {
        decodeImage: async () => {
          if (decodeError) throw decodeError;
          return {
            source: {}, width, height, release: released,
          };
        },
        createCanvas: () => {
          const context = { fillRect: jest.fn(), drawImage: jest.fn(), fillStyle: '' };
          const canvas = { getContext: () => context, context };
          canvases.push(canvas);
          return canvas;
        },
        canvasToBlob: async (canvas, type, quality) => ({
          type: type === 'image/webp' ? blobType : type, quality, canvas,
        }),
        blobToBase64: async () => {
          const length = sizes[Math.min(call, sizes.length - 1)];
          call += 1;
          return 'A'.repeat(length);
        },
      },
    };
  };

  test('downscales to 2400 px, paints a white background and returns WebP', async () => {
    const { deps, canvases, released } = makeDeps();
    const plan = await prepareFloorPlan(file(), deps);
    expect(plan).toEqual({
      mime_type: 'image/webp', data: 'A'.repeat(100), width: 2400, height: 1200,
    });
    const [{ context }] = canvases;
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 2400, 1200);
    expect(context.drawImage).toHaveBeenCalledWith({}, 0, 0, 2400, 1200);
    expect(released).toHaveBeenCalled();
  });

  test('steps down quality and size until the image fits a Firestore document', async () => {
    const tooBig = MAX_PLAN_DATA_CHARS + 1;
    const { deps, canvases } = makeDeps({ sizes: [tooBig, tooBig, tooBig, 500] });
    const plan = await prepareFloorPlan(file(), deps);
    expect(canvases.map((c) => c.width)).toEqual([2400, 2400, 2000, 1600]);
    expect(plan.width).toBe(1600);
  });

  test('falls back to JPEG when the browser cannot encode WebP', async () => {
    const { deps } = makeDeps({ blobType: 'image/png' });
    expect((await prepareFloorPlan(file(), deps)).mime_type).toBe('image/jpeg');
  });

  test('rejects tiny, undecodable, oversized and wrong-type files', async () => {
    await expect(prepareFloorPlan(file(), makeDeps({ width: 150, height: 100 }).deps)).rejects.toThrow(/too small/);
    await expect(prepareFloorPlan(file(), makeDeps({ decodeError: new Error('boom') }).deps))
      .rejects.toThrow(/could not be opened/);
    await expect(prepareFloorPlan(file(), makeDeps({ sizes: [MAX_PLAN_DATA_CHARS + 1] }).deps))
      .rejects.toThrow(/too detailed to store/);
    await expect(prepareFloorPlan(file('application/pdf'), makeDeps().deps)).rejects.toThrow(/PNG, JPEG or WebP/);
  });

  test('reports a browser without canvas support', async () => {
    const { deps } = makeDeps();
    deps.createCanvas = () => ({ getContext: () => null });
    await expect(prepareFloorPlan(file(), deps)).rejects.toThrow(/cannot process images/);
  });
});
