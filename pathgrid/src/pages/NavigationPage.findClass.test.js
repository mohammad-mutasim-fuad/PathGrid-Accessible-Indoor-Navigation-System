/*
 * "Find my class" on the visitor map: typing a course code in "Find a
 * place" lists the class with its current or next session; choosing it sets
 * the room as the destination. Uses the sample timetable of the sample
 * building (Firebase is not configured under Jest).
 */
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';

const open = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN&start=N100']}><AppRoutes /></MemoryRouter>);
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Find a place' })).toHaveAttribute('placeholder', 'Room, name or course code…'));
};

test('a course code finds the class and its room; choosing it sets the destination', async () => {
  await open();
  userEvent.type(screen.getByRole('combobox', { name: 'Find a place' }), 'cse101');
  const list = within(screen.getByRole('listbox', { name: 'Matching places' }));
  const option = list.getByRole('option', { name: /CSE 101 · Introduction to Computing/ });
  expect(option).toHaveTextContent(/(now, until|today|Mon|Wed) .*Lecture Hall 101/);
  fireEvent.mouseDown(option);
  expect(screen.getByLabelText('Destination', { selector: 'select' })).toHaveValue('N102');
  expect(screen.getByText(/^Destination set to Lecture Hall 101 for CSE 101 \(/)).toBeInTheDocument();
});

test('course titles match too, and places still appear', async () => {
  await open();
  userEvent.type(screen.getByRole('combobox', { name: 'Find a place' }), 'robotics');
  const options = within(screen.getByRole('listbox', { name: 'Matching places' })).getAllByRole('option');
  expect(options[0]).toHaveTextContent('ROB 310 · Robotics Studio');
  expect(options.some((o) => /^Robotics Lab 302/.test(o.textContent))).toBe(true);
});
