/*
 * Admin Site map editor (roadmap step 6b): building doors, outdoor paths,
 * saving, site plan upload and the "no campus yet" state, against the
 * in-memory demo repository with two buildings.
 */
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import SiteEditor from './SiteEditor';
import { useAdminData } from './AdminDataContext';
import { createDemoAdminRepository } from '../../services/adminService';
import { prepareFloorPlan } from '../../services/floorPlanService';
import { clearFloorPlanCache } from '../../hooks/useFloorPlanSource';
import mockMapData from '../../data/mockMapData.json';
import { CAMPUS, LIBRARY } from '../../test-utils/campusFixtures';

jest.mock('./AdminDataContext', () => ({ useAdminData: jest.fn() }));
jest.mock('../../services/floorPlanService', () => ({
  ...jest.requireActual('../../services/floorPlanService'),
  prepareFloorPlan: jest.fn(),
}));

let repo;
let rectSpy;

const renderEditor = async ({ withCampus = true } = {}) => {
  repo = createDemoAdminRepository({
    ...mockMapData,
    buildings: [...mockMapData.buildings, LIBRARY.building],
    floors: [...mockMapData.floors, ...LIBRARY.floors],
    campuses: withCampus ? [{ ...CAMPUS, connections: [] }] : [],
  });
  useAdminData.mockReturnValue({
    buildings: await repo.listBuildings(),
    buildingId: 'ENG_MAIN',
    mode: 'demo',
    listCampuses: repo.listCampuses,
    saveCampus: repo.saveCampus,
    loadBuilding: repo.loadBuilding,
    getFloorPlan: repo.getFloorPlan,
    saveSitePlan: repo.saveSitePlan,
    removeSitePlan: repo.removeSitePlan,
    saveSiteScale: repo.saveSiteScale,
  });
  // The page loads campuses and buildings as soon as it mounts.
  // eslint-disable-next-line testing-library/no-unnecessary-act
  await act(async () => {
    render(<MemoryRouter><SiteEditor /></MemoryRouter>);
  });
};

const clickMap = (x, y) => {
  const canvas = screen.getByRole('img', { name: /Editable site map/ });
  fireEvent.pointerDown(canvas, { clientX: x, clientY: y });
  fireEvent.click(canvas, { clientX: x, clientY: y });
};

/** Places a building door at (x, y) leading into `entranceId` of `buildingId`. */
const addDoor = async (x, y, buildingId, entranceId) => {
  userEvent.selectOptions(screen.getByLabelText('New point'), 'entrance');
  clickMap(x, y);
  const target = within(screen.getByRole('region', { name: 'Door target' }));
  userEvent.selectOptions(target.getByLabelText('Building'), buildingId);
  await waitFor(() => expect(within(target.getByLabelText('Entrance')).getAllByRole('option').length).toBeGreaterThan(1));
  userEvent.selectOptions(target.getByLabelText('Entrance'), entranceId);
};

beforeEach(() => {
  clearFloorPlanCache();
  prepareFloorPlan.mockReset();
  rectSpy = jest.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600, x: 0, y: 0,
  });
});
afterEach(() => rectSpy.mockRestore());

test('without a campus the editor points to the Campus page', async () => {
  await renderEditor({ withCampus: false });
  expect(screen.getByText('Create a campus first, then come back to draw its site map.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Go to Campus' })).toHaveAttribute('href', '/admin/campus');
});

test('doors and paths are drawn, linked to entrances and saved with the campus', async () => {
  await renderEditor();
  expect(screen.getByRole('heading', { level: 1, name: 'Site map · Main Campus' })).toBeInTheDocument();
  const doors = () => within(screen.getByRole('list', { name: 'Doors per building' }));
  expect(doors().getByText('Engineering Complex: no door yet')).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Add point' }));
  await addDoor(100, 100, 'ENG_MAIN', 'N100');
  expect(screen.getByLabelText('Label')).toHaveValue('Engineering Complex · Main Entrance (West)');
  userEvent.selectOptions(screen.getByLabelText('New point'), 'corridor');
  clickMap(400, 100);
  await addDoor(400, 500, 'LIB', 'LIB_E1');
  expect(doors().getByText('Library: 1 door')).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Connect' }));
  clickMap(100, 100);
  clickMap(400, 100);
  clickMap(400, 500);

  userEvent.click(screen.getByRole('button', { name: 'Save site map' }));
  expect(await screen.findByText('Site map saved (demo session only).')).toBeInTheDocument();
  const [campus] = await repo.listCampuses();
  expect(campus.site_topology.nodes.map((n) => [n.type, n.building_id ?? null, n.node_id ?? null])).toEqual([
    ['entrance', 'ENG_MAIN', 'N100'], ['corridor', null, null], ['entrance', 'LIB', 'LIB_E1'],
  ]);
  // 300 and 400 map units at the default 10 units per metre.
  expect(campus.site_topology.edges.map((e) => e.weight)).toEqual([30, 40]);
});

test('a door without an entrance blocks saving with a clear reason', async () => {
  await renderEditor();
  userEvent.click(screen.getByRole('button', { name: 'Add point' }));
  userEvent.selectOptions(screen.getByLabelText('New point'), 'entrance');
  clickMap(100, 100);
  expect(await screen.findByRole('alert')).toHaveTextContent('needs a building and one of its entrances');
  expect(screen.getByRole('button', { name: 'Save site map' })).toBeDisabled();
});

test('a path can be marked as having steps', async () => {
  await renderEditor();
  userEvent.click(screen.getByRole('button', { name: 'Add point' }));
  clickMap(100, 100);
  clickMap(300, 100);
  userEvent.click(screen.getByRole('button', { name: 'Connect' }));
  clickMap(100, 100);
  clickMap(300, 100);
  userEvent.click(screen.getByRole('button', { name: 'Select' }));
  clickMap(200, 100);
  userEvent.click(screen.getByRole('checkbox', { name: 'Has steps (not step-free)' }));
  userEvent.click(screen.getByRole('button', { name: 'Save site map' }));
  await screen.findByText('Site map saved (demo session only).');
  const [campus] = await repo.listCampuses();
  expect(campus.site_topology.edges[0]).toMatchObject({ type: 'stairs', is_accessible: false, weight: 20 });
});

test('a site plan is uploaded for the campus', async () => {
  prepareFloorPlan.mockResolvedValue({
    mime_type: 'image/webp', data: 'QUJD', width: 1600, height: 900,
  });
  await renderEditor();
  userEvent.upload(screen.getByLabelText('Plan image file for the site map'), new File(['x'], 'site.png', { type: 'image/png' }));
  expect(await screen.findByText(/^Plan saved: 1600 × 900 px/)).toBeInTheDocument();
  const [campus] = await repo.listCampuses();
  expect(campus.site_plan_image_url).toMatch(/^firestore:site_plans\/MAIN_CAMPUS#/);
  expect(await screen.findByText('the site map has a plan.')).toBeInTheDocument();
});
