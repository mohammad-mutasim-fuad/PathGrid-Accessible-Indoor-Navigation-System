/*
 * Public map loads the uploaded floor plan of the floor being viewed (the
 * floor document holds a firestore:floor_plans pointer).
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import NavigationPage from './NavigationPage';
import { buildBuildingGraph } from '../services/graphBuilder';
import mockMapData from '../data/mockMapData.json';
import { getFloorPlan, loadBuildingGraph, subscribeToMapUpdates } from '../services/dbService';
import { clearFloorPlanCache } from '../hooks/useFloorPlanSource';

jest.mock('../services/dbService', () => ({
  listBuildings: jest.fn(),
  loadBuildingGraph: jest.fn(),
  // No campus: the page shows the building on its own.
  loadCampusForBuilding: jest.fn(() => Promise.resolve(null)),
  subscribeToMapUpdates: jest.fn(() => () => {}),
  getFloorPlan: jest.fn(),
}));

const [building] = mockMapData.buildings;
const floors = mockMapData.floors.map((floor) => (floor.floor_number === 2
  ? { ...floor, floor_plan_image_url: 'firestore:floor_plans/ENG_MAIN_FL02#5' }
  : floor));

beforeEach(() => {
  clearFloorPlanCache();
  loadBuildingGraph.mockResolvedValue({
    building, floors, graph: buildBuildingGraph(floors, building.transition_weights), source: 'firestore',
  });
  subscribeToMapUpdates.mockImplementation(() => () => {});
  getFloorPlan.mockResolvedValue({ mime_type: 'image/webp', data: 'QUJD', width: 1000, height: 600 });
});

test('only the viewed floor\u2019s plan is fetched, when that floor is shown', async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN']}><NavigationPage /></MemoryRouter>);
  await screen.findByRole('img', { name: /Map of floor 1/ });
  expect(getFloorPlan).not.toHaveBeenCalled();

  userEvent.click(screen.getByRole('button', { name: 'Floor 2' }));
  await waitFor(() => expect(getFloorPlan).toHaveBeenCalledWith('ENG_MAIN_FL02', 'floor_plans'));
  expect(getFloorPlan).toHaveBeenCalledTimes(1);
});
