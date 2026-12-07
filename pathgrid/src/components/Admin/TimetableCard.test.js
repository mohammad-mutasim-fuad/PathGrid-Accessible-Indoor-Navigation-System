/*
 * Dashboard "Find my class (timetable)" in demo mode (seeded with the
 * sample timetable): upload a CSV, review the preview, save, remove.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

let confirmSpy;
beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
  confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => confirmSpy.mockRestore());

const openDashboard = async () => {
  render(<MemoryRouter initialEntries={['/admin/dashboard']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
};

const csv = (text) => new File([text], 'timetable.csv', { type: 'text/csv' });

test('the current timetable is summarised and a template can be downloaded', async () => {
  await openDashboard();
  expect(await screen.findByText('Visitors can search 4 courses (8 class sessions) by course code.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Download template' })).toHaveAttribute('download', 'pathgrid-timetable-template.csv');
});

test('uploading shows a preview with unmatched rooms and bad rows; saving replaces the timetable', async () => {
  await openDashboard();
  await screen.findByText(/Visitors can search 4 courses/);
  userEvent.upload(screen.getByLabelText('Timetable CSV file'), csv([
    'Course code,Course title,Room,Day,Start,End',
    'MTH 101,Calculus,Lecture Hall 201,Mon/Wed,10:00,11:00',
    'PHY 150,Physics,Gymnasium,Tue,9:00,10:00',
    'CHM 120,Chemistry,Lab 102 - Electronics,Someday,9:00,10:00',
  ].join('\n')));

  const preview = within(await screen.findByRole('region', { name: 'Timetable preview' }));
  expect(preview.getByText('timetable.csv: 1 course, 2 class sessions ready.')).toBeInTheDocument();
  expect(preview.getByText('1 room not found on the map (those classes are left out):')).toBeInTheDocument();
  expect(preview.getByText('“Gymnasium” (row 3)')).toBeInTheDocument();
  expect(preview.getByText('Row 4: day “Someday” not recognised.')).toBeInTheDocument();

  userEvent.click(preview.getByRole('button', { name: 'Replace the timetable' }));
  expect(await screen.findByText('Saved 1 course, 2 class sessions. Visitors can now search for them (demo session only).')).toBeInTheDocument();
  expect((await getDemoAdminRepository().getTimetable('ENG_MAIN')).map((e) => `${e.code}:${e.node_id}:${e.day}`)).toEqual(['MTH 101:N201:1', 'MTH 101:N201:3']);
});

test('a file without the needed columns is explained; the timetable can be removed', async () => {
  await openDashboard();
  await screen.findByText(/Visitors can search 4 courses/);
  userEvent.upload(screen.getByLabelText('Timetable CSV file'), csv('Name,Where\nA,B'));
  const preview = within(await screen.findByRole('region', { name: 'Timetable preview' }));
  expect(preview.getByText(/Missing columns: code, room, day, start, end/)).toBeInTheDocument();
  expect(preview.getByRole('button', { name: 'Replace the timetable' })).toBeDisabled();
  userEvent.click(preview.getByRole('button', { name: 'Cancel' }));

  userEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(await screen.findByText('Timetable removed (demo session only).')).toBeInTheDocument();
  expect(await getDemoAdminRepository().getTimetable('ENG_MAIN')).toEqual([]);
});
