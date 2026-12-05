/*
 * Map Editor "Scan floor plan" (roadmap step 2) in demo mode. The worker
 * client is mocked (it uses import.meta, which Jest cannot parse); the
 * scanner itself is covered by services/planScanner.test.js.
 */
import {
  fireEvent, render, screen, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import { scanPlanImage } from '../../services/planScanClient';
import { clearFloorPlanCache } from '../../hooks/useFloorPlanSource';
import ScanPanel from './ScanPanel';
import './AdminRoutes';

jest.mock('../../services/planScanClient', () => ({ scanPlanImage: jest.fn() }));

const SCAN = {
  walkways: {
    nodes: [{ x: 100, y: 400 }, { x: 500, y: 400 }, { x: 900, y: 400 }],
    edges: [[0, 1], [1, 2]],
  },
  rooms: [],
  stats: { corridorRegions: 1, roomRegions: 4 },
};

const nodeCount = () => Number(screen.getByRole('heading', { name: /^Nodes on floor 1/ }).textContent.match(/\((\d+)\)/)[1]);

const openEditorWithPlan = async () => {
  await getDemoAdminRepository().saveFloorPlan('ENG_MAIN', 1, {
    mime_type: 'image/webp', data: 'QUJD', width: 1000, height: 600,
  });
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  return screen.findByRole('button', { name: 'Scan floor plan' });
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
  clearFloorPlanCache();
  scanPlanImage.mockReset();
  scanPlanImage.mockResolvedValue(SCAN);
});

test('the scan panel only appears once the floor has a plan', async () => {
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  expect(screen.queryByRole('heading', { name: 'Scan floor plan' })).not.toBeInTheDocument();
});

test('scanning previews walkways; accepting adds them as one undoable step', async () => {
  const scanButton = await openEditorWithPlan();
  const before = nodeCount();

  userEvent.click(scanButton);
  expect(await screen.findByText(/Found 3 walkway points and 2 connections in 1 corridor area\. 4 room areas also detected\./))
    .toBeInTheDocument();
  // Scale is calibrated (10 units/m), so the default 1 m door gap is 10 map units.
  expect(scanPlanImage).toHaveBeenCalledWith('data:image/webp;base64,QUJD', {
    doorGap: 10, corridorAspect: 3, threshold: null,
  });
  // Preview only: the floor is unchanged until Accept.
  expect(nodeCount()).toBe(before);
  expect(screen.getByRole('button', { name: /Save floor 1/ })).toBeDisabled();

  userEvent.click(screen.getByRole('button', { name: 'Accept walkways' }));
  expect(nodeCount()).toBe(before + 3);
  expect(screen.getByText(/Added 3 walkway points to Floor 1/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Save floor 1/ })).toBeEnabled();
  expect(within(screen.getByRole('list', { name: 'Nodes' })).getAllByText('Walkway point')).toHaveLength(3);

  userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(nodeCount()).toBe(before);
});

test('existing corridor points can be replaced by the scan', async () => {
  await openEditorWithPlan();
  const before = nodeCount();
  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  const corridors = floors[0].graph_topology.nodes.filter((n) => n.type === 'corridor').length;
  expect(corridors).toBeGreaterThan(0);

  userEvent.click(screen.getByRole('checkbox', { name: new RegExp(`Replace the ${corridors} existing corridor points`) }));
  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  userEvent.click(await screen.findByRole('button', { name: 'Accept walkways' }));
  expect(nodeCount()).toBe(before - corridors + 3);
  // After accepting, a new scan would not replace the points just added unless asked again.
  expect(screen.getByRole('checkbox', { name: /Replace the 3 existing corridor points/ })).not.toBeChecked();
});

test('discarding removes the preview without changing the floor', async () => {
  await openEditorWithPlan();
  const before = nodeCount();
  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(screen.queryByRole('button', { name: 'Accept walkways' })).not.toBeInTheDocument();
  expect(nodeCount()).toBe(before);
});

test('changing settings after a scan asks for a rescan and passes the new options', async () => {
  await openEditorWithPlan();
  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  await screen.findByRole('button', { name: 'Accept walkways' });

  fireEvent.change(screen.getByLabelText(/Widest door gap/), { target: { value: '2' } });
  expect(screen.getByText('Settings changed. Scan again to update the preview.')).toBeInTheDocument();
  userEvent.click(screen.getByRole('checkbox', { name: 'Detect wall darkness automatically' }));
  fireEvent.change(screen.getByLabelText(/^Wall darkness/), { target: { value: '100' } });

  userEvent.click(screen.getByRole('button', { name: 'Scan again' }));
  await screen.findByText(/Found 3 walkway points/);
  expect(scanPlanImage).toHaveBeenLastCalledWith(expect.any(String), { doorGap: 20, corridorAspect: 3, threshold: 100 });
  expect(screen.queryByText(/Settings changed/)).not.toBeInTheDocument();
});

test('an empty scan explains what to try, and errors are shown', async () => {
  scanPlanImage.mockResolvedValueOnce({ walkways: { nodes: [], edges: [] }, rooms: [], stats: { corridorRegions: 0, roomRegions: 0 } });
  await openEditorWithPlan();
  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  expect(await screen.findByText(/No corridors were found/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Accept walkways' })).not.toBeInTheDocument();

  scanPlanImage.mockRejectedValueOnce(new Error('The floor plan image could not be loaded.'));
  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The floor plan image could not be loaded.');
});

test('without a calibrated scale the door gap is a share of the plan size', async () => {
  const onPreview = jest.fn();
  render(
    <ScanPanel
      floorNumber={1}
      planSrc="data:image/webp;base64,QUJD"
      topology={{ nodes: [], edges: [] }}
      takenIds={new Set()}
      unitsPerMeter={10}
      isScaleSet={false}
      onPreview={onPreview}
      onAccept={jest.fn()}
    />,
  );
  expect(screen.getByText('1.2% of plan')).toBeInTheDocument();
  expect(screen.getByText('Calibrate the scale first to set this in metres.')).toBeInTheDocument();
  // No existing corridors: the replace option is not offered.
  expect(screen.queryByRole('checkbox', { name: /Replace the/ })).not.toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Scan floor plan' }));
  await screen.findByText(/Found 3 walkway points/);
  expect(scanPlanImage).toHaveBeenCalledWith(expect.any(String), { doorGapRatio: 0.012, corridorAspect: 3, threshold: null });
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({
    nodes: expect.arrayContaining([expect.objectContaining({ id: 'F1_HALL_1', type: 'corridor' })]),
  }));
});
