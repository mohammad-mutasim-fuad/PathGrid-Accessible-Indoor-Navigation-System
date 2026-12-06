/*
 * Map Editor: floor plan upload/replace/remove and scale calibration
 * (roadmap step 1), exercised end to end in demo mode.
 */
import {
  fireEvent, render, screen, waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import { prepareFloorPlan } from '../../services/floorPlanService';
import { openPdfPlan } from '../../services/pdfPlanImport';
import './AdminRoutes';

// pdf.js needs a real browser: the importer is replaced by a fake PDF.
jest.mock('../../services/pdfPlanImport', () => ({ openPdfPlan: jest.fn() }));

jest.mock('../../services/floorPlanService', () => ({
  ...jest.requireActual('../../services/floorPlanService'),
  prepareFloorPlan: jest.fn(),
}));

const PLAN = {
  mime_type: 'image/webp', data: 'QUJDRA==', width: 1600, height: 900,
};
const pngFile = () => new File(['png-bytes'], 'floor1.png', { type: 'image/png' });

const openEditor = async () => {
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
};

const fileInput = () => screen.getByLabelText('Plan image file for Floor 1');

let confirmSpy;
beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
  prepareFloorPlan.mockReset();
  prepareFloorPlan.mockResolvedValue(PLAN);
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  confirmSpy.mockRestore();
});

test('uploading a plan stores it, grows the canvas and shows plan controls', async () => {
  await openEditor();
  expect(screen.getByText(/Upload a PDF, PNG, JPEG or WebP plan of Floor 1/)).toBeInTheDocument();
  expect(screen.queryByLabelText(/Plan opacity/)).not.toBeInTheDocument();

  userEvent.upload(fileInput(), pngFile());

  expect(await screen.findByText('Plan saved: 1600 × 900 px, 0 KB (demo session only).')).toBeInTheDocument();
  expect(prepareFloorPlan).toHaveBeenCalledWith(expect.objectContaining({ name: 'floor1.png' }));
  expect(screen.getByRole('button', { name: 'Replace plan' })).toBeInTheDocument();
  expect(await screen.findByText('Floor 1 has a plan.')).toBeInTheDocument();

  const { building, floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(building.canvas_width).toBe(1600);
  expect(building.canvas_height).toBe(900);
  expect(floors[0].floor_plan_image_url).toMatch(/^firestore:floor_plans\/ENG_MAIN_FL01#/);

  // Show/hide and opacity are local view settings.
  const opacity = screen.getByLabelText(/Plan opacity/);
  fireEvent.change(opacity, { target: { value: '0.9' } });
  expect(screen.getByText('90%')).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Hide plan' }));
  expect(screen.getByRole('button', { name: 'Show plan' })).toHaveAttribute('aria-pressed', 'false');
  expect(opacity).toBeDisabled();
});

test('replacing asks first, and removing clears the plan', async () => {
  await openEditor();
  userEvent.upload(fileInput(), pngFile());
  await screen.findByText(/Plan saved/);

  confirmSpy.mockReturnValueOnce(false);
  userEvent.upload(fileInput(), pngFile());
  expect(confirmSpy).toHaveBeenLastCalledWith(expect.stringMatching(/Replace the plan of Floor 1\?/));
  expect(prepareFloorPlan).toHaveBeenCalledTimes(1);

  userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(await screen.findByText('Plan removed from Floor 1.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Upload floor plan' })).toBeInTheDocument();
  await expect(getDemoAdminRepository().getFloorPlan('ENG_MAIN_FL01')).resolves.toBeNull();
});

test('upload is blocked while the floor has unsaved edits', async () => {
  await openEditor();
  userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
  expect(screen.getByRole('button', { name: 'Upload floor plan' })).toBeDisabled();
  expect(screen.getByText('Save or discard your changes on Floor 1 first.')).toBeInTheDocument();
});

test('image processing errors are shown and nothing is stored', async () => {
  prepareFloorPlan.mockRejectedValue(new Error('This image is too small (100 × 80 px).'));
  await openEditor();
  userEvent.upload(fileInput(), pngFile());
  expect(await screen.findByRole('alert')).toHaveTextContent('This image is too small');
  expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors[0].floor_plan_image_url).toBe('');
});

