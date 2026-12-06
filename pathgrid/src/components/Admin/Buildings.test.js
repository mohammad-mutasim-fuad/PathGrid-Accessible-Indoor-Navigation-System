/*
 * Admin Buildings page: create, open, rename and delete buildings,
 * end to end in demo mode (in-memory repository seeded with ENG_MAIN).
 */
import {
  render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

const openBuildings = async () => {
  render(<MemoryRouter initialEntries={['/admin/buildings']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Buildings' });
};

const item = (name) => within(screen.getByRole('list', { name: 'Buildings' })).getByRole('listitem', { name });

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

test('lists the existing buildings with their details', async () => {
  await openBuildings();
  expect(screen.getByRole('heading', { name: 'All buildings (1)' })).toBeInTheDocument();
  const row = item('Engineering Complex');
  expect(within(row).getByText('Selected')).toBeInTheDocument();
  expect(row).toHaveTextContent('ENG_MAIN · top floor 3 · no campus');
});

test('creating a building makes its floors and switches to it', async () => {
  await openBuildings();
  userEvent.type(screen.getByLabelText('Building name'), 'Main College Building');
  expect(screen.getByLabelText('Building ID')).toHaveValue('MAIN_COLLEGE_BUILDING');
  const floors = screen.getByLabelText('Number of floors');
  userEvent.clear(floors);
  userEvent.type(floors, '5');
  userEvent.selectOptions(screen.getByLabelText('Floor numbering'), '0');
  expect(screen.getByText(/Creates Floor 0 to Floor 4\./)).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Create building' }));
  expect(await screen.findByText(/Created Main College Building \(MAIN_COLLEGE_BUILDING\) with 5 empty floors/)).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'All buildings (2)' })).toBeInTheDocument();
  await waitFor(() => expect(within(item('Main College Building')).getByText('Selected')).toBeInTheDocument());
  // The form is ready for the next building.
  expect(screen.getByLabelText('Building name')).toHaveValue('');

  const { building, floors: stored } = await getDemoAdminRepository().loadBuilding('MAIN_COLLEGE_BUILDING');
  expect(building).toMatchObject({ building_name: 'Main College Building', total_floors: 4, default_floor: 0 });
  expect(stored.map((f) => f.floor_number)).toEqual([0, 1, 2, 3, 4]);

  // Opening it goes to the Map Editor with its floors.
  userEvent.click(screen.getByRole('button', { name: 'Open Main College Building in the Map Editor' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  expect(screen.getByRole('option', { name: 'Floor 0' })).toBeInTheDocument();
});

test('a taken ID or a missing name is explained and nothing is created', async () => {
  await openBuildings();
  userEvent.click(screen.getByRole('button', { name: 'Create building' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Give the building a name.');

  userEvent.type(screen.getByLabelText('Building name'), 'Engineering');
  const id = screen.getByLabelText('Building ID');
  userEvent.clear(id);
  userEvent.type(id, 'eng_main');
  expect(id).toHaveValue('ENG_MAIN');
  // A hand-edited ID no longer follows the name.
  userEvent.type(screen.getByLabelText('Building name'), ' Annex');
  expect(id).toHaveValue('ENG_MAIN');
  userEvent.click(screen.getByRole('button', { name: 'Create building' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('A building with the ID ENG_MAIN already exists');
  expect(await getDemoAdminRepository().listBuildings()).toHaveLength(1);
});

test('renaming a building and changing its default floor', async () => {
  await openBuildings();
  userEvent.click(screen.getByRole('button', { name: 'Edit Engineering Complex' }));
  const name = screen.getByLabelText('Name');
  userEvent.clear(name);
  userEvent.type(name, 'Engineering Hall');
  const defaultFloor = screen.getByLabelText('Default floor');
  await within(defaultFloor).findByRole('option', { name: 'Floor 3' });
  userEvent.selectOptions(defaultFloor, '2');
  userEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('Saved Engineering Hall.')).toBeInTheDocument();
  await waitFor(() => expect(item('Engineering Hall')).toBeInTheDocument());
  const { building } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(building).toMatchObject({ building_name: 'Engineering Hall', default_floor: 2 });
});

test('deleting needs the ID typed, and removes the building from its campus', async () => {
  const repo = getDemoAdminRepository();
  await repo.createBuilding({
    building_id: 'LIB', building_name: 'Library', floorCount: 1, firstFloor: 1,
  });
  await repo.saveCampus({
    campus_id: 'MAIN',
    campus_name: 'Main Campus',
    building_ids: ['ENG_MAIN', 'LIB'],
    connections: [{
      id: 'C1', from: { building_id: 'ENG_MAIN', node_id: 'X' }, to: { building_id: 'LIB', node_id: 'Y' }, distance_m: 80,
    }],
  });
  await openBuildings();
  await waitFor(() => expect(within(item('Library')).getByText(/Main Campus/)).toBeInTheDocument());

  userEvent.click(screen.getByRole('button', { name: 'Delete Library' }));
  expect(screen.getByText(/removes it from Main Campus with its connections/)).toBeInTheDocument();
  const confirm = screen.getByRole('button', { name: 'Delete building' });
  expect(confirm).toBeDisabled();
  userEvent.type(screen.getByLabelText(/to confirm/), 'LIBRARY');
  expect(confirm).toBeDisabled();
  userEvent.clear(screen.getByLabelText(/to confirm/));
  userEvent.type(screen.getByLabelText(/to confirm/), 'LIB');
  userEvent.click(confirm);

  expect(await screen.findByText('Deleted Library, its 1 floor and their plans, and removed it from Main Campus (1 link removed).')).toBeInTheDocument();
  await screen.findByRole('heading', { name: 'All buildings (1)' });
  const [campus] = await repo.listCampuses();
  expect(campus.building_ids).toEqual(['ENG_MAIN']);
  expect(campus.connections).toEqual([]);
  await expect(repo.loadBuilding('LIB')).rejects.toThrow(/not found/);
});

test('deleting the open building switches to another; cancel keeps it', async () => {
  await getDemoAdminRepository().createBuilding({
    building_id: 'LIB', building_name: 'Library', floorCount: 2, firstFloor: 1,
  });
  await openBuildings();
  userEvent.click(screen.getByRole('button', { name: 'Delete Engineering Complex' }));
  userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('button', { name: 'Delete building' })).not.toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Delete Engineering Complex' }));
  userEvent.type(screen.getByLabelText(/to confirm/), 'ENG_MAIN');
  userEvent.click(screen.getByRole('button', { name: 'Delete building' }));
  expect(await screen.findByText(/Deleted Engineering Complex, its 3 floors/)).toBeInTheDocument();
  await waitFor(() => expect(within(item('Library')).getByText('Selected')).toBeInTheDocument());
});
