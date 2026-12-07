/*
 * QR Codes → "Print a sign kit" → the printable sheet, in demo mode.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

const openQrCodes = async () => {
  render(<MemoryRouter initialEntries={['/admin/qr-codes']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { name: 'Print a sign kit' });

};

test('"You are here" signs for the chosen place types and floor', async () => {
  await openQrCodes();
  expect(screen.getByRole('link', { name: 'Open 14 signs to print' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('checkbox', { name: 'Stairss' }));
  userEvent.selectOptions(screen.getByLabelText('Floors to include'), '1');
  userEvent.click(screen.getByRole('link', { name: 'Open 4 signs to print' }));

  expect(await screen.findByRole('heading', { level: 1, name: 'You are here signs: Engineering Complex (4)' })).toBeInTheDocument();
  const signs = screen.getAllByRole('article');
  expect(signs.map((s) => s.getAttribute('aria-label'))).toEqual([
    'You are here: Main Entrance (West), Floor 1',
    'You are here: Side Entrance (East, steps), Floor 1',
    'You are here: Elevator 1 (Central), Floor 1',
    'You are here: Elevator 2 (East), Floor 1',
  ]);
  expect(within(signs[0]).getByRole('img', { name: 'QR code: you are here Main Entrance (West)' })).toBeInTheDocument();
  expect(signs[0]).toHaveTextContent('?building=ENG_MAIN&floor=1&start=N100');
  expect(screen.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled();
});

test('"Directions to" posters for ticked destinations, half page', async () => {
  await openQrCodes();
  userEvent.click(screen.getByRole('radio', { name: /Directions to. posters/ }));
  expect(screen.queryByRole('link', { name: /to print/ })).not.toBeInTheDocument();
  userEvent.click(screen.getByRole('checkbox', { name: 'Cafeteria · Floor 1' }));
  userEvent.click(screen.getByRole('radio', { name: 'Half page (2 per A4 sheet)' }));
  userEvent.click(screen.getByRole('link', { name: 'Open 1 poster to print' }));
  const sign = await screen.findByRole('article', { name: 'Directions to: Cafeteria, Floor 1' });
  expect(sign).toHaveTextContent('Scan with your phone camera for step-by-step directions to Cafeteria.');
  expect(screen.getByText(/Two signs per page/)).toBeInTheDocument();
});

test('print uses the browser print window', async () => {
  const print = jest.spyOn(window, 'print').mockImplementation(() => {});
  render(<MemoryRouter initialEntries={['/admin/signs?building=ENG_MAIN&kind=start&types=entrance&floor=all&size=a4']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: 'You are here signs: Engineering Complex (2)' });
  userEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
  expect(print).toHaveBeenCalled();
  print.mockRestore();
});

test('signing in from a link keeps the whole link, query included', async () => {
  render(<MemoryRouter initialEntries={['/admin/signs?building=ENG_MAIN&kind=to&nodes=N104&size=a5']}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Directions posters: Engineering Complex (1)' })).toBeInTheDocument();
});
