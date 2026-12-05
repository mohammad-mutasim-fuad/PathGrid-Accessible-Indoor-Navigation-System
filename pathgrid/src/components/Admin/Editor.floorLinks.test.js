/*
 * Map Editor "Suggested floor links" (roadmap step 5) in demo mode.
 */
import {
  render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import { findLinkedNodes } from '../../services/graphBuilder';
import './AdminRoutes';

const vertical = (id, type, x, y, transitionId, name) => ({
  id, name, x, y, type, transition_id: transitionId, is_accessible: type !== 'stairs',
});

/** Puts a new staircase and elevator on floors 1 and 2 at (almost) the same spots, unlinked. */
const seedUnlinkedPairs = async () => {
  const repo = getDemoAdminRepository();
  const { floors } = await repo.loadBuilding('ENG_MAIN');
  const add = async (floorNumber, nodes) => {
    const topology = floors.find((f) => f.floor_number === floorNumber).graph_topology;
    await repo.saveFloorTopology('ENG_MAIN', floorNumber, { nodes: [...topology.nodes, ...nodes], edges: topology.edges });
  };
  await add(1, [
    vertical('F1_STAIRS_N', 'stairs', 700, 100, 'STAIRS_N1', 'North stairs'),
    vertical('F1_ELEV_N', 'elevator', 800, 100, 'ELEV_N1', 'North lift'),
  ]);
  await add(2, [
    vertical('F2_STAIRS_N', 'stairs', 702, 101, 'STAIRS_N2', 'North stairs'),
    vertical('F2_ELEV_N', 'elevator', 801, 99, 'ELEV_N2', 'North lift'),
  ]);
};

const openFloor2 = async () => {
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

test('the sample building has no unlinked stairs or elevators, so no suggestions appear', async () => {
  render(<MemoryRouter initialEntries={['/admin/editor']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  expect(screen.queryByRole('heading', { name: 'Suggested floor links' })).not.toBeInTheDocument();
});

test('nearby stairs/elevators on another floor are suggested; Link joins them and saving links the floors', async () => {
  await seedUnlinkedPairs();
  await openFloor2();
  expect(screen.getByText(/2 staircases\/elevators on Floor 2 are not linked to any other floor/)).toBeInTheDocument();
  const list = within(screen.getByRole('list', { name: 'Suggested links' }));
  expect(list.getByText('Floor 1: North stairs (0.2 m)')).toBeInTheDocument();
  expect(list.getByText('Floor 1: North lift (0.1 m)')).toBeInTheDocument();

  userEvent.click(list.getAllByRole('button', { name: 'Link North stairs' })[0]);
  expect(within(screen.getByRole('list', { name: 'Suggested links' })).queryByText(/North stairs/)).not.toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: /Save floor 2/ }));
  expect(await screen.findByText(/Floor 2 saved/)).toBeInTheDocument();

  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  const stairs2 = floors[1].graph_topology.nodes.find((n) => n.id === 'F2_STAIRS_N');
  expect(findLinkedNodes(floors, 2, stairs2).map((l) => l.node.id)).toEqual(['F1_STAIRS_N']);
});

test('Link all joins every suggestion', async () => {
  await seedUnlinkedPairs();
  await openFloor2();
  userEvent.click(screen.getByRole('button', { name: 'Link all (2)' }));
  // Everything on the floor is linked, so the card goes away.
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Suggested floor links' })).not.toBeInTheDocument());

  userEvent.click(screen.getByRole('button', { name: /Save floor 2/ }));
  expect(await screen.findByText(/Floor 2 saved/)).toBeInTheDocument();
  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  ['F2_STAIRS_N', 'F2_ELEV_N'].forEach((id) => {
    const node = floors[1].graph_topology.nodes.find((n) => n.id === id);
    expect(findLinkedNodes(floors, 2, node)).toHaveLength(1);
  });
});

test('the distance limit controls what is suggested', async () => {
  const repo = getDemoAdminRepository();
  const { floors } = await repo.loadBuilding('ENG_MAIN');
  const f1 = floors[0].graph_topology;
  const f2 = floors[1].graph_topology;
  await repo.saveFloorTopology('ENG_MAIN', 1, { nodes: [...f1.nodes, vertical('F1_STAIRS_F', 'stairs', 700, 100, 'STAIRS_F1', 'Far stairs')], edges: f1.edges });
  await repo.saveFloorTopology('ENG_MAIN', 2, { nodes: [...f2.nodes, vertical('F2_STAIRS_F', 'stairs', 740, 100, 'STAIRS_F2', 'Far stairs')], edges: f2.edges });
  await openFloor2();
  expect(screen.getByText(/No matches nearby/)).toBeInTheDocument();
  userEvent.clear(screen.getByLabelText('Within (m)'));
  userEvent.type(screen.getByLabelText('Within (m)'), '5');
  expect(within(screen.getByRole('list', { name: 'Suggested links' })).getByText('Floor 1: Far stairs (4 m)')).toBeInTheDocument();
});
