/*
 * Settings must render without errors when no building is loaded
 * (status 'empty': building === null, floors === []), including malformed
 * floors values.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Settings from './Settings';
import { useAdminData } from './AdminDataContext';

jest.mock('./AdminAuthContext', () => ({
  useAdminAuth: () => ({
    user: { uid: 'u1', email: 'facilities@university.edu', displayName: '' },
    isDemo: false,
    signOut: jest.fn(),
  }),
}));

jest.mock('./AdminDataContext', () => ({ useAdminData: jest.fn() }));

const renderWith = (data) => {
  useAdminData.mockReturnValue({
    mode: 'live', seedSampleData: jest.fn(), isSuper: true, ...data,
  });
  return render(<MemoryRouter><Settings /></MemoryRouter>);
};

test.each([
  ['floors is an empty array', []],
  ['floors is undefined', undefined],
  ['floors is null', null],
])('renders with building === null when %s', (_, floors) => {
  renderWith({ building: null, floors });

  expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  expect(screen.getByText('No building yet. Load the sample building below to get started.')).toBeInTheDocument();
  expect(screen.getByText('0 loaded (total_floors: —)')).toBeInTheDocument();
  expect(screen.getByText('Never')).toBeInTheDocument();
  expect(screen.getByText('Not set')).toBeInTheDocument();
  expect(screen.getByText(/There are no buildings in the database yet/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Load sample building' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Logout' })).toBeEnabled();
});

test('a minimal building (no optional fields) shows defaults', () => {
  renderWith({ building: { building_id: 'ENG_MAIN', building_name: 'Engineering Main Building' }, floors: [] });

  expect(screen.getByText('Engineering Main Building')).toBeInTheDocument();
  expect(screen.getByText('Auto')).toBeInTheDocument();
  expect(screen.getByText('Default (10 units = 1 m)')).toBeInTheDocument();
  expect(screen.getByText('Defaults')).toBeInTheDocument();
  expect(screen.getByText(/"ENG_MAIN" has no floors yet/)).toBeInTheDocument();
  expect(screen.queryByText(/No building yet/)).not.toBeInTheDocument();
});

describe('floor change cost', () => {
  const building = {
    building_id: 'ENG_MAIN', building_name: 'Engineering', transition_weights: { elevator: 10, stairs: 15 },
  };

  test('shows the current costs and saves new ones', async () => {
    const saveTransitionWeights = jest.fn().mockResolvedValue();
    renderWith({ building, floors: [], saveTransitionWeights });
    const stairs = screen.getByLabelText('Stairs, per floor (m)');
    expect(screen.getByLabelText('Elevator, per floor (m)')).toHaveValue(10);
    expect(stairs).toHaveValue(15);
    expect(screen.getByRole('button', { name: 'Save floor change costs' })).toBeDisabled();

    userEvent.clear(stairs);
    userEvent.type(stairs, '40');
    userEvent.click(screen.getByRole('button', { name: 'Save floor change costs' }));
    expect(saveTransitionWeights).toHaveBeenCalledWith({ elevator: 10, stairs: 40 });
    expect(await screen.findByText(/Floor change costs saved\. Routes use them right away\./)).toBeInTheDocument();
  });

  test('invalid costs are explained and cannot be saved', () => {
    renderWith({ building, floors: [], saveTransitionWeights: jest.fn() });
    const elevator = screen.getByLabelText('Elevator, per floor (m)');
    userEvent.clear(elevator);
    userEvent.type(elevator, '0');
    expect(screen.getByText(/The elevator cost must be a number above 0 and at most 500 m\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save floor change costs' })).toBeDisabled();
    userEvent.clear(elevator);
    expect(screen.getByText('Enter both costs.')).toBeInTheDocument();
  });

  test('defaults are shown when the building has no costs yet', () => {
    renderWith({ building: { building_id: 'B' }, floors: [], saveTransitionWeights: jest.fn() });
    expect(screen.getByLabelText('Stairs, per floor (m)')).toHaveValue(15);
  });
});

test('editors do not get the sample data loader (it replaces a building)', () => {
  renderWith({ building: null, floors: [], isSuper: false });
  expect(screen.queryByRole('button', { name: 'Load sample building' })).not.toBeInTheDocument();
});
