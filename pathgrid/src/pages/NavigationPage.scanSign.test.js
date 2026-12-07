/*
 * "Lost? Scan the nearest sign": scanning a "you are here" sign from inside
 * the app sets the start there and recalculates the route (navigation
 * restarts on the new route). The camera is unavailable under jsdom, so
 * the photo fallback is used with a mocked decoder.
 */
import {
  render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { decodeImageFile } from '../services/qrDecoder';

jest.mock('../services/qrDecoder', () => ({
  createQrDecoder: jest.fn(async () => ({ decode: async () => null })),
  decodeImageFile: jest.fn(),
}));

const ORIGIN = window.location.origin;
const photo = (name = 'sign.jpg') => new File(['jpeg'], name, { type: 'image/jpeg' });

let originalMediaDevices;
beforeEach(() => {
  originalMediaDevices = navigator.mediaDevices;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
});
afterEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices });
});

const nav = () => within(screen.getByRole('region', { name: 'Navigation' }));

const startNavigation = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&start=N100&to=N304']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Start navigation' }));
};

const scanPhoto = async (text, name) => {
  decodeImageFile.mockResolvedValueOnce(text);
  const dialog = await screen.findByRole('dialog', { name: 'Scan a PathGrid sign' });
  userEvent.upload(within(dialog).getByLabelText('Photo of the sign'), photo(name));
};

test('while navigating, scanning a sign re-routes from the sign and restarts the steps', async () => {
  await startNavigation();
  userEvent.click(nav().getByRole('button', { name: 'Next' }));
  userEvent.click(nav().getByRole('button', { name: 'Lost? Scan the nearest sign' }));
  await scanPhoto(`${ORIGIN}/?building=ENG_MAIN&floor=3&start=N301`);

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.getByText('You are at Seminar Room 301. Route recalculated from here.')).toBeInTheDocument();
  const panel = within(screen.getByRole('region', { name: 'Navigation' }));
  expect(panel.getByText(/^Step 1 of \d+ · to /)).toBeInTheDocument();
  expect(panel.getByRole('heading', { level: 2 })).toHaveTextContent(/^Start at Seminar Room 301/);
  expect(screen.getByRole('button', { name: /^Floor 3\b/ })).toHaveAttribute('aria-pressed', 'true');
});

test('codes that are not "you are here" signs are explained and the scanner stays open', async () => {
  await startNavigation();
  userEvent.click(nav().getByRole('button', { name: 'Lost? Scan the nearest sign' }));
  await scanPhoto('https://evil.example/?building=ENG_MAIN&start=N301', 'a.jpg');
  expect(await screen.findByRole('alert')).toHaveTextContent('This QR code links to another website, not to this map. It was not opened.');
  await scanPhoto(`${ORIGIN}/?building=ENG_MAIN&to=N301`, 'b.jpg');
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/shows the way to a place, not where you are/));
  await scanPhoto(`${ORIGIN}/?building=ENG_MAIN&start=NOPE`, 'c.jpg');
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/no longer on the map/));
  expect(screen.getByRole('dialog', { name: 'Scan a PathGrid sign' })).toBeInTheDocument();
});

test('in the route planner, scanning sets the start; at the destination it says so', async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&to=N304']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Scan a sign to set where you are' }));
  await scanPhoto(`${ORIGIN}/?building=ENG_MAIN&start=N100`);
  await waitFor(() => expect(screen.getByLabelText('Start location')).toHaveValue('N100'));
  expect(screen.getByText(/You are at Main Entrance \(West\)\. Route recalculated from here\./)).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Start navigation' })).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Scan a sign to set where you are' }));
  await scanPhoto(`${ORIGIN}/?building=ENG_MAIN&start=N304`, 'here.jpg');
  expect(await screen.findByText("You are at Dean's Office, your destination.")).toBeInTheDocument();
});
