/*
 * Admin Usage page in demo mode (seeded with sample numbers).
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

const openUsage = async () => {
  render(<MemoryRouter initialEntries={['/admin/usage']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Usage' });
  return screen.findByRole('region', { name: 'Totals, last 7 days' });
};
const items = (name) => within(screen.getByRole('list', { name })).getAllByRole('listitem').map((li) => li.textContent);

test('last 7 days: totals and ranked lists, with place names', async () => {
  const totals = await openUsage();
  expect(totals).toHaveTextContent('Routes found25');
  expect(totals).toHaveTextContent('QR signs scanned23');
  expect(items('Searches that found nothing')).toEqual(['library9', 'printer4', 'prayer room2']);
  expect(items('Top searches')[0]).toBe('cafeteria19');
  expect(items('Routes that could not be found')[0]).toBe('Side Entrance (East, steps) · Floor 1 → Conference Room 305 · Floor 33');
  expect(items('QR signs scanned')[0]).toBe('Main Entrance (West) · Floor 117');
});

test('last 30 days includes older numbers', async () => {
  await openUsage();
  userEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
  await screen.findByRole('region', { name: 'Totals, last 30 days' });
  expect(items('Top searches')[0]).toBe('cafeteria34');
});
