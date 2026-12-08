import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import OfflineSaveCard from './OfflineSaveCard';
import {
  canSaveOffline, getSavedSiteStatus, removeSavedSite, saveSiteForOffline,
} from '../services/offlineDownload';

jest.mock('../services/offlineDownload', () => ({
  canSaveOffline: jest.fn(),
  getSavedSiteStatus: jest.fn(),
  removeSavedSite: jest.fn(),
  saveSiteForOffline: jest.fn(),
}));

const RECORD = {
  key: 'campus:MAIN', saved_at: '2026-12-08T10:00:00.000Z', bytes: 2.5 * 1024 * 1024, home_building_id: 'LIB',
};
const CURRENT = { campus: { campus_id: 'MAIN' }, buildings: [{ building_id: 'LIB' }] };

let online;

const renderCard = (props = {}) => render(
  <OfflineSaveCard buildingId="LIB" placeName="Main campus" current={CURRENT} source="firestore" {...props} />,
);

beforeEach(() => {
  online = true;
  jest.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
  canSaveOffline.mockReturnValue(true);
  getSavedSiteStatus.mockResolvedValue(null);
  removeSavedSite.mockResolvedValue();
  saveSiteForOffline.mockImplementation(async (_id, { onProgress }) => {
    onProgress({ done: 1, total: 3 });
    return RECORD;
  });
});

afterEach(() => jest.restoreAllMocks());

test('renders nothing where maps cannot be saved, or for demo data', () => {
  canSaveOffline.mockReturnValue(false);
  const { container, rerender } = renderCard();
  expect(container).toBeEmptyDOMElement();
  canSaveOffline.mockReturnValue(true);
  rerender(<OfflineSaveCard buildingId="LIB" placeName="Main campus" current={CURRENT} source="mock" />);
  expect(container).toBeEmptyDOMElement();
});

test('saves the campus and shows what is stored', async () => {
  renderCard();
  expect(await screen.findByText(/Save Main campus on this device/)).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Save for offline use' }));
  expect(await screen.findByText('Main campus is saved. The map now works without a connection.')).toBeInTheDocument();
  expect(saveSiteForOffline).toHaveBeenCalledWith('LIB', expect.objectContaining({ onProgress: expect.any(Function) }));
  expect(screen.getByText(/Saved on this device · .* · 2\.5 MB/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove saved map' })).toBeInTheDocument();
  expect(getSavedSiteStatus).toHaveBeenCalledWith('LIB', CURRENT);
});

test('shows progress while saving', async () => {
  let finish;
  saveSiteForOffline.mockImplementation((_id, { onProgress }) => new Promise((resolve) => {
    onProgress({ done: 2, total: 5 });
    finish = () => resolve(RECORD);
  }));
  renderCard();
  userEvent.click(await screen.findByRole('button', { name: 'Save for offline use' }));
  expect(await screen.findByText(/Saving map… 2 of 5/)).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Saving progress' })).toHaveAttribute('value', '2');
  await act(async () => finish());
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

test('explains a failed save', async () => {
  saveSiteForOffline.mockRejectedValue(new Error('There is not enough free space on this device to save the map.'));
  renderCard();
  userEvent.click(await screen.findByRole('button', { name: 'Save for offline use' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The map could not be saved. There is not enough free space');
  expect(screen.getByRole('button', { name: 'Save for offline use' })).toBeEnabled();
});

test('cannot start a save while offline', async () => {
  online = false;
  renderCard();
  expect(await screen.findByRole('button', { name: 'Save for offline use' })).toBeDisabled();
  expect(screen.getByText('Connect to the internet to save the map.')).toBeInTheDocument();
});

test('removes a saved map', async () => {
  getSavedSiteStatus.mockResolvedValue({ record: RECORD, stale: false });
  renderCard();
  userEvent.click(await screen.findByRole('button', { name: 'Remove saved map' }));
  expect(await screen.findByText('Saved map removed from this device.')).toBeInTheDocument();
  expect(removeSavedSite).toHaveBeenCalledWith('campus:MAIN');
  expect(screen.getByRole('button', { name: 'Save for offline use' })).toBeInTheDocument();
});

test('an out-of-date saved map updates itself once while online', async () => {
  getSavedSiteStatus.mockResolvedValue({ record: { ...RECORD, saved_at: '2026-12-01T00:00:00.000Z' }, stale: true });
  renderCard();
  expect(await screen.findByText('Saved map updated.')).toBeInTheDocument();
  expect(saveSiteForOffline).toHaveBeenCalledTimes(1);
});

test('a failing automatic update is not retried in a loop', async () => {
  getSavedSiteStatus.mockResolvedValue({ record: RECORD, stale: true });
  saveSiteForOffline.mockRejectedValue(new Error('Network down'));
  renderCard();
  expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  await waitFor(() => expect(saveSiteForOffline).toHaveBeenCalledTimes(1));
});

test('a map opened from the saved copy says so and is not compared with itself', async () => {
  getSavedSiteStatus.mockResolvedValue({ record: RECORD, stale: false });
  renderCard({ source: 'offline' });
  expect(await screen.findByText(/Showing your saved map/)).toBeInTheDocument();
  expect(getSavedSiteStatus).toHaveBeenCalledWith('LIB', null);
});

test('passes axe when saving is offered and when a map is saved', async () => {
  const check = async () => {
    const { violations } = await axe.run(document.body, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  };
  const { unmount } = renderCard();
  await screen.findByRole('button', { name: 'Save for offline use' });
  await check();
  unmount();
  getSavedSiteStatus.mockResolvedValue({ record: RECORD, stale: false });
  renderCard();
  await screen.findByRole('button', { name: 'Remove saved map' });
  await check();
});
