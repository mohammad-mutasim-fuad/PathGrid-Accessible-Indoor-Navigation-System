/*
 * "Report a problem" on the visitor map: the form, the place picked by the
 * visitor, what is sent, errors and the per-device limit.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { submitReport } from '../services/dbService';

jest.mock('../services/dbService', () => ({
  ...jest.requireActual('../services/dbService'),
  submitReport: jest.fn(),
}));

beforeEach(() => window.localStorage.clear());

const openForm = async (path = '/?building=ENG_MAIN&start=N100&to=N304') => {
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
  await screen.findByLabelText('Start location');
  userEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
  return screen.findByRole('dialog', { name: 'Report a problem' });
};

test('a visitor reports a problem about their destination', async () => {
  submitReport.mockResolvedValue();
  await openForm();
  expect(screen.getByLabelText('Where? (optional)')).toHaveValue('N304');
  userEvent.selectOptions(screen.getByLabelText('What went wrong?'), 'blocked');
  userEvent.type(screen.getByLabelText('Tell us more'), 'The corridor to the office was blocked by furniture.');
  userEvent.type(screen.getByLabelText('Your email or phone (optional)'), 'me@example.com');
  userEvent.click(screen.getByRole('button', { name: 'Send report' }));

  expect(await screen.findByText(/Thank you\. Your report was sent/)).toBeInTheDocument();
  expect(submitReport).toHaveBeenCalledWith(expect.objectContaining({
    building_id: 'ENG_MAIN',
    category: 'blocked',
    message: 'The corridor to the office was blocked by furniture.',
    node_id: 'N304',
    place_name: "Dean's Office",
    floor: 3,
    contact: 'me@example.com',
    status: 'new',
  }));
  userEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('missing details and sending failures are explained', async () => {
  submitReport.mockRejectedValueOnce(new Error('offline'));
  await openForm();
  userEvent.click(screen.getByRole('button', { name: 'Send report' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose what kind of problem it is. Describe the problem in a few words.');
  userEvent.selectOptions(screen.getByLabelText('What went wrong?'), 'other');
  userEvent.type(screen.getByLabelText('Tell us more'), 'Something is not right here.');
  userEvent.click(screen.getByRole('button', { name: 'Send report' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Your report could not be sent.'));
});

test('a device that just sent several reports is asked to wait', async () => {
  window.localStorage.setItem('pathgrid.reportsSent', JSON.stringify([Date.now(), Date.now(), Date.now()]));
  await openForm();
  userEvent.selectOptions(screen.getByLabelText('What went wrong?'), 'other');
  userEvent.type(screen.getByLabelText('Tell us more'), 'Another report about this.');
  userEvent.click(screen.getByRole('button', { name: 'Send report' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/several reports in the last hour/);
  expect(submitReport).not.toHaveBeenCalled();
});
