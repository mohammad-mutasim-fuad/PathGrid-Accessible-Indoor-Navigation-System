/*
 * Map Editor "Line up with Floor N" in demo mode (the sample floors line up).
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

const openEditor = async (floor) => {
  render(<MemoryRouter initialEntries={[`/admin/editor?floor=${floor}`]}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Map Editor' });
};

test('the lowest floor anchors the grid: no alignment panel', async () => {
  await openEditor(1);
  expect(screen.queryByRole('heading', { name: /Line up with Floor/ })).not.toBeInTheDocument();
});

test('floor 2 lines up with floor 1; a manual shift is saved and then flagged', async () => {
  await openEditor(2);
  expect(await screen.findByRole('heading', { name: 'Line up with Floor 1' })).toBeInTheDocument();
  expect(screen.getByText('Now: not shifted.')).toBeInTheDocument();
  expect(screen.getByText(/^Lined up with Floor 1: \d+ of \d+ stairs and lifts match\.$/)).toBeInTheDocument();

  userEvent.clear(screen.getByLabelText('Right (+) / left (−)'));
  userEvent.type(screen.getByLabelText('Right (+) / left (−)'), '100');
  userEvent.click(screen.getByRole('button', { name: 'Save shift' }));
  expect(await screen.findByText('Floor 2: shift 10 m right saved.')).toBeInTheDocument();
  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(floors.find((f) => f.floor_number === 2).alignment).toEqual({ dx: 100, dy: 0 });

  // The linked stairs and lifts now say the shift is wrong.
  const suggested = await screen.findByText((_, element) => element?.tagName === 'P' && element.textContent.startsWith('Suggested: '));
  expect(suggested).toHaveTextContent(/^Suggested: no shift \(from \d+ linked stairs and lifts\)\.$/);
  userEvent.click(screen.getByRole('button', { name: 'Apply suggestion' }));
  expect(await screen.findByText('Floor 2: no shift saved.')).toBeInTheDocument();
});

test('the floor below can be shown underneath; saving waits for unsaved edits', async () => {
  await openEditor(2);
  const ghost = await screen.findByRole('checkbox', { name: 'Show Floor 1 underneath' });
  userEvent.click(ghost);
  expect(ghost).toBeChecked();
  userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
  expect(screen.getByText('Save the floor first: shifting it reloads the building.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
  expect(within(screen.getByRole('group', { name: 'Shift by hand (map units)' })).getByRole('button', { name: 'Save shift' })).toBeDisabled();
});
