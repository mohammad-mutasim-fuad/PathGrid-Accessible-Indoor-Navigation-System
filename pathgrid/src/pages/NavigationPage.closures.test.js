/*
 * Visitors and temporary closures: notices are shown, routes avoid closed
 * elevators, and a notice about the destination is pointed out. The sample
 * building is loaded with closures added the way dbService applies them.
 */
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { localDay } from '../services/closures';

const mockClosures = { current: [] };

jest.mock('../services/dbService', () => {
  const actual = jest.requireActual('../services/dbService');
  const { applyClosures } = jest.requireActual('../services/closures');
  const { buildBuildingGraph } = jest.requireActual('../services/graphBuilder');
  return {
    ...actual,
    loadBuildingGraph: async (id) => {
      const loaded = await actual.loadBuildingGraph(id);
      const building = { ...loaded.building, closures: mockClosures.current };
      const floors = applyClosures(loaded.floors, building.closures);
      return {
        ...loaded, building, floors, graph: buildBuildingGraph(floors, building.transition_weights),
      };
    },
  };
});

const routeText = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&start=N100&to=N304']}><AppRoutes /></MemoryRouter>);
  await screen.findByRole('button', { name: 'Start navigation' });
  return screen.getByRole('region', { name: 'Route planner' }).textContent;
};

test('without closures the route takes Elevator 1 and there are no notices', async () => {
  mockClosures.current = [];
  expect(await routeText()).toMatch(/Take Elevator 1 \(Central\)/);
  expect(screen.queryByRole('region', { name: 'Notices' })).not.toBeInTheDocument();
});

test('a closed elevator is avoided and announced; a notice about the destination is pointed out', async () => {
  mockClosures.current = [
    {
      id: 'X1', kind: 'elevator', elevator: 'ELEV_1', reason: 'Maintenance', until: null,
    },
    {
      id: 'X2', kind: 'notice', place: 'N304', reason: 'Office hours 2–4 pm today', until: localDay(),
    },
    {
      id: 'X3', kind: 'notice', reason: 'This one has ended', until: '2000-01-01',
    },
  ];
  const text = await routeText();
  expect(text).not.toMatch(/Take Elevator 1/);
  expect(text).toMatch(/Take Staircase/);

  const notices = within(screen.getByRole('region', { name: 'Notices' }));
  expect(notices.getByText('2 notices')).toBeInTheDocument();
  expect(notices.getByText('Elevator 1 (Central) is closed until further notice: Maintenance.')).toBeInTheDocument();
  expect(notices.queryByText(/has ended/)).not.toBeInTheDocument();
  expect(screen.getByRole('note')).toHaveTextContent(/^About your destination: Dean's Office: Office hours 2–4 pm today \(until /);
});
