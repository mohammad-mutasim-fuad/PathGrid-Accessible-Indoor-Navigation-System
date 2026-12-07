/*
 * The visitor map records anonymous usage numbers: searches (found and not
 * found), routes and navigation, and arrivals from a QR sign.
 */
import {
  act, fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { trackUsage } from '../services/usageClient';

jest.mock('../services/usageClient', () => ({ trackUsage: jest.fn() }));

const open = async (path = '/?building=ENG_MAIN') => {
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  return start;
};
const calls = () => trackUsage.mock.calls.map((args) => args.join(' | '));

test('a search that leads to a place, and one that finds nothing', async () => {
  await open();
  const search = screen.getByRole('combobox', { name: 'Find a place' });
  userEvent.type(search, 'Cafeteria');
  fireEvent.mouseDown(within(screen.getByRole('listbox')).getAllByRole('option')[0]);
  expect(calls()).toContain('ENG_MAIN | search | Cafeteria');

  jest.useFakeTimers();
  try {
    userEvent.type(search, 'xyzzy');
    act(() => { jest.advanceTimersByTime(1600); });
  } finally {
    jest.useRealTimers();
  }
  expect(calls()).toContain('ENG_MAIN | search_empty | xyzzy');
});

test('a route found, navigation started, and arriving from a QR sign', async () => {
  const start = await open('/?building=ENG_MAIN&start=N100');
  expect(calls()).toContain('ENG_MAIN | qr_scan | N100');
  userEvent.selectOptions(start, 'N100');
  userEvent.selectOptions(screen.getByLabelText('Destination', { selector: 'select' }), 'N104');
  userEvent.click(screen.getByRole('button', { name: /find route/i }));
  userEvent.click(await screen.findByRole('button', { name: 'Start navigation' }));
  expect(calls()).toEqual(expect.arrayContaining(['ENG_MAIN | route | N100>N104', 'ENG_MAIN | navigation | N104']));
});
