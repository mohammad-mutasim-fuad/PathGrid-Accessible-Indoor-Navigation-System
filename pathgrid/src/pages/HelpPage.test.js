import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HelpPage from './HelpPage';
import { getAppCheckStatus } from '../services/appCheck';

jest.mock('../services/appCheck', () => ({ getAppCheckStatus: jest.fn() }));

const renderHelp = () => render(<MemoryRouter><HelpPage /></MemoryRouter>);

test('shows the reCAPTCHA notice when abuse protection is on', () => {
  getAppCheckStatus.mockReturnValue('on');
  renderHelp();
  expect(screen.getByText(/This site is protected by reCAPTCHA and the Google/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', 'https://policies.google.com/privacy');
  expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', 'https://policies.google.com/terms');
});

test('says nothing about reCAPTCHA when it is off', () => {
  getAppCheckStatus.mockReturnValue('off');
  renderHelp();
  expect(screen.queryByText(/reCAPTCHA/)).not.toBeInTheDocument();
});
