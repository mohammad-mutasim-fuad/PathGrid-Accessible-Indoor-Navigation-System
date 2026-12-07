/*
 * "More options" on the visitor map: route preferences and display options,
 * remembered on the device.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { PREFERENCES_KEY } from '../services/preferences';

const open = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN']}><AppRoutes /></MemoryRouter>);
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
};

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-text-size');
  document.documentElement.removeAttribute('data-contrast');
});

test('options are behind "More options" and apply at once', async () => {
  await open();
  const more = screen.getByRole('button', { name: 'More options' });
  expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('switch', { name: 'Larger text' })).not.toBeInTheDocument();
  userEvent.click(more);
  userEvent.click(screen.getByRole('switch', { name: 'Larger text' }));
  userEvent.click(screen.getByRole('switch', { name: 'High contrast' }));
  userEvent.click(screen.getByRole('switch', { name: 'Fewer turns' }));
  expect(screen.getByRole('switch', { name: 'Larger text' })).toHaveAttribute('aria-checked', 'true');
  expect(document.documentElement).toHaveAttribute('data-text-size', 'large');
  expect(document.documentElement).toHaveAttribute('data-contrast', 'high');
  expect(screen.getByRole('button', { name: 'More options (3 on)' })).toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem(PREFERENCES_KEY))).toMatchObject({ largeText: true, highContrast: true, fewerTurns: true });
});

test('"avoid stairs" is hidden in wheelchair mode, which already avoids them', async () => {
  await open();
  userEvent.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.getByRole('switch', { name: 'Avoid stairs when possible' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('switch', { name: 'Wheelchair accessible route' }));
  expect(screen.queryByRole('switch', { name: 'Avoid stairs when possible' })).not.toBeInTheDocument();
});

test('saved options come back on the next visit, and a route still works with them', async () => {
  window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ avoidStairs: true, fewerTurns: true }));
  await open();
  expect(screen.getByRole('button', { name: 'More options (2 on)' })).toBeInTheDocument();
  const start = screen.getByLabelText('Start location');
  const values = within(start).getAllByRole('option').map((o) => o.value).filter(Boolean);
  userEvent.selectOptions(start, values[0]);
  userEvent.selectOptions(screen.getByLabelText('Destination', { selector: 'select' }), values[values.length - 1]);
  userEvent.click(screen.getByRole('button', { name: /find route/i }));
  expect(await screen.findByRole('button', { name: 'Start navigation' })).toBeInTheDocument();
});
