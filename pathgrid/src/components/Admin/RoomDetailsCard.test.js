/*
 * Dashboard "Room details from a spreadsheet" in demo mode: download,
 * upload an edited file, review the changes, save.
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

const openDashboard = async () => {
  render(<MemoryRouter initialEntries={['/admin/dashboard']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { name: 'Room details from a spreadsheet' });
};
const csv = (text) => new File([text], 'rooms.csv', { type: 'text/csv' });

test('the current details download as a CSV of every place', async () => {
  await openDashboard();
  const link = screen.getByRole('link', { name: 'Download current details' });
  expect(link).toHaveAttribute('download', 'pathgrid-rooms-ENG_MAIN.csv');
  const text = decodeURIComponent(link.getAttribute('href').split(',').slice(1).join(','));
  expect(text).toMatch(/Floor,ID,Name,Room number,Category,Department,Keywords,Hidden/);
  expect(text).toMatch(/1,N104,Cafeteria,/);
});

test('an edited file is reviewed, then saved to the floors', async () => {
  await openDashboard();
  userEvent.upload(screen.getByLabelText('Room details CSV file'), csv([
    'ID,Name,Category,Department,Keywords',
    'N104,Cafeteria,Cafeteria,Catering,canteen; food',
    'N107,Security Office,Office,Campus Security,',
    'NOPE,Ghost,,,',
  ].join('\n')));
  const review = within(await screen.findByRole('region', { name: 'Changes to review' }));
  expect(review.getByText('rooms.csv: 2 places will change.')).toBeInTheDocument();
  expect(review.getByRole('listitem', { name: 'Cafeteria · Floor 1' })).toHaveTextContent('keywords: (empty) → canteen; food');
  expect(review.getByText('Row 4: no place with the ID “NOPE”.')).toBeInTheDocument();

  userEvent.click(review.getByRole('button', { name: 'Save 2 changes' }));
  expect(await screen.findByText('Saved 2 places on 1 floor (demo session only). Publish on the Dashboard to show visitors.')).toBeInTheDocument();
  const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  const cafeteria = floors.find((f) => f.floor_number === 1).graph_topology.nodes.find((n) => n.id === 'N104');
  expect(cafeteria).toMatchObject({ department: 'Catering', keywords: ['canteen', 'food'] });
});
