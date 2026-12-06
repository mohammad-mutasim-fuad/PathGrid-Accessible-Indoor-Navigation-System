/*
 * Labelling queue: names printed on the floor's PDF are offered as
 * one-click suggestions for the place being labelled.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LabelQueuePanel from './LabelQueuePanel';

const ROOM = {
  id: 'F1_R1', name: 'Room 1', type: 'room', x: 100, y: 100,
};
const LABELS = [
  { x: 130, y: 100, lines: ['C-008', 'Dining Services', 'A-040'] },
  { x: 160, y: 120, lines: ['Women’s', 'Restroom'] },
  { x: 140, y: 90, lines: ['To Quad'] },
  { x: 1900, y: 1900, lines: ['Far', 'A-999'] },
];

const renderQueue = (props = {}) => {
  const onUpdate = jest.fn();
  const onTypeChange = jest.fn();
  render(
    <LabelQueuePanel
      nodes={[ROOM]}
      selectedNode={ROOM}
      onSelect={jest.fn()}
      onUpdate={onUpdate}
      onTypeChange={onTypeChange}
      planLabels={LABELS}
      {...props}
    />,
  );
  return { onUpdate, onTypeChange };
};

test('nearby place names from the plan are offered, nearest first', () => {
  renderQueue();
  const group = within(screen.getByRole('group', { name: 'Names from the plan' }));
  const buttons = group.getAllByRole('button').map((b) => b.textContent);
  expect(buttons).toEqual(['Dining Services · A-040', 'Women’s Restroom']);
});

test('choosing one sets the name, number, old number and category', () => {
  const { onUpdate, onTypeChange } = renderQueue();
  userEvent.click(screen.getByRole('button', { name: 'Dining Services · A-040' }));
  expect(onUpdate).toHaveBeenCalledWith('F1_R1', {
    name: 'Dining Services', room_number: 'A-040', category: 'food', keywords: ['C-008'],
  });
  expect(onTypeChange).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Name of Room 1')).toHaveValue('Dining Services');
});

test('a restroom label also turns the room into a restroom', () => {
  const { onUpdate, onTypeChange } = renderQueue();
  userEvent.click(screen.getByRole('button', { name: 'Women’s Restroom' }));
  expect(onTypeChange).toHaveBeenCalledWith(ROOM, 'restroom');
  expect(onUpdate).toHaveBeenCalledWith('F1_R1', { name: 'Women’s Restroom', category: 'restroom_women' });
});

test('no suggestions without plan labels, or when every label is already used', () => {
  renderQueue({ planLabels: [] });
  expect(screen.queryByRole('group', { name: 'Names from the plan' })).not.toBeInTheDocument();
});

test('labels already used by another place are not offered again', () => {
  const used = { ...ROOM, id: 'F1_R2', name: 'Dining Services', room_number: 'A-040', x: 130, y: 100 };
  renderQueue({ nodes: [ROOM, used] });
  expect(screen.queryByRole('button', { name: /Dining Services/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Women’s Restroom' })).toBeInTheDocument();
});
