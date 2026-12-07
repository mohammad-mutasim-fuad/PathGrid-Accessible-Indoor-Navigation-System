/*
 * Admin Reports inbox in demo mode (seeded with two visitor reports):
 * filters, status changes and the link to the spot in the editor.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

const openReports = async () => {
  render(<MemoryRouter initialEntries={['/admin/reports']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Reports' });
  await screen.findByRole('list', { name: 'Reports' });
};

const reportItems = () => within(screen.getByRole('list', { name: 'Reports' })).findAllByRole('listitem');

test('open reports are listed newest first, with what the visitor wrote', async () => {
  await openReports();
  const items = await reportItems();
  expect(items.map((li) => li.getAttribute('aria-label'))).toEqual(['The directions were wrong', 'An accessibility problem']);
  expect(items[1]).toHaveTextContent('visitor@example.com');
  expect(items[1]).toHaveTextContent('Side Entrance (East, steps) · Floor 1');
  expect(screen.getByRole('button', { name: 'Open (2)' })).toHaveAttribute('aria-pressed', 'true');
});

test('marking a report resolved moves it out of the open list', async () => {
  await openReports();
  const [first] = await reportItems();
  userEvent.click(within(first).getByRole('button', { name: 'Mark resolved' }));
  expect(await screen.findByText('Marked “Resolved”.')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Open (1)' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Resolved (1)' }));
  const resolved = within(screen.getByRole('list', { name: 'Reports' })).getByRole('listitem');
  expect(resolved).toHaveTextContent('Resolved by demo@pathgrid.local');
});

test('"Show in editor" opens the reported place', async () => {
  await openReports();
  const [, second] = await reportItems();
  userEvent.click(within(second).getByRole('link', { name: 'Show in editor' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
  expect(screen.getByLabelText('Floor')).toHaveValue('1');
  expect(screen.getByRole('heading', { name: 'Node properties' })).toBeInTheDocument();
});