test('wrong file types are rejected before processing', async () => {
  await openEditor();
  // `applyAccept: false` simulates a browser that ignores the accept attribute.
  userEvent.upload(fileInput(), new File(['<svg/>'], 'plan.svg', { type: 'image/svg+xml' }), undefined, { applyAccept: false });
  expect(await screen.findByRole('alert')).toHaveTextContent(/PNG, JPEG or WebP images, or PDF files/);
  expect(prepareFloorPlan).not.toHaveBeenCalled();
});

describe('PDF import', () => {
  // jsdom has no PointerEvent: without it, pointer events carry no coordinates.
  beforeAll(() => {
    if (!window.PointerEvent) {
      window.PointerEvent = class PointerEvent extends MouseEvent {
        constructor(type, init = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 1;
        }
      };
    }
  });

  const pdfFile = () => new File(['%PDF-1.7'], 'campus-plans.pdf', { type: 'application/pdf' });
  const fakePdf = (overrides = {}) => ({
    pageCount: 3,
    renderPreview: jest.fn().mockResolvedValue({ src: 'data:image/png;base64,AA', width: 1000, height: 600 }),
    importArea: jest.fn().mockResolvedValue({
      ...PLAN,
      text_labels: [{ x: 10, y: 20, lines: ['Dining Services', 'A-040'] }, { x: 90, y: 20, lines: ['Bookstore'] }],
    }),
    destroy: jest.fn(),
    ...overrides,
  });

  test('choose a page, crop the building and import it with its room labels', async () => {
    const pdf = fakePdf();
    openPdfPlan.mockResolvedValue(pdf);
    await openEditor();
    userEvent.upload(fileInput(), pdfFile());

    const dialog = await screen.findByRole('dialog', { name: 'Import PDF plan for Floor 1' });
    expect(dialog).toHaveTextContent('campus-plans.pdf');
    expect(prepareFloorPlan).not.toHaveBeenCalled();
    await screen.findByAltText('Page 1 preview');

    userEvent.selectOptions(screen.getByLabelText('Page'), '2');
    await screen.findByAltText('Page 2 preview');
    expect(pdf.renderPreview).toHaveBeenLastCalledWith(2);

    // Drag from 10% / 10% to 60% / 85% of the preview.
    const area = screen.getByTestId('crop-surface');
    jest.spyOn(area, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0,
    });
    fireEvent.pointerDown(area, { clientX: 100, clientY: 60, pointerId: 1 });
    fireEvent.pointerMove(area, { clientX: 600, clientY: 510, pointerId: 1 });
    fireEvent.pointerUp(area, { clientX: 600, clientY: 510, pointerId: 1 });
    expect(screen.getByText('Area: 50% × 75% of the page.')).toBeInTheDocument();
    expect(screen.getByTestId('crop-area')).toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Import plan' }));
    expect(await screen.findByText(/2 room labels were read from the PDF/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const [page, crop] = pdf.importArea.mock.calls[0];
    expect(page).toBe(2);
    expect(crop.x).toBeCloseTo(0.1);
    expect(crop.y).toBeCloseTo(0.1);
    expect(crop.width).toBeCloseTo(0.5);
    expect(crop.height).toBeCloseTo(0.75);
    expect(pdf.destroy).toHaveBeenCalled();

    const stored = await getDemoAdminRepository().getFloorPlan('ENG_MAIN_FL01');
    expect(stored.text_labels).toEqual([
      { x: 10, y: 20, lines: ['Dining Services', 'A-040'] }, { x: 90, y: 20, lines: ['Bookstore'] },
    ]);
  });

  test('a click is not a crop; "whole page" resets; Escape cancels without storing', async () => {
    openPdfPlan.mockResolvedValue(fakePdf({ pageCount: 1 }));
    await openEditor();
    userEvent.upload(fileInput(), pdfFile());
    await screen.findByAltText('Page 1 preview');
    expect(screen.queryByLabelText('Page')).not.toBeInTheDocument();
    const area = screen.getByTestId('crop-surface');
    jest.spyOn(area, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0,
    });
    fireEvent.pointerDown(area, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(area, { clientX: 102, clientY: 101 });
    expect(screen.getByText('Area: the whole page.')).toBeInTheDocument();

    fireEvent.pointerDown(area, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(area, { clientX: 500, clientY: 300 });
    userEvent.click(screen.getByRole('button', { name: 'Use the whole page' }));
    expect(screen.getByText('Area: the whole page.')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await expect(getDemoAdminRepository().getFloorPlan('ENG_MAIN_FL01')).resolves.toBeNull();
  });

  test('a PDF that cannot be opened explains why', async () => {
    openPdfPlan.mockRejectedValue(new Error('This PDF is password protected. Remove the password and try again.'));
    await openEditor();
    userEvent.upload(fileInput(), pdfFile());
    expect(await screen.findByRole('alert')).toHaveTextContent('password protected');
    expect(screen.getByRole('button', { name: 'Import plan' })).toBeDisabled();
  });
});

describe('measure & calibrate', () => {
  let rectSpy;
  beforeEach(() => {
    // jsdom has no layout: report the canvas at 1:1 with the 1000 × 600 map.
    rectSpy = jest.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0,
    });
  });
  afterEach(() => rectSpy.mockRestore());

  const clickMap = (x, y) => {
    const canvas = screen.getByRole('img', { name: /Editable map of floor 1/ });
    fireEvent.pointerDown(canvas, { clientX: x, clientY: y });
    fireEvent.click(canvas, { clientX: x, clientY: y });
  };

  test('measuring a known length sets the building scale and re-weights distances', async () => {
    await openEditor();
    expect(screen.getByText('10 map units = 1 m')).toBeInTheDocument();
    userEvent.click(screen.getByRole('button', { name: 'Calibrate scale' }));
    expect(screen.getByRole('button', { name: 'Measure' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Click two points on the map whose real distance you know/)).toBeInTheDocument();

    clickMap(100, 100);
    expect(screen.getByText('Now click the second point.')).toBeInTheDocument();
    clickMap(400, 500);
    expect(screen.getByText(/500 map units ≈ 50 m at the current scale/)).toBeInTheDocument();

    userEvent.type(screen.getByLabelText('Real length of this line (m)'), '25');
    expect(screen.getByText('New scale: 20 map units per metre.')).toBeInTheDocument();
    userEvent.click(screen.getByRole('button', { name: 'Set building scale' }));

    expect(await screen.findByText(/Scale set to 20 map units per metre\. Updated \d+ distances on all floors\./))
      .toBeInTheDocument();
    expect(screen.getByText('20 map units = 1 m')).toBeInTheDocument();
    expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).building.units_per_meter).toBe(20);
  });

  test('invalid lengths are explained and cannot be applied', async () => {
    await openEditor();
    userEvent.click(screen.getByRole('button', { name: 'Measure' }));
    clickMap(0, 0);
    clickMap(1, 0);
    userEvent.type(screen.getByLabelText('Real length of this line (m)'), '500');
    expect(screen.getByText(/outside the supported range/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set building scale' })).toBeDisabled();

    userEvent.click(screen.getByRole('button', { name: 'Clear line' }));
    expect(screen.getByText(/Click two points on the map/)).toBeInTheDocument();
  });

  test('the scale cannot be changed while the floor has unsaved edits', async () => {
    await openEditor();
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    userEvent.click(screen.getByRole('button', { name: 'Measure' }));
    clickMap(100, 100);
    clickMap(200, 100);
    userEvent.type(screen.getByLabelText('Real length of this line (m)'), '5');
    expect(screen.getByRole('button', { name: 'Set building scale' })).toBeDisabled();
    expect(screen.getByText(/the scale updates distances on every floor/)).toBeInTheDocument();
  });
});

test('switching away from Measure hides the calibration panel', async () => {
  await openEditor();
  userEvent.click(screen.getByRole('button', { name: 'Measure' }));
  expect(screen.getByRole('heading', { name: 'Measure & calibrate' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Select' }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Measure & calibrate' })).not.toBeInTheDocument());
});
