/*
 * Public map behaviour when an admin deletes a floor while a visitor is
 * looking at it: the live "map updated" refresh must move the visitor to a
 * valid floor and drop selections/routes that pointed at deleted nodes.
 */
import {
  act, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import NavigationPage from './NavigationPage';
import { buildBuildingGraph } from '../services/graphBuilder';
import mockMapData from '../data/mockMapData.json';
import { loadBuildingGraph, subscribeToMapUpdates } from '../services/dbService';

jest.mock('../services/dbService', () => ({
  listBuildings: jest.fn(),
  loadBuildingGraph: jest.fn(),
  // No campus: the page shows the building on its own.
  loadCampusForBuilding: jest.fn(() => Promise.resolve(null)),
  subscribeToMapUpdates: jest.fn(),
}));

const [building] = mockMapData.buildings;
const dataFor = (floors) => ({
  building, floors, graph: buildBuildingGraph(floors, building.transition_weights), source: 'firestore',
});

let notifyMapUpdated;

beforeEach(() => {
  loadBuildingGraph.mockResolvedValueOnce(dataFor(mockMapData.floors));
  subscribeToMapUpdates.mockImplementation((id, onUpdate) => {
    notifyMapUpdated = onUpdate;
    return () => {};
  });
});

test('deleting the floor a visitor is viewing moves them to a valid floor and clears stale routes', async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&start=N100']}><NavigationPage /></MemoryRouter>);
  const destination = await screen.findByLabelText('Destination', { selector: 'select' });
  await waitFor(() => expect(screen.getByLabelText('Start location', { selector: 'select' })).toHaveValue('N100'));

  userEvent.selectOptions(destination, within(destination).getByRole('option', { name: "Dean's Office" }));
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: /^Floor 3/ }));
  expect(screen.getByRole('button', { name: /^Floor 3/ })).toHaveAttribute('aria-pressed', 'true');

  // Admin deletes floor 3 -> live update arrives with floors 1-2 only.
  loadBuildingGraph.mockResolvedValueOnce(dataFor(mockMapData.floors.filter((f) => f.floor_number !== 3)));
  await act(async () => { await notifyMapUpdated(building); });

  const floorNav = screen.getByRole('navigation', { name: 'Floor selector' });
  await waitFor(() => expect(within(floorNav).queryByRole('button', { name: /^Floor 3/ })).not.toBeInTheDocument());
  expect(within(floorNav).getByRole('button', { name: 'Floor 1' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('img', { name: /Map of floor 1/ })).toBeInTheDocument();

  // The destination on the deleted floor is cleared; the start (floor 1) stays.
  expect(screen.getByLabelText('Destination', { selector: 'select' })).toHaveValue('');
  expect(screen.getByLabelText('Start location', { selector: 'select' })).toHaveValue('N100');
  expect(screen.queryByText(/Route found:/)).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
