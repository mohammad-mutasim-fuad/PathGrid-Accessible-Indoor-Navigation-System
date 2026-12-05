/*
 * Public map on a campus (roadmap step 7): one route planner for every
 * building, routes that leave one building and enter another, a building
 * picker, and QR links that name a node inside a building.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import NavigationPage from './NavigationPage';
import { buildBuildingGraph } from '../services/graphBuilder';
import { loadBuildingGraph, loadCampusForBuilding, subscribeToMapUpdates } from '../services/dbService';
import {
  CAMPUS, ENGINEERING, LIBRARY, SITE_CAMPUS,
} from '../test-utils/campusFixtures';

jest.mock('../services/dbService', () => ({
  listBuildings: jest.fn(),
  loadBuildingGraph: jest.fn(),
  loadCampusForBuilding: jest.fn(),
  subscribeToMapUpdates: jest.fn(),
  getFloorPlan: jest.fn(() => Promise.resolve(null)),
}));

const withGraph = ({ building, floors }) => ({
  building, floors, graph: buildBuildingGraph(floors, building.transition_weights), source: 'firestore',
});

let campus;
beforeEach(() => {
  campus = CAMPUS;
  loadBuildingGraph.mockImplementation(async (id) => withGraph(id === 'LIB' ? LIBRARY : ENGINEERING));
  loadCampusForBuilding.mockImplementation(async () => ({ campus, buildings: [ENGINEERING, LIBRARY] }));
  subscribeToMapUpdates.mockImplementation(() => () => {});
});

const renderAt = (path) => render(<MemoryRouter initialEntries={[path]}><NavigationPage /></MemoryRouter>);

const waitForPlanner = async () => {
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  return { start, destination: screen.getByLabelText('Destination') };
};

test('the planner lists places in every campus building, grouped by building and floor', async () => {
  renderAt('/?building=ENG_MAIN');
  const { destination } = await waitForPlanner();
  expect(screen.getByText('Main Campus · Engineering Complex')).toBeInTheDocument();
  const libraryGroup = within(destination).getByRole('group', { name: 'Library · Floor 1' });
  expect(within(libraryGroup).getByRole('option', { name: 'Reading Room · L-101' })).toBeInTheDocument();
  expect(within(destination).getByRole('group', { name: 'Engineering Complex · Floor 3' })).toBeInTheDocument();
  expect(screen.getByLabelText('Building')).toHaveValue('ENG_MAIN');
});

test('a QR start in one building routes to a room in another, with a prompt to follow the route', async () => {
  renderAt('/?building=ENG_MAIN&floor=1&start=N100');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('ENG_MAIN::N100'));
  expect(screen.getByText('Start set from QR code: Main Entrance (West)')).toBeInTheDocument();

  userEvent.selectOptions(destination, 'LIB::LIB_R1');
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
  expect(screen.getByText('Leave Engineering Complex at Main Entrance (West) and walk 120 m to Library, Library Entrance (Covered walkway)'))
    .toBeInTheDocument();
  expect(within(screen.getByLabelText('Building')).getByRole('option', { name: 'Library (on your route)' })).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Continue in Library, Floor 1' }));
  expect(screen.getByLabelText('Building')).toHaveValue('LIB');
  expect(screen.getByText('Main Campus · Library')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Map of floor 1\. Your route is highlighted/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Continue in|Switch to Floor/ })).not.toBeInTheDocument();
});

test('choosing a building on the map shows its floors', async () => {
  renderAt('/?building=ENG_MAIN');
  await waitForPlanner();
  expect(within(screen.getByRole('navigation', { name: 'Floor selector' })).getAllByRole('button')).toHaveLength(3);
  userEvent.selectOptions(screen.getByLabelText('Building'), 'LIB');
  expect(within(screen.getByRole('navigation', { name: 'Floor selector' })).getAllByRole('button')).toHaveLength(1);
});

test('a QR code in the library starts there', async () => {
  renderAt('/?building=LIB&start=LIB_R1');
  const { start } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('LIB::LIB_R1'));
  expect(screen.getByLabelText('Building')).toHaveValue('LIB');
});

test('wheelchair mode explains when the only connection has steps', async () => {
  campus = { ...CAMPUS, connections: [{ ...CAMPUS.connections[0], is_accessible: false }] };
  renderAt('/?building=ENG_MAIN&start=N100');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('ENG_MAIN::N100'));
  userEvent.click(screen.getByRole('switch', { name: 'Wheelchair accessible route' }));
  userEvent.selectOptions(destination, 'LIB::LIB_R1');
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/No step-free route from Main Entrance \(West\) to Reading Room/);
});

test('without a campus the page behaves exactly as for a single building', async () => {
  loadCampusForBuilding.mockResolvedValue(null);
  renderAt('/?building=ENG_MAIN&start=N100');
  const { start } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('N100'));
  expect(screen.queryByLabelText('Building')).not.toBeInTheDocument();
  expect(screen.getByText('Engineering Complex')).toBeInTheDocument();
});

test('a campus that fails to load falls back to the building', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  loadCampusForBuilding.mockRejectedValue(new Error('offline'));
  renderAt('/?building=ENG_MAIN&start=N100');
  const { start } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('N100'));
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Campus could not be loaded/), expect.any(Error));
  warn.mockRestore();
});

test('every campus building is watched for live map updates', async () => {
  renderAt('/?building=ENG_MAIN');
  await waitForPlanner();
  expect(subscribeToMapUpdates.mock.calls.map(([id]) => id).sort()).toEqual(['ENG_MAIN', 'LIB']);
});

test('a destination link names a place inside a campus building', async () => {
  renderAt('/?building=LIB&to=LIB_R1');
  const { destination } = await waitForPlanner();
  await waitFor(() => expect(destination).toHaveValue('LIB::LIB_R1'));
  expect(screen.getByRole('button', { name: 'Share directions to Reading Room · L-101' })).toBeInTheDocument();
});

test('with a site map, the route goes outside: "Continue outside", then into the other building', async () => {
  campus = SITE_CAMPUS;
  renderAt('/?building=ENG_MAIN&floor=1&start=N100');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('ENG_MAIN::N100'));
  // Site points are routable but never offered as places.
  expect(within(destination).queryByRole('group', { name: /Outdoors/ })).not.toBeInTheDocument();

  userEvent.selectOptions(destination, 'LIB::LIB_R1');
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
  expect(screen.getByText('Leave Engineering Complex at Main Entrance (West)')).toBeInTheDocument();
  expect(screen.getByText('Enter Library at Library Entrance')).toBeInTheDocument();
  // Outdoors is not counted as a floor.
  expect(screen.getByText(/· 2 floors$/)).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Continue outside' }));
  expect(screen.getByLabelText('Building')).toHaveValue('__site__');
  expect(screen.getByText('Main Campus · Outdoors')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Floor selector' })).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Your route is highlighted/ })).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Continue in Library, Floor 1' }));
  expect(screen.getByLabelText('Building')).toHaveValue('LIB');
});
