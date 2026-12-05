/*
 * Visitor tools (roadmap step 8): place search, "nearest" shortcuts,
 * destination links (?to=) and sharing directions. Uses the bundled sample
 * building (Firebase is not configured under Jest).
 */
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';

const renderAt = (path) => render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);

const waitForPlanner = async () => {
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  return { start, destination: screen.getByLabelText('Destination', { selector: 'select' }) };
};

const search = () => screen.getByRole('combobox', { name: 'Find a place' });

test('searching and choosing a result sets the destination', async () => {
  renderAt('/');
  const { destination } = await waitForPlanner();
  userEvent.type(search(), 'dean');
  const list = screen.getByRole('listbox', { name: 'Matching places' });
  expect(within(list).getByRole('option', { name: /Dean's Office/ })).toBeInTheDocument();
  fireEvent.mouseDown(within(list).getByRole('option', { name: /Dean's Office/ }));
  expect(destination).toHaveValue('N304');
  expect(search()).toHaveValue('');
  expect(screen.getByText("Destination set to Dean's Office.")).toBeInTheDocument();
});

test('the keyboard moves through results and Enter picks one', async () => {
  renderAt('/');
  const { destination } = await waitForPlanner();
  userEvent.type(search(), 'restroom');
  const options = within(screen.getByRole('listbox', { name: 'Matching places' })).getAllByRole('option');
  expect(options.length).toBeGreaterThan(1);
  expect(search()).toHaveAttribute('aria-activedescendant', options[0].id);
  userEvent.type(search(), '{arrowdown}');
  expect(search()).toHaveAttribute('aria-activedescendant', options[1].id);
  userEvent.type(search(), '{enter}');
  expect(destination.value).not.toBe('');
  expect(screen.queryByRole('listbox', { name: 'Matching places' })).not.toBeInTheDocument();
});

test('a search with no matches says so', async () => {
  renderAt('/');
  await waitForPlanner();
  userEvent.type(search(), 'zzzz');
  expect(screen.getByText('No places match “zzzz”.')).toBeInTheDocument();
});

test('a destination link with a QR start shows the route straight away', async () => {
  renderAt('/?building=ENG_MAIN&start=N100&to=N304');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(start).toHaveValue('N100'));
  expect(destination).toHaveValue('N304');
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
  expect(screen.getByText("Arrive at Dean's Office")).toBeInTheDocument();
});

test('a destination link without a start waits for the visitor to choose one', async () => {
  renderAt('/?building=ENG_MAIN&to=N304');
  const { start, destination } = await waitForPlanner();
  await waitFor(() => expect(destination).toHaveValue('N304'));
  expect(screen.queryByText(/Route found:/)).not.toBeInTheDocument();
  userEvent.selectOptions(start, 'N100');
  userEvent.click(screen.getByRole('button', { name: 'Find Route' }));
  expect(await screen.findByText(/Route found:/)).toBeInTheDocument();
});

test('an unknown destination in a link is explained', async () => {
  renderAt('/?building=ENG_MAIN&to=NOPE');
  await waitForPlanner();
  expect(await screen.findByText('The destination in this link was not found. Please choose one.')).toBeInTheDocument();
});

test('sharing copies a link to the destination', async () => {
  const writeText = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  renderAt('/?building=ENG_MAIN&to=N304');
  await waitForPlanner();
  userEvent.click(await screen.findByRole('button', { name: "Share directions to Dean's Office" }));
  expect(await screen.findByText(/Link copied\./)).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith('http://localhost/?building=ENG_MAIN&to=N304');
});

test('the native share sheet is used when available', async () => {
  const shareFn = jest.fn().mockResolvedValue();
  navigator.share = shareFn;
  renderAt('/?building=ENG_MAIN&to=N304');
  await waitForPlanner();
  userEvent.click(await screen.findByRole('button', { name: "Share directions to Dean's Office" }));
  await waitFor(() => expect(shareFn).toHaveBeenCalledWith({
    title: "Directions to Dean's Office", url: 'http://localhost/?building=ENG_MAIN&to=N304',
  }));
  delete navigator.share;
});

test('"Nearest restroom" routes to the closest restroom by walking distance', async () => {
  renderAt('/');
  const { start, destination } = await waitForPlanner();
  const nearest = within(screen.getByRole('group', { name: 'Quick destinations' })).getByRole('button', { name: 'Nearest restroom' });
  expect(nearest).toBeDisabled();
  userEvent.selectOptions(start, 'N100');
  userEvent.click(nearest);
  expect(destination).toHaveValue('N105');
  expect(await screen.findByText('Arrive at Accessible Restroom')).toBeInTheDocument();
});

test('"Nearest exit" in wheelchair mode skips exits with steps', async () => {
  renderAt('/');
  const { start, destination } = await waitForPlanner();
  userEvent.selectOptions(start, 'N105');
  userEvent.click(screen.getByRole('switch', { name: 'Wheelchair accessible route' }));
  userEvent.click(screen.getByRole('button', { name: 'Nearest exit' }));
  expect(destination).toHaveValue('N100');
});
