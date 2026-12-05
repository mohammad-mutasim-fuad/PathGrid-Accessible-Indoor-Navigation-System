/*
 * Map Editor labelling workflow (roadmap step 4) in demo mode: the label
 * queue, quick type/category buttons and the visitor details of a place.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

const room = (id, x, y, name) => ({
  id, name, x, y, type: 'room', is_accessible: true,
});

/** Adds two scanned-looking rooms ("Room 1", "Room 2") to floor 1, then opens the editor. */
const openEditorWithUnnamedRooms = async () => {
  const repo = getDemoAdminRepository();
  const { floors } = await repo.loadBuilding('ENG_MAIN');
  const topology = floors[0].graph_topology;
  await repo.saveFloorTopology('ENG_MAIN', 1, {
    nodes: [...topology.nodes, room('F1_ROOM_91', 100, 20, 'Room 1'), room('F1_ROOM_92', 600, 25, 'Room 2')],
    edges: topology.edges,
  });
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
};

const nodeList = () => within(screen.getByRole('list', { name: 'Nodes' }));

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

test('the queue walks through unnamed places: type a name, press Enter, move on', async () => {
  await openEditorWithUnnamedRooms();
  expect(screen.getByText(/places named · 2 to go/)).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Label next place' }));
  const first = screen.getByLabelText('Name of Room 1');
  expect(first).toHaveFocus();
  userEvent.type(first, 'Chemistry Lab{enter}');

  const second = screen.getByLabelText('Name of Room 2');
  expect(second).toHaveFocus();
  expect(nodeList().getByText('Chemistry Lab')).toBeInTheDocument();
  userEvent.type(second, 'Physics Lab{enter}');

  expect(screen.getByText(/^All \d+ places are named\.$/)).toBeInTheDocument();
  expect(nodeList().getByText('Physics Lab')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Save floor 1/ })).toBeEnabled();
});

test('skip leaves a place unnamed and moves to the next one', async () => {
  await openEditorWithUnnamedRooms();
  userEvent.click(screen.getByRole('button', { name: 'Label next place' }));
  userEvent.click(screen.getByRole('button', { name: 'Skip' }));
  expect(screen.getByLabelText('Name of Room 2')).toHaveFocus();
  expect(screen.getByText(/2 to go/)).toBeInTheDocument();
});

test('quick buttons fix the type and set a category', async () => {
  await openEditorWithUnnamedRooms();
  userEvent.click(screen.getByRole('button', { name: 'Label next place' }));

  const types = within(screen.getByRole('group', { name: 'Place type' }));
  userEvent.click(types.getByRole('button', { name: 'Restroom' }));
  expect(types.getByRole('button', { name: 'Restroom' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Type', { selector: 'select' })).toHaveValue('restroom');

  const categories = within(screen.getByRole('group', { name: 'Place category' }));
  userEvent.click(categories.getByRole('button', { name: 'Women' }));
  expect(screen.getByLabelText('Category', { selector: 'select' })).toHaveValue('restroom_women');
  // Clicking the active category again clears it.
  userEvent.click(categories.getByRole('button', { name: 'Women' }));
  expect(screen.getByLabelText('Category', { selector: 'select' })).toHaveValue('');
});

test('staff-only categories hide the place from visitors', async () => {
  await openEditorWithUnnamedRooms();
  userEvent.click(screen.getByRole('button', { name: 'Label next place' }));
  userEvent.click(within(screen.getByRole('group', { name: 'Place category' })).getByRole('button', { name: 'Storage' }));
  expect(screen.getByRole('checkbox', { name: /Hide from visitors/ })).toBeChecked();
});

test('visitor details are edited in Node properties and saved with the floor', async () => {
  await openEditorWithUnnamedRooms();
  userEvent.click(nodeList().getByText('Room 1'));

  userEvent.type(screen.getByLabelText('Room number'), '301{enter}');
  userEvent.selectOptions(screen.getByLabelText('Category', { selector: 'select' }), 'lecture_hall');
  userEvent.type(screen.getByLabelText('Department'), 'Physics{enter}');
  userEvent.type(screen.getByLabelText('Search keywords'), 'Big hall, LT1, big hall{enter}');
  userEvent.click(screen.getByRole('button', { name: /Save floor 1/ }));
  expect(await screen.findByText(/Floor 1 saved/)).toBeInTheDocument();

  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(floors[0].graph_topology.nodes.find((n) => n.id === 'F1_ROOM_91')).toMatchObject({
    room_number: '301', category: 'lecture_hall', department: 'Physics', keywords: ['Big hall', 'LT1'],
  });
});

test('clearing a saved detail removes the field instead of storing an empty value', async () => {
  const repo = getDemoAdminRepository();
  const { floors } = await repo.loadBuilding('ENG_MAIN');
  const topology = floors[0].graph_topology;
  await repo.saveFloorTopology('ENG_MAIN', 1, {
    nodes: [...topology.nodes, { ...room('F1_ROOM_93', 100, 20, 'Lab A'), room_number: '301' }],
    edges: topology.edges,
  });
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });

  userEvent.click(nodeList().getByText('Lab A'));
  expect(screen.getByLabelText('Room number')).toHaveValue('301');
  userEvent.clear(screen.getByLabelText('Room number'));
  userEvent.type(screen.getByLabelText('Room number'), '{enter}');
  userEvent.click(screen.getByRole('button', { name: /Save floor 1/ }));
  await screen.findByText(/Floor 1 saved/);
  const saved = (await repo.loadBuilding('ENG_MAIN')).floors[0].graph_topology.nodes.find((n) => n.id === 'F1_ROOM_93');
  expect(saved).not.toHaveProperty('room_number');
});
