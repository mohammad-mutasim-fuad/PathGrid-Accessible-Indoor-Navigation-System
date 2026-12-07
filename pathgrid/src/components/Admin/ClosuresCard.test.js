/*
 * Dashboard "Closures & notices", end to end in demo mode: add an elevator
 * closure until a date, a notice until further notice, validation, and End
 * now. Closures are not publishing changes.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import { localDay } from '../../services/closures';
import './AdminRoutes';

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

const openDashboard = async () => {
  render(<MemoryRouter initialEntries={['/admin/dashboard']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
};

test('closing an elevator until a date, adding a notice, and ending a closure', async () => {
  await openDashboard();
  expect(screen.getByText('Nothing is closed right now.')).toBeInTheDocument();

  userEvent.selectOptions(screen.getByLabelText('Elevator'), 'ELEV_1');
  userEvent.type(screen.getByLabelText('Reason'), 'Maintenance');
  userEvent.type(screen.getByLabelText('Ends after (last day)'), localDay());
  userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByText(/^Added\. Visitors now see: “Elevator 1 \(Central\) is closed until .*: Maintenance\.” \(demo session only\)$/)).toBeInTheDocument();
  const list = within(screen.getByRole('list', { name: 'Active closures' }));
  expect(list.getByText(/Added by demo@pathgrid.local/)).toBeInTheDocument();

  userEvent.selectOptions(screen.getByLabelText('What is closed?'), 'notice');
  userEvent.selectOptions(screen.getByLabelText('About (optional)'), 'N304');
  userEvent.type(screen.getByLabelText('Notice'), 'Office hours 2–4 pm');
  userEvent.click(screen.getByLabelText('Until further notice'));
  userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByText(/Dean's Office: Office hours 2–4 pm \(until further notice\)\./, { selector: 'li span' })).toBeInTheDocument();

  const { building } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(building.closures.map((c) => [c.kind, c.until === null])).toEqual([['elevator', false], ['notice', true]]);

  const elevatorRow = within(screen.getByRole('list', { name: 'Active closures' })).getAllByRole('listitem')[0];
  userEvent.click(within(elevatorRow).getByRole('button', { name: 'End now' }));
  expect(await screen.findByText('Ended. Routes use it again. (demo session only)')).toBeInTheDocument();
  expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).building.closures).toHaveLength(1);
});

test('missing details are explained and nothing is saved', async () => {
  await openDashboard();
  userEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Choose the elevator\. Say why, so visitors know .* Choose an end date, or tick “Until further notice”\./);
  expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).building.closures).toBeUndefined();
});
