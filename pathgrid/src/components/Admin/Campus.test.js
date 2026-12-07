/*
 * Admin Campus page (roadmap step 6a): create a campus, choose buildings,
 * add/close/remove connections, save and delete. Runs against the in-memory
 * demo repository seeded with two buildings.
 */
import {
  act, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Campus from './Campus';
import { useAdminData } from './AdminDataContext';
import { createDemoAdminRepository } from '../../services/adminService';
import mockMapData from '../../data/mockMapData.json';
import { canEditItem } from '../../services/adminRoles';

jest.mock('./AdminDataContext', () => ({ useAdminData: jest.fn() }));

const LIBRARY = {
  building: { building_id: 'LIB', building_name: 'Library', default_floor: 1 },
  floor: {
    building_id: 'LIB',
    floor_number: 1,
    floor_plan_image_url: '',
    graph_topology: {
      nodes: [
        {
          id: 'LIB_E1', name: 'Library Entrance', x: 10, y: 10, type: 'entrance',
        },
        {
          id: 'LIB_R1', name: 'Reading Room', x: 50, y: 10, type: 'room',
        },
      ],
      edges: [{ source: 'LIB_E1', target: 'LIB_R1', weight: 4 }],
    },
  },
};

let repo;
// Building loads the page starts in the background; tests wait for them so
// every state update happens inside act().
const pendingLoads = new Set();
const settle = () => waitFor(() => expect(pendingLoads.size).toBe(0));

const SUPER = { uid: 'admin-1', email: 'admin@university.edu', role: 'super' };

const renderCampus = async (profile = SUPER) => {
  const all = await repo.listBuildings();
  useAdminData.mockReturnValue({
    buildings: all.filter((b) => canEditItem(profile, b)),
    allBuildings: all,
    buildingId: 'ENG_MAIN',
    mode: 'demo',
    profile,
    isSuper: profile.role === 'super',
    canEdit: (item) => canEditItem(profile, item),
    listAdmins: repo.listAdmins,
    setCampusEditors: repo.setCampusEditors,
    listCampuses: repo.listCampuses,
    saveCampus: repo.saveCampus,
    deleteCampus: repo.deleteCampus,
    loadBuilding: (id) => {
      const load = repo.loadBuilding(id);
      pendingLoads.add(load);
      load.finally(() => pendingLoads.delete(load));
      return load;
    },
  });
  // The page loads campuses as soon as it mounts; that promise settles right
  // after render(), so render inside an async act() to flush it there.
  // eslint-disable-next-line testing-library/no-unnecessary-act
  await act(async () => {
    render(<MemoryRouter><Campus /></MemoryRouter>);
  });
};

const createMainCampus = async () => {
  userEvent.type(await screen.findByLabelText('Campus name'), 'Main Campus');
  expect(screen.getByText('ID: MAIN_CAMPUS')).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Create campus' }));
  await screen.findByText(/Campus "Main Campus" created \(demo session only\)/);
  await settle();
};

const addLibrary = async () => {
  userEvent.click(within(screen.getByRole('list', { name: 'Campus buildings' })).getByRole('checkbox', { name: /Library/ }));
  await settle();
};

const connectLibrary = async () => {
  const form = within(screen.getByRole('form', { name: 'Add connection' }));
  const [fromBuilding, toBuilding] = form.getAllByLabelText('Building');
  const [fromPlace, toPlace] = form.getAllByLabelText('Place');
  userEvent.selectOptions(fromBuilding, 'ENG_MAIN');
  await waitFor(() => expect(within(fromPlace).getByRole('option', { name: 'Main Entrance (West) (Floor 1)' })).toBeInTheDocument());
  userEvent.selectOptions(fromPlace, 'N100');
  userEvent.selectOptions(toBuilding, 'LIB');
  await waitFor(() => expect(within(toPlace).getByRole('option', { name: 'Library Entrance (Floor 1)' })).toBeInTheDocument());
  userEvent.selectOptions(toPlace, 'LIB_E1');
  userEvent.type(form.getByLabelText('Walking distance (m)'), '120');
  userEvent.type(form.getByLabelText('Description (optional)'), 'Covered walkway');
  userEvent.click(form.getByRole('button', { name: 'Add connection' }));
};

const addLibraryConnection = async () => {
  await addLibrary();
  await connectLibrary();
};

beforeEach(() => {
  repo = createDemoAdminRepository({
    ...mockMapData,
    buildings: [...mockMapData.buildings, LIBRARY.building],
    floors: [...mockMapData.floors, LIBRARY.floor],
  });
});

test('creating a campus includes the current building', async () => {
  await renderCampus();
  expect(await screen.findByRole('heading', { name: 'Create a campus' })).toBeInTheDocument();
  await createMainCampus();
  const buildings = within(screen.getByRole('list', { name: 'Campus buildings' }));
  expect(buildings.getByRole('checkbox', { name: /Engineering Complex/ })).toBeChecked();
  expect(buildings.getByRole('checkbox', { name: /Library/ })).not.toBeChecked();
  expect((await repo.listCampuses())[0]).toMatchObject({ campus_id: 'MAIN_CAMPUS', building_ids: ['ENG_MAIN'] });
  await settle();
});

test('buildings and connections are added and saved', async () => {
  await renderCampus();
  await createMainCampus();
  await addLibraryConnection();

  const list = within(screen.getByRole('list', { name: 'Connections' }));
  expect(list.getByText('Engineering Complex · Main Entrance (West) (Floor 1) ↔ Library · Library Entrance (Floor 1)')).toBeInTheDocument();
  expect(list.getByText(/120 m · step-free · Covered walkway/)).toBeInTheDocument();
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Save campus' }));
  expect(await screen.findByText('Campus saved (demo session only).')).toBeInTheDocument();
  const [saved] = await repo.listCampuses();
  expect(saved.building_ids).toEqual(['ENG_MAIN', 'LIB']);
  expect(saved.connections).toEqual([{
    id: 'C1',
    from: { building_id: 'ENG_MAIN', node_id: 'N100' },
    to: { building_id: 'LIB', node_id: 'LIB_E1' },
    distance_m: 120,
    is_accessible: true,
    description: 'Covered walkway',
  }]);
  await settle();
});

test('a connection can be closed or removed; removing a building removes its connections', async () => {
  await renderCampus();
  await createMainCampus();
  await addLibraryConnection();
  userEvent.click(screen.getByRole('checkbox', { name: 'Closed' }));
  userEvent.click(screen.getByRole('button', { name: 'Save campus' }));
  await screen.findByText('Campus saved (demo session only).');
  expect((await repo.listCampuses())[0].connections[0].out_of_service).toBe(true);

  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  userEvent.click(within(screen.getByRole('list', { name: 'Campus buildings' })).getByRole('checkbox', { name: /Library/ }));
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Its 1 connection will be removed too/));
  expect(screen.queryByRole('list', { name: 'Connections' })).not.toBeInTheDocument();
  confirm.mockRestore();
  await settle();
});

