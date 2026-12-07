/*
 * Draft and publish on the Dashboard, end to end in demo mode: publish the
 * first version, see unpublished changes after an edit, publish again with a
 * note, browse the history and restore an earlier version.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

let confirmSpy;
beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => confirmSpy.mockRestore());

const openDashboard = async () => {
  render(<MemoryRouter initialEntries={['/admin/dashboard']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
};


test('publish, change, publish again with a note, then restore the first version', async () => {
  await openDashboard();
  expect(screen.getByText(/Not published yet: visitors see your changes as soon as you save them/)).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Publish first version' }));
  expect(await screen.findByText('Published version 1. Visitors now see it (demo session only).')).toBeInTheDocument();
  expect(await screen.findByText(/Visitors see version 1, published .* by demo@pathgrid.local\. Nothing new to publish\./)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled();

  // An admin adds a point in the Map Editor and saves the floor.
  const repo = getDemoAdminRepository();
  const before = (await repo.loadBuilding('ENG_MAIN')).floors.find((f) => f.floor_number === 1).graph_topology.nodes.length;
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  userEvent.click(screen.getByRole('link', { name: 'Map Editor' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
  userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
  expect(await screen.findByRole('link', { name: 'Saved but not published: publish on the Dashboard' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('link', { name: 'Saved but not published: publish on the Dashboard' }));
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
  expect(screen.getByText(/You have unpublished changes\. Visitors still see version 1/)).toBeInTheDocument();

  userEvent.type(screen.getByLabelText('What changed? (optional)'), 'Added a point');
  userEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  expect(await screen.findByText('Published version 2. Visitors now see it (demo session only).')).toBeInTheDocument();

  userEvent.click(await screen.findByRole('button', { name: 'Version history (2)' }));
  const history = within(screen.getByRole('list', { name: 'Version history' }));
  expect(within(history.getByRole('listitem', { name: 'Version 2' })).getByText('Live')).toBeInTheDocument();
  expect(history.getByRole('listitem', { name: 'Version 2' })).toHaveTextContent('Added a point');

  userEvent.click(history.getByRole('button', { name: 'Restore version 1' }));
  expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Restore version 1\?/));
  expect(await screen.findByText('Restored version 1. Visitors see it again (demo session only).')).toBeInTheDocument();
  const restored = await repo.loadBuilding('ENG_MAIN');
  expect(restored.building.published_version).toBe(1);
  expect(restored.floors.find((f) => f.floor_number === 1).graph_topology.nodes).toHaveLength(before);
  expect(await screen.findByText(/Visitors see version 1, published/)).toBeInTheDocument();
});

test('cancelling a restore changes nothing', async () => {
  await getDemoAdminRepository().publishBuilding('ENG_MAIN', { note: 'first' });
  await getDemoAdminRepository().publishBuilding('ENG_MAIN', { note: 'second' });
  await openDashboard();
  confirmSpy.mockReturnValue(false);
  userEvent.click(await screen.findByRole('button', { name: /Version history/ }));
  userEvent.click(await screen.findByRole('button', { name: 'Restore version 1' }));
  expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).building.published_version).toBe(2);
});
