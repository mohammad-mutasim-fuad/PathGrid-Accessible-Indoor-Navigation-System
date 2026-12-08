import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import RoomSelector from './RoomSelector';

const segment = (maneuver, instruction, from, to, distance) => ({
  maneuver, instruction, fromNodeId: from, toNodeId: to, distance,
});
const route = {
  found: true,
  totalDistance: 20,
  path: [],
  directions: [
    segment('depart', 'Start at Lobby and head toward Library', 'A', 'B', 5),
    segment('straight', 'Continue straight to Library', 'B', 'C', 5),
    segment('straight', 'Continue straight to Library', 'C', 'D', 10),
    segment('arrive', 'Arrive at Library', 'D', 'D', 0),
  ],
};
const merged = [
  { ...segment('depart', 'Start at Lobby and head toward Library', 'A', 'D', 20), nodeIds: ['A', 'B', 'C', 'D'], index: 0 },
  { ...segment('arrive', 'Arrive at Library', 'D', 'D', 0), nodeIds: ['D'], index: 1 },
];

const renderSelector = (props) => render(
  <MemoryRouter>
    <RoomSelector
      locations={[]}
      startNodeId="A"
      targetNodeId="D"
      onStartChange={() => {}}
      onTargetChange={() => {}}
      onSwap={() => {}}
      isWheelchairMode={false}
      onWheelchairModeChange={() => {}}
      onFindRoute={() => {}}
      route={route}
      {...props}
    />
  </MemoryRouter>,
);

test('directions list the merged steps visitors follow, not one per path point', async () => {
  const onStepSelect = jest.fn();
  renderSelector({ steps: merged, onStepSelect });
  expect(screen.getByText(/Route found: .*, 1 steps/)).toBeInTheDocument();
  const list = screen.getByRole('list');
  const items = within(list).getAllByRole('button');
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent('Start at Lobby and head toward Library');
  expect(items[0]).toHaveTextContent('20 m');
  await userEvent.click(items[0]);
  expect(onStepSelect).toHaveBeenCalledWith(merged[0]);
});

test('without merged steps the raw directions are listed', () => {
  renderSelector();
  expect(within(screen.getByRole('list')).getAllByRole('button')).toHaveLength(4);
});