test('a building that belongs to another campus cannot be added', async () => {
  await repo.saveCampus({
    campus_id: 'SOUTH', campus_name: 'South Campus', building_ids: ['LIB'], connections: [],
  });
  await renderCampus();
  // The existing campus opens first; a second one is created with "New campus".
  expect(await screen.findByDisplayValue('South Campus')).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'New campus' }));
  await createMainCampus();
  const library = within(screen.getByRole('list', { name: 'Campus buildings' })).getByRole('checkbox', { name: /Library/ });
  expect(library).toBeDisabled();
  expect(screen.getByText('(in South Campus)')).toBeInTheDocument();
  expect(screen.getByLabelText('Campus', { selector: 'select' })).toHaveValue('MAIN_CAMPUS');
  await settle();
});

test('connections to places that were deleted are flagged', async () => {
  await repo.saveCampus({
    campus_id: 'MAIN',
    campus_name: 'Main',
    building_ids: ['ENG_MAIN', 'LIB'],
    connections: [{
      id: 'C1', from: { building_id: 'ENG_MAIN', node_id: 'N100' }, to: { building_id: 'LIB', node_id: 'GONE' }, distance_m: 50, is_accessible: false,
    }],
  });
  await renderCampus();
  expect(await screen.findByText('Missing place')).toBeInTheDocument();
  await settle();
  expect(screen.getByText(/"GONE" no longer exists in Library/)).toBeInTheDocument();
  expect(screen.getByText(/50 m · has steps/)).toBeInTheDocument();
  await settle();
});

