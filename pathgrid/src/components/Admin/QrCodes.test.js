/*
 * Admin QR Code Generator: floor/node selection, live QR + URL updates,
 * Copy Link and Download PNG, and empty states.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import QrCodes from './QrCodes';
import { useAdminData } from './AdminDataContext';
import mockMapData from '../../data/mockMapData.json';

jest.mock('./AdminDataContext', () => ({ useAdminData: jest.fn() }));

const [building] = mockMapData.buildings;
const floors = mockMapData.floors.filter((floor) => floor.building_id === building.building_id);

const renderWith = (data = {}) => {
  useAdminData.mockReturnValue({
    mode: 'live', building, floors, ...data,
  });
  return render(<MemoryRouter><QrCodes /></MemoryRouter>);
};

const linkInput = () => screen.getByLabelText('Link');
const preview = () => screen.getByTestId('qr-preview');
const previewPath = () => preview().innerHTML;
const urlFor = (floor, node) => `http://localhost/?building=ENG_MAIN&floor=${floor}&start=${node}`;

afterEach(() => {
  jest.restoreAllMocks();
});

test('defaults to the default floor and its first entrance', () => {
  renderWith();
  expect(screen.getByRole('heading', { level: 1, name: 'QR Codes' })).toBeInTheDocument();
  expect(screen.getByLabelText('Floor')).toHaveValue(String(building.default_floor));
  expect(screen.getByLabelText('Start location')).toHaveValue('N100');
  expect(screen.getByRole('option', { name: 'Main Entrance (West) · Entrance (N100)' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Elevator 1 (Central) · Elevator (F1_ELEV_1)' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /Corridor|Hallway/ })).not.toBeInTheDocument();
  expect(linkInput()).toHaveValue(urlFor(1, 'N100'));
  expect(screen.getByRole('img', { name: 'QR code for Main Entrance (West) on Floor 1' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open link' })).toHaveAttribute('href', urlFor(1, 'N100'));
});

test('changing the node or floor updates the URL and QR code immediately', () => {
  renderWith();
  const firstPath = previewPath();

  userEvent.selectOptions(screen.getByLabelText('Start location'), 'F1_ELEV_1');
  expect(linkInput()).toHaveValue(urlFor(1, 'F1_ELEV_1'));
  const elevatorPath = previewPath();
  expect(elevatorPath).not.toBe(firstPath);

  userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
  const nodeSelect = screen.getByLabelText('Start location');
  expect(nodeSelect.value).toMatch(/^F2_|^N2/);
  expect(screen.queryByRole('option', { name: /\(F1_ELEV_1\)/ })).not.toBeInTheDocument();
  expect(linkInput()).toHaveValue(urlFor(2, nodeSelect.value));
  expect(previewPath()).not.toBe(elevatorPath);
  expect(screen.getByRole('img', { name: /on Floor 2$/ })).toBeInTheDocument();
});

test('Copy Link writes the URL to the clipboard', async () => {
  const writeText = jest.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  renderWith();

  userEvent.click(screen.getByRole('button', { name: 'Copy Link' }));
  expect(await screen.findByText('Link copied to clipboard.')).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(urlFor(1, 'N100'));
  expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
});

test('Copy Link falls back to execCommand and reports when copying is impossible', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: jest.fn().mockRejectedValue(new Error('denied')) },
    configurable: true,
  });
  document.execCommand = jest.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  renderWith();

  userEvent.click(screen.getByRole('button', { name: 'Copy Link' }));
  expect(await screen.findByText('Link copied to clipboard.')).toBeInTheDocument();
  expect(document.execCommand).toHaveBeenCalledWith('copy');

  userEvent.click(screen.getByRole('button', { name: 'Copied' }));
  expect(await screen.findByText(/Could not copy automatically/)).toBeInTheDocument();
  delete document.execCommand;
});

test('Download PNG renders the QR to a canvas and saves a named PNG file', async () => {
  const context = { fillRect: jest.fn(), fillStyle: '' };
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
  const blob = new Blob(['png'], { type: 'image/png' });
  HTMLCanvasElement.prototype.toBlob = jest.fn((callback) => callback(blob));
  URL.createObjectURL = jest.fn(() => 'blob:qr');
  URL.revokeObjectURL = jest.fn();
  const clicked = [];
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function recordClick() {
    clicked.push({ href: this.getAttribute('href'), download: this.download });
  });

  renderWith();
  userEvent.selectOptions(screen.getByLabelText('Start location'), 'F1_ELEV_1');
  userEvent.click(screen.getByRole('button', { name: 'Download PNG' }));

  expect(await screen.findByText('Downloaded pathgrid-qr-ENG_MAIN-fl1-F1_ELEV_1.png')).toBeInTheDocument();
  expect(clicked).toEqual([{ href: 'blob:qr', download: 'pathgrid-qr-ENG_MAIN-fl1-F1_ELEV_1.png' }]);
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  expect(context.fillRect).toHaveBeenCalled();
  // The temporary download link is removed again; only "Open link" remains.
  // The generator's own link (the sign kit below adds its print link).
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Open link', 'Open 14 signs to print']);
  delete HTMLCanvasElement.prototype.toBlob;
});

test('Download PNG shows an error when the browser cannot draw', async () => {
  renderWith();
  // setupTests stubs getContext() to return null, like a browser without canvas.
  userEvent.click(screen.getByRole('button', { name: 'Download PNG' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not create the PNG. This browser cannot draw images.');
});

test('a floor with no QR-eligible nodes explains what to do and shows no QR', () => {
  const corridorOnly = {
    building_id: 'ENG_MAIN',
    floor_number: 4,
    graph_topology: { nodes: [{ id: 'H4', type: 'corridor', x: 0, y: 0 }], edges: [] },
  };
  renderWith({ floors: [...floors, corridorOnly] });
  userEvent.selectOptions(screen.getByLabelText('Floor'), '4');
  expect(screen.getByText(/Floor 4 has no entrances, elevators/)).toBeInTheDocument();
  expect(screen.queryByTestId('qr-preview')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Link')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Download PNG' })).not.toBeInTheDocument();
});

test('selections fall back when the building data changes underneath', () => {
  const { rerender } = renderWith();
  userEvent.selectOptions(screen.getByLabelText('Floor'), '3');
  // Floor 3 was deleted elsewhere: the generator moves to a valid floor.
  useAdminData.mockReturnValue({
    mode: 'live', building, floors: floors.filter((floor) => floor.floor_number !== 3),
  });
  rerender(<MemoryRouter><QrCodes /></MemoryRouter>);
  expect(screen.getByLabelText('Floor')).toHaveValue('1');
  expect(linkInput()).toHaveValue(urlFor(1, 'N100'));
});

test.each([
  ['no building is loaded', { building: null, floors: [] }, /No building is loaded yet/],
  ['the building has no floors', { floors: [] }, /has no floors yet/],
  ['floors is malformed', { floors: null }, /has no floors yet/],
])('shows an empty state when %s', (_, data, message) => {
  renderWith(data);
  expect(screen.getByRole('status')).toHaveTextContent(message);
  expect(screen.queryByLabelText('Floor')).not.toBeInTheDocument();
});

test('demo mode explains that the public map uses the live database', () => {
  renderWith({ mode: 'demo' });
  expect(screen.getByText(/Demo mode: the public map shows the live database/)).toBeInTheDocument();
});

test('"Directions to" codes use ?to= and only list places visitors can choose', () => {
  renderWith();
  userEvent.click(screen.getByRole('radio', { name: 'Directions to' }));
  expect(screen.getByLabelText('Destination')).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /Elevator/ })).not.toBeInTheDocument();
  expect(linkInput()).toHaveValue('http://localhost/?building=ENG_MAIN&floor=1&to=N100');
  expect(screen.getByRole('img', { name: 'QR code with directions to Main Entrance (West) on Floor 1' })).toBeInTheDocument();
  userEvent.click(screen.getByRole('radio', { name: 'You are here' }));
  expect(linkInput()).toHaveValue('http://localhost/?building=ENG_MAIN&floor=1&start=N100');
});
