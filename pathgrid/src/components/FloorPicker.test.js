import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FloorPicker from './FloorPicker';

const floors = Array.from({ length: 15 }, (_, i) => i);

test('a tall building gets a scrolling floor list that stays inside the map', () => {
  render(<FloorPicker floors={floors} activeFloor={0} onFloorChange={() => {}} />);
  const nav = screen.getByRole('navigation', { name: 'Floor selector' });
  expect(nav.className).toMatch(/max-h-\[calc\(100%-5\.5rem\)\]/);
  expect(screen.getByRole('list').className).toMatch(/overflow-y-auto/);
  expect(screen.getAllByRole('button')).toHaveLength(15);
});

test('the list scrolls to the active floor when it is out of view', () => {
  const { rerender } = render(<FloorPicker floors={floors} activeFloor={14} onFloorChange={() => {}} />);
  const list = screen.getByRole('list');
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
  const floor0 = screen.getByRole('button', { name: 'Floor 0' });
  Object.defineProperty(floor0, 'offsetTop', { configurable: true, value: 700 });
  Object.defineProperty(floor0, 'offsetHeight', { configurable: true, value: 48 });
  rerender(<FloorPicker floors={floors} activeFloor={0} onFloorChange={() => {}} />);
  expect(list.scrollTop).toBe(548);
});

test('choosing a floor reports it', async () => {
  const onFloorChange = jest.fn();
  render(<FloorPicker floors={floors} activeFloor={0} onFloorChange={onFloorChange} routeFloors={[3]} />);
  await userEvent.click(screen.getByRole('button', { name: 'Floor 3, on your route' }));
  expect(onFloorChange).toHaveBeenCalledWith(3);
});