test('deleting a campus asks first', async () => {
  await renderCampus();
  await createMainCampus();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  userEvent.click(screen.getByRole('button', { name: 'Delete campus' }));
  expect(await repo.listCampuses()).toHaveLength(1);
  userEvent.click(screen.getByRole('button', { name: 'Delete campus' }));
  expect(await screen.findByText('Campus deleted (demo session only).')).toBeInTheDocument();
  expect(await repo.listCampuses()).toEqual([]);
  expect(screen.getByRole('heading', { name: 'Create a campus' })).toBeInTheDocument();
  confirm.mockRestore();
  await settle();
});

test('a saved campus shows its campus map status and links to it', async () => {
  await renderCampus();
  await createMainCampus();
  expect(screen.getByRole('link', { name: 'Upload campus map' })).toHaveAttribute('href', '/admin/campus/site?campus=MAIN_CAMPUS');
  const status = within(screen.getByRole('list', { name: 'Campus map status' }));
  expect(status.getByText('○ No campus map uploaded yet')).toBeInTheDocument();
  expect(status.getByText('○ No outdoor paths yet')).toBeInTheDocument();
  await settle();
});

test('super admins choose campus editors', async () => {
  await repo.addAdmin({ email: 'ana@university.edu', role: 'editor' }, SUPER);
  await renderCampus();
  await createMainCampus();
  const picker = within(screen.getByRole('group', { name: 'Who may edit this campus besides super admins' }));
  userEvent.click(await picker.findByRole('checkbox', { name: 'ana@university.edu' }));
  userEvent.click(screen.getByRole('button', { name: 'Save editors' }));
  expect(await screen.findByText('Editors of Main Campus saved (demo session only).')).toBeInTheDocument();
  const [campus] = await repo.listCampuses();
  expect(campus.editors).toEqual(['demo-user-1']);
});

test('editors only see campuses that list them, cannot delete, and cannot add buildings edited by others', async () => {
  await repo.saveCampus({
    campus_id: 'MAIN', campus_name: 'Main', building_ids: ['LIB'], connections: [], editors: ['ed-1'],
  });
  await repo.saveCampus({
    campus_id: 'NORTH', campus_name: 'North', building_ids: [], connections: [],
  });
  await renderCampus({ uid: 'ed-1', email: 'ed@university.edu', role: 'editor' });
  await settle();
  expect(await screen.findByLabelText('Name')).toHaveValue('Main');
  expect(screen.queryByRole('combobox', { name: /Campus/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete campus' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Editors' })).not.toBeInTheDocument();
  const members = within(screen.getByRole('list', { name: 'Campus buildings' }));
  // The Library is a member but edited by others; ENG_MAIN is not listed at all.
  expect(members.getByRole('checkbox', { name: /Library/ })).toBeDisabled();
  expect(members.queryByRole('checkbox', { name: /Engineering/ })).not.toBeInTheDocument();
});

test('campus health: a building with no way in is flagged until it is connected', async () => {
  await renderCampus();
  await createMainCampus();
  expect(screen.getByRole('heading', { name: 'Campus health' })).toBeInTheDocument();
  expect(screen.getByText('No problems found: every building can be reached.')).toBeInTheDocument();

  await addLibrary();
  expect(await screen.findByText('1 problem stops visitors getting between buildings.')).toBeInTheDocument();
  expect(within(screen.getByRole('list', { name: 'Campus health issues' })).getByRole('listitem', { name: 'Library cannot be reached from the rest of the campus' })).toBeInTheDocument();

  await connectLibrary();
  expect(await screen.findByText('No problems found: every building can be reached.')).toBeInTheDocument();
  await settle();
});
