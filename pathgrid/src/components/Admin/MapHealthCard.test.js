/*
 * Dashboard "Map health" card on the sample building, end to end in demo
 * mode: verdict, issues, tips, and "Show in editor" opening the right
 * floor with the point selected.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

const openDashboard = async () => {
  render(<MemoryRouter initialEntries={['/admin/dashboard']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

test('the sample building has two things to fix and some tips', async () => {
  await openDashboard();
  expect(screen.getByText('No blocking problems, but 2 things should be fixed.')).toBeInTheDocument();
  const issues = within(screen.getByRole('list', { name: 'Map health issues' }));
  expect(issues.getByText('No step-free route to Server Room (Raised Floor)')).toBeInTheDocument();
  expect(issues.getByText('No step-free route to Side Entrance (East, steps)')).toBeInTheDocument();
  expect(issues.queryByText(/out of service/)).not.toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Show 1 tip' }));
  expect(issues.getByText('Elevator 2 (East) is out of service')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Hide tips' })).toHaveAttribute('aria-expanded', 'true');
});

test('"Show in editor" opens the floor with the point selected', async () => {
  await openDashboard();
  const issue = within(screen.getByRole('list', { name: 'Map health issues' }))
    .getByRole('listitem', { name: 'No step-free route to Server Room (Raised Floor)' });
  const link = within(issue).getByRole('link', { name: 'Show in editor' });
  expect(link).toHaveAttribute('href', '/admin/editor?floor=3&node=N307');
  userEvent.click(link);
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  expect(screen.getByLabelText('Floor')).toHaveValue('3');
  expect(screen.getByRole('heading', { name: 'Node properties' })).toBeInTheDocument();
  expect(screen.getAllByDisplayValue('Server Room (Raised Floor)').length).toBeGreaterThan(0);
});
