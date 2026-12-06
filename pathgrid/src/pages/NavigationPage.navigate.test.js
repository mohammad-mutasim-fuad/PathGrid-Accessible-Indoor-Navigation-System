/*
 * Turn-by-turn navigation mode on the visitor map: one step at a time, the
 * map follows each step's floor, read aloud, keyboard, arrival and exit.
 * Uses the bundled sample building: Main Entrance (Floor 1) to the Dean's
 * Office (Floor 3).
 */
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';

const renderRoute = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&start=N100&to=N304']}><AppRoutes /></MemoryRouter>);
  return screen.findByRole('button', { name: 'Start navigation' });
};

const panel = () => within(screen.getByRole('region', { name: 'Navigation' }));
const floorButton = (floor) => screen.getByRole('button', { name: new RegExp(`^Floor ${floor}\\b`) });
// The visible header ("Step 2 of 7 · to …"), not the screen-reader announcement.
const stepText = () => panel().getByText(/^Step \d+ of \d+ · to /).textContent;

// A minimal speech engine, so "read aloud" can be checked.
let spoken;
beforeEach(() => {
  spoken = [];
  window.localStorage.clear();
  window.SpeechSynthesisUtterance = function Utterance(text) { this.text = text; };
  window.speechSynthesis = {
    speak: (utterance) => spoken.push(utterance.text),
    cancel: jest.fn(),
  };
});
afterEach(() => {
  delete window.speechSynthesis;
  delete window.SpeechSynthesisUtterance;
});

test('starting navigation shows the first step in place of the route planner', async () => {
  userEvent.click(await renderRoute());
  expect(screen.queryByRole('region', { name: 'Route planner' })).not.toBeInTheDocument();
  expect(stepText()).toMatch(/^Step 1 of \d+ · to Dean's Office$/);
  expect(panel().getByRole('heading', { level: 2 })).toHaveTextContent(/^Start at Main Entrance \(West\)/);
  expect(panel().getByRole('heading', { level: 2 })).toHaveFocus();
  expect(panel().getByText(/left · (about \d+ min|less than a minute)/)).toBeInTheDocument();
  expect(panel().getByRole('button', { name: 'Previous' })).toBeDisabled();
  expect(floorButton(1)).toHaveAttribute('aria-pressed', 'true');
});

test('Next walks through the steps, switching the map to each step’s floor, and ends on arrival', async () => {
  userEvent.click(await renderRoute());
  const total = Number(/of (\d+)/.exec(stepText())[1]);
  let sawFloorChange = false;
  for (let i = 1; i < total; i += 1) {
    if (/^Take /.test(panel().getByRole('heading', { level: 2 }).textContent)) sawFloorChange = true;
    userEvent.click(panel().getByRole('button', { name: 'Next' }));
  }
  expect(sawFloorChange).toBe(true);
  expect(panel().getByRole('heading', { level: 2 })).toHaveTextContent("You have arrived at Dean's Office");
  expect(floorButton(3)).toHaveAttribute('aria-pressed', 'true');

  userEvent.click(panel().getByRole('button', { name: 'Previous' }));
  expect(stepText()).toMatch(new RegExp(`^Step ${total - 1} of ${total}`));
  userEvent.click(panel().getByRole('button', { name: 'Next' }));
  userEvent.click(panel().getByRole('button', { name: 'Done' }));
  expect(screen.queryByRole('region', { name: 'Navigation' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Route planner' })).toBeInTheDocument();
});

test('arrow keys move between steps and Escape ends navigation', async () => {
  userEvent.click(await renderRoute());
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(stepText()).toMatch(/^Step 2 of/);
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  expect(stepText()).toMatch(/^Step 1 of/);
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('region', { name: 'Navigation' })).not.toBeInTheDocument();
});

test('steps can be read aloud, and the choice is remembered', async () => {
  userEvent.click(await renderRoute());
  const toggle = panel().getByRole('button', { name: 'Read steps aloud' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(spoken).toEqual([]);
  userEvent.click(toggle);
  await waitFor(() => expect(spoken).toHaveLength(1));
  expect(spoken[0]).toMatch(/^Start at Main Entrance \(West\)/);
  userEvent.click(panel().getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(spoken).toHaveLength(2));
  expect(window.localStorage.getItem('pathgrid.readAloud')).toBe('1');
  expect(panel().getByRole('button', { name: 'Reading steps aloud' })).toHaveAttribute('aria-pressed', 'true');
});

test('screen readers hear each step through a live region', async () => {
  userEvent.click(await renderRoute());
  const live = screen.getByText(/^Step 1 of \d+\. Start at/);
  expect(live).toHaveAttribute('aria-live', 'polite');
});

test('without speech support there is no read-aloud button', async () => {
  delete window.speechSynthesis;
  userEvent.click(await renderRoute());
  expect(panel().queryByRole('button', { name: /aloud/ })).not.toBeInTheDocument();
});
