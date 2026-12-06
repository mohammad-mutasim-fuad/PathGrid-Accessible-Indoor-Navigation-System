import {
  canvasSizeWithPlan,
  fitWithin,
  floorPlanPointer,
  isFloorPlanPointer,
  isPdfFile,
  MAX_LABEL_CHARS,
  MAX_PLAN_DATA_CHARS,
  parseFloorPlanPointer,
  planLabelFields,
  planToDataUrl,
  prepareFloorPlan,
  prepareFloorPlanFromCanvas,
  sanitizeTextLabels,
  validatePdfFile,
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
    expect(validatePlanFile(file('application/pdf'))).toMatch(/or PDF files/);
    expect(validatePlanFile(file('image/svg+xml'))).toMatch(/PNG, JPEG or WebP/);
    expect(validatePlanFile(file('image/png', 26 * 1024 * 1024))).toMatch(/larger than 25 MB/);
    expect(validatePlanFile(file('image/png', 0))).toMatch(/empty/);
  });
});

describe('PDF files', () => {
  test('are recognised by type, or by extension when the type is missing', () => {
    expect(isPdfFile({ type: 'application/pdf', name: 'a' })).toBe(true);
    expect(isPdfFile({ type: '', name: 'Plans.PDF' })).toBe(true);
    expect(isPdfFile({ type: 'image/png', name: 'x.pdf' })).toBe(false);
    expect(isPdfFile(null)).toBe(false);
  });

  test('may be up to 150 MB, since they never leave the browser', () => {
    expect(validatePdfFile(file('application/pdf', 26 * 1024 * 1024))).toBe('');
    expect(validatePdfFile(file('application/pdf', 151 * 1024 * 1024))).toMatch(/larger than 150 MB/);
    expect(validatePdfFile(file('application/pdf', 0))).toMatch(/empty/);
    expect(validatePdfFile(file('image/png'))).toMatch(/Choose a PDF/);
  });
});

describe('text labels', () => {
  test('sanitizeTextLabels keeps well-formed entries, rounded and trimmed', () => {
    expect(sanitizeTextLabels([
      { x: 1.6, y: 2.2, lines: ['Dining', '', 7, 'A-040'] },
      { x: 'a', y: 1, lines: ['x'] },
      { x: 1, y: 1, lines: [] },
      null,
      { x: 3, y: 4, lines: ['L'.repeat(200)] },
    ])).toEqual([
      { x: 2, y: 2, lines: ['Dining', 'A-040'] },
      { x: 3, y: 4, lines: ['L'.repeat(80)] },
    ]);
    expect(sanitizeTextLabels('nope')).toEqual([]);
  });

  test('stays within the JSON budget', () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ x: i, y: i, lines: ['W'.repeat(79), 'V'.repeat(79)] }));
    const kept = sanitizeTextLabels(many);
    expect(kept.length).toBeLessThan(600);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(MAX_LABEL_CHARS);
  });

  test('planLabelFields adds text_labels only when there are some', () => {
    expect(planLabelFields({ text_labels: [{ x: 1, y: 2, lines: ['Lab'] }] })).toEqual({ text_labels: [{ x: 1, y: 2, lines: ['Lab'] }] });
    expect(planLabelFields({})).toEqual({});
    expect(planLabelFields(null)).toEqual({});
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

  test('prepareFloorPlanFromCanvas encodes an already drawn canvas', async () => {
    const { deps, canvases } = makeDeps();
    const source = { width: 3000, height: 1500 };
    const plan = await prepareFloorPlanFromCanvas(source, deps);
    expect(plan).toMatchObject({ mime_type: 'image/webp', width: 2400, height: 1200 });
    expect(canvases[0].context.drawImage).toHaveBeenCalledWith(source, 0, 0, 2400, 1200);
    await expect(prepareFloorPlanFromCanvas({ width: 100, height: 50 }, deps)).rejects.toThrow(/too small/);
  });

  test('reports a browser without canvas support', async () => {
    const { deps } = makeDeps();
    deps.createCanvas = () => ({ getContext: () => null });
    await expect(prepareFloorPlan(file(), deps)).rejects.toThrow(/cannot process images/);
  });
});
