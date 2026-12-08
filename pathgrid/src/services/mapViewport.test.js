import {
  canvasRenderScale, fitZoom, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE, placeLabels, symbolScaleForZoom, zoomLimits,
} from './mapViewport';

describe('canvasRenderScale', () => {
  test('keeps the usual sharpness for ordinary maps', () => {
    expect(canvasRenderScale(1200, 800, 1)).toBe(2);
    expect(canvasRenderScale(1200, 800, 3)).toBe(3);
    expect(canvasRenderScale(0, 0, 2)).toBe(3);
  });

  test('stays within browser canvas limits for large plans', () => {
    // A 2400 × 1800 plan on a 3× phone would need 38.9 M pixels.
    expect(canvasRenderScale(2400, 1800, 3)).toBeLessThan(3);
    expect(2400 * 1800 * canvasRenderScale(2400, 1800, 3) ** 2).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(6000 * canvasRenderScale(6000, 500, 2)).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
  });
});

describe('zoomLimits', () => {
  test('fit zoom is the tighter of the two ratios', () => {
    expect(fitZoom(400, 300, 1280, 960)).toBeCloseTo(0.3125);
    expect(fitZoom(0, 300, 1280, 960)).toBe(0);
  });

  test('usual limits for ordinary maps, and before the view is measured', () => {
    expect(zoomLimits(1200, 800, 1000, 700)).toEqual({ minScale: 0.2, maxScale: 6 });
    expect(zoomLimits(0, 0, 2400, 1800)).toEqual({ minScale: 0.2, maxScale: 6 });
  });

  test('a large plan on a phone can still be fitted (and zoomed out a little more)', () => {
    const { minScale } = zoomLimits(360, 420, 2400, 1800);
    expect(minScale).toBeLessThan(fitZoom(360, 420, 2400, 1800));
    expect(minScale).toBeCloseTo(0.12, 2);
  });

  test('a small plan on a big screen can be zoomed well past its fitted size', () => {
    expect(zoomLimits(2000, 1500, 200, 150, { maxZoom: 8 }).maxScale).toBe(40);
  });
});

describe('symbolScaleForZoom', () => {
  test('keeps symbols readable on screen at any zoom, in steps', () => {
    expect(symbolScaleForZoom(1)).toBe(1);
    // A photo fitted on a phone: symbols about 2.8× larger in plan pixels (≈ 11 px labels).
    expect(symbolScaleForZoom(0.3)).toBeCloseTo(2.828, 2);
    expect(symbolScaleForZoom(0.3) * 0.3 * 13).toBeGreaterThan(10);
    expect(symbolScaleForZoom(2)).toBeCloseTo(0.595, 2);
    // Small zoom changes do not change the scale (no redraw every frame).
    expect(symbolScaleForZoom(0.29)).toBe(symbolScaleForZoom(0.3));
  });

  test('is limited to 0.25–4×', () => {
    expect(symbolScaleForZoom(0.05)).toBe(4);
    expect(symbolScaleForZoom(20)).toBe(0.25);
    expect(symbolScaleForZoom(0)).toBe(1);
    expect(symbolScaleForZoom(undefined)).toBe(1);
  });
});

describe('placeLabels', () => {
  const label = (id, x, y, extra = {}) => ({
    id, x, y, width: 40, height: 10, gap: 10, ...extra,
  });
  const bounds = { width: 500, height: 500 };

  test('places a lone label below its point, centred', () => {
    expect(placeLabels([label('a', 100, 100)], bounds)).toEqual([{
      id: 'a', x: 100, y: 110, align: 'center', baseline: 'top', box: {
        left: 80, top: 110, right: 120, bottom: 120,
      },
    }]);
  });

  test('neighbours move to a free side instead of overlapping', () => {
    const placed = placeLabels([label('a', 100, 100), label('b', 110, 100)], bounds);
    expect(placed.map((p) => p.id)).toEqual(['a', 'b']);
    const [a, b] = placed.map((p) => p.box);
    expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
  });

  test('crowded labels are left out, by priority; required ones always stay', () => {
    const crowd = [0, 1, 2, 3, 4].map((i) => label(`room${i}`, 100 + i, 100, { priority: 4 }));
    const placed = placeLabels([...crowd, label('target', 102, 100, { priority: 0, always: true })], bounds);
    const ids = placed.map((p) => p.id);
    expect(ids[0]).toBe('target');
    expect(ids.length).toBeLessThan(6);
    expect(ids.length).toBeGreaterThan(1);
  });

  test('labels stay inside the map at its edges', () => {
    const [edge] = placeLabels([label('a', 2, 495)], bounds);
    expect(edge.box.left).toBeGreaterThanOrEqual(0);
    expect(edge.box.bottom).toBeLessThanOrEqual(500);
    expect(edge.baseline).toBe('bottom');
  });

  test('a required label with no room left still appears', () => {
    const tiny = { width: 30, height: 30 };
    expect(placeLabels([label('a', 15, 15, { always: true })], tiny)).toHaveLength(1);
    expect(placeLabels([label('b', 15, 15)], tiny)).toEqual([]);
  });
});
