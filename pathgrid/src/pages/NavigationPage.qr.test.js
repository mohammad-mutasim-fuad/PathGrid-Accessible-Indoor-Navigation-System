/*
 * Public map opened from an admin-generated QR code:
 *   /?building=<id>&floor=<n>&start=<nodeId>
 * Uses the bundled sample building (Firebase is not configured under Jest).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <AppRoutes />
  </MemoryRouter>,
);

const waitForPlanner = async () => {
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  return { start, destination: screen.getByLabelText('Destination') };
};

const activeFloorButton = () => within(screen.getByRole('navigation', { name: 'Floor selector' }))
  .getAllByRole('button')
  .find((button) => button.getAttribute('aria-pressed') === 'true');

test('building + floor + start opens that floor with the start pre-selected', async () => {
  renderAt('/?building=ENG_MAIN&floor=1&start=N100');
  const { start } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('N100'));
  expect(screen.getByText('Start set from QR code: Main Entrance (West)')).toBeInTheDocument();
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 1/);
  expect(screen.getByRole('img', { name: /Map of floor 1/ })).toBeInTheDocument();
});

test('a QR code at an elevator works as a start point and can be routed from', async () => {
  renderAt('/?building=ENG_MAIN&floor=2&start=F2_ELEV_1');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('F2_ELEV_1'));
  expect(screen.getByText('Start set from QR code: Elevator 1 (Central)')).toBeInTheDocument();
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 2/);

  userEvent.selectOptions(destination, within(destination).getByRole('option', { name: "Dean's Office" }));
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
  expect(screen.getByText("Arrive at Dean's Office")).toBeInTheDocument();
});

test('the start node decides the floor when the floor parameter disagrees', async () => {
  renderAt('/?building=ENG_MAIN&floor=3&start=N100');
  const { start } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('N100'));
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 1/);
});

test('a floor without a start just opens that floor', async () => {
  renderAt('/?building=ENG_MAIN&floor=3');
  const { start } = await waitForPlanner();
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 3/);
  expect(start).toHaveValue('');
  expect(screen.queryByText(/QR code/)).not.toBeInTheDocument();
});

test.each([
  ['an out-of-range floor', '/?building=ENG_MAIN&floor=99'],
  ['a malformed floor', '/?building=ENG_MAIN&floor=2abc'],
  ['an empty floor', '/?building=ENG_MAIN&floor='],
])('%s falls back to the default floor', async (_, path) => {
  renderAt(path);
  await waitForPlanner();
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 1/);
});

test('an unknown start node shows a notice and normal navigation still works', async () => {
  renderAt('/?building=ENG_MAIN&floor=99&start=DELETED_NODE');
  const { start, destination } = await waitForPlanner();
  expect(await screen.findByText(/QR code location was not found/)).toBeInTheDocument();
  expect(start).toHaveValue('');
  expect(activeFloorButton()).toHaveAccessibleName(/^Floor 1/);

  userEvent.selectOptions(start, within(start).getByRole('option', { name: 'Main Entrance (West)' }));
  userEvent.selectOptions(destination, within(destination).getByRole('option', { name: 'Seminar Room 301' }));
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
});

test('an unknown building shows an error with a way back to the default map', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  renderAt('/?building=NO_SUCH_BUILDING&floor=2&start=N100');
  expect(await screen.findByRole('alert')).toHaveTextContent('The map could not be loaded.');
  expect(screen.getByText(/NO_SUCH_BUILDING/)).toBeInTheDocument();

  userEvent.click(screen.getByRole('link', { name: 'Open the default map' }));
  await waitForPlanner();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('Engineering Complex')).toBeInTheDocument();
  warn.mockRestore();
});
