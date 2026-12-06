import { renderHook, waitFor } from '@testing-library/react';
import useFloorPlanSource, { clearFloorPlanCache } from './useFloorPlanSource';

const POINTER = 'firestore:floor_plans/ENG_MAIN_FL01#1';
const PLAN = { mime_type: 'image/webp', data: 'QUJD' };

beforeEach(() => clearFloorPlanCache());

test('no URL means no plan', () => {
  const loadPlan = jest.fn();
  const { result } = renderHook(() => useFloorPlanSource('', loadPlan));
  expect(result.current).toEqual({ src: '', status: 'none', labels: [] });
  expect(loadPlan).not.toHaveBeenCalled();
});

test('plain image URLs are used as they are', () => {
  const loadPlan = jest.fn();
  const { result } = renderHook(() => useFloorPlanSource('https://example.org/plan.png', loadPlan));
  expect(result.current).toEqual({ src: 'https://example.org/plan.png', status: 'ready', labels: [] });
  expect(loadPlan).not.toHaveBeenCalled();
});

test('a Firestore pointer is loaded once and cached as a data URL', async () => {
  const loadPlan = jest.fn().mockResolvedValue(PLAN);
  const { result, unmount } = renderHook(() => useFloorPlanSource(POINTER, loadPlan));
  expect(result.current.status).toBe('loading');
  await waitFor(() => expect(result.current).toEqual({ src: 'data:image/webp;base64,QUJD', status: 'ready', labels: [] }));
  expect(loadPlan).toHaveBeenCalledWith('ENG_MAIN_FL01', 'floor_plans');
  unmount();

  const { result: cached } = renderHook(() => useFloorPlanSource(POINTER, loadPlan));
  expect(cached.current.status).toBe('ready');
  expect(loadPlan).toHaveBeenCalledTimes(1);
});

test('a new version of the plan is loaded again', async () => {
  const loadPlan = jest.fn()
    .mockResolvedValueOnce(PLAN)
    .mockResolvedValueOnce({ mime_type: 'image/jpeg', data: 'WFla' });
  const { result, rerender } = renderHook(({ url }) => useFloorPlanSource(url, loadPlan), {
    initialProps: { url: POINTER },
  });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ url: 'firestore:floor_plans/ENG_MAIN_FL01#2' });
  await waitFor(() => expect(result.current.src).toBe('data:image/jpeg;base64,WFla'));
});

test('room labels stored with a plan are returned and cached with it', async () => {
  const labels = [{ x: 10, y: 20, lines: ['Dining Services', 'A-040'] }];
  const loadPlan = jest.fn().mockResolvedValue({ ...PLAN, text_labels: labels });
  const url = 'firestore:floor_plans/ENG_MAIN_FL03#1';
  const { result, unmount } = renderHook(() => useFloorPlanSource(url, loadPlan));
  await waitFor(() => expect(result.current.labels).toEqual(labels));
  unmount();
  const { result: cached } = renderHook(() => useFloorPlanSource(url, loadPlan));
  expect(cached.current.labels).toEqual(labels);
  expect(loadPlan).toHaveBeenCalledTimes(1);
});

test('missing or failing plans report an error', async () => {
  const { result: missing } = renderHook(() => useFloorPlanSource(POINTER, jest.fn().mockResolvedValue(null)));
  await waitFor(() => expect(missing.current).toEqual({ src: '', status: 'error', labels: [] }));

  const { result: failing } = renderHook(() => useFloorPlanSource(
    'firestore:floor_plans/ENG_MAIN_FL02#1',
    jest.fn().mockRejectedValue(new Error('offline')),
  ));
  await waitFor(() => expect(failing.current.status).toBe('error'));
});
