/*
 * Offline campus download on the public map: the "Use without internet"
 * card in the route planner, opening the saved map with no building in the
 * link, and switching back to the live map once the connection returns.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NavigationPage from './NavigationPage';
import { buildBuildingGraph } from '../services/graphBuilder';
import mockMapData from '../data/mockMapData.json';
import { getSavedHomeBuildingId, listBuildings, loadBuildingGraph } from '../services/dbService';
import { canSaveOffline, getSavedSiteStatus } from '../services/offlineDownload';

jest.mock('../services/dbService', () => ({
  getSavedHomeBuildingId: jest.fn(),
  listBuildings: jest.fn(),
  loadBuildingGraph: jest.fn(),
  loadCampusForBuilding: jest.fn(() => Promise.resolve(null)),
  subscribeToMapUpdates: jest.fn(() => () => {}),
}));
jest.mock('../services/offlineDownload', () => ({
  canSaveOffline: jest.fn(() => true),
  getSavedSiteStatus: jest.fn(),
  removeSavedSite: jest.fn(),
  saveSiteForOffline: jest.fn(),
}));

const [building] = mockMapData.buildings;
const dataFor = (source) => ({
  building, floors: mockMapData.floors, graph: buildBuildingGraph(mockMapData.floors, building.transition_weights), source,
});
const RECORD = {
  key: 'building:ENG_MAIN', saved_at: '2026-12-08T10:00:00.000Z', bytes: 300 * 1024, home_building_id: 'ENG_MAIN',
};

let online;

beforeEach(() => {
  online = true;
  jest.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online);
  canSaveOffline.mockReturnValue(true);
  getSavedSiteStatus.mockResolvedValue(null);
});

afterEach(() => jest.restoreAllMocks());

const renderPage = (url) => render(<MemoryRouter initialEntries={[url]}><NavigationPage /></MemoryRouter>);

test('the route planner offers to save the building for offline use', async () => {
  loadBuildingGraph.mockResolvedValue(dataFor('firestore'));
  renderPage('/?building=ENG_MAIN');
  expect(await screen.findByRole('heading', { name: 'Use without internet' })).toBeInTheDocument();
  expect(screen.getByText(`Save ${building.building_name} on this device so the map and directions keep working without a connection.`))
    .toBeInTheDocument();
  await waitFor(() => expect(getSavedSiteStatus).toHaveBeenCalledWith('ENG_MAIN', {
    campus: null, buildings: [building],
  }));
});

test('offline with no building in the link, the saved map opens', async () => {
  online = false;
  listBuildings.mockRejectedValue(new Error('Failed to get documents because the client is offline.'));
  getSavedHomeBuildingId.mockResolvedValue('ENG_MAIN');
  getSavedSiteStatus.mockResolvedValue({ record: RECORD, stale: false });
  loadBuildingGraph.mockResolvedValue(dataFor('offline'));
  renderPage('/');
  expect(await screen.findByText(/Showing your saved map/)).toBeInTheDocument();
  expect(loadBuildingGraph).toHaveBeenCalledWith('ENG_MAIN');
});

test('with nothing saved, the offline error is shown as before', async () => {
  online = false;
  listBuildings.mockRejectedValue(new Error('Failed to get documents because the client is offline.'));
  getSavedHomeBuildingId.mockResolvedValue(null);
  renderPage('/');
  expect(await screen.findByRole('alert')).toHaveTextContent('Failed to get documents because the client is offline.');
});

test('a saved map switches to the live one when the connection returns', async () => {
  online = false;
  loadBuildingGraph.mockResolvedValueOnce(dataFor('offline')).mockResolvedValue(dataFor('firestore'));
  renderPage('/?building=ENG_MAIN');
  await screen.findByRole('heading', { name: 'Use without internet' });
  expect(loadBuildingGraph).toHaveBeenCalledTimes(1);

  online = true;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(loadBuildingGraph).toHaveBeenCalledTimes(2));
});
