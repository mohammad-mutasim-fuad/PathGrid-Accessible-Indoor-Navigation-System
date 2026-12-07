/*
 * Automated accessibility checks (axe-core, WCAG 2.2 A/AA + best practice)
 * over the main visitor and admin screens, plus the keyboard behaviour axe
 * cannot see: skip links, focus kept inside dialogs and returned on close.
 *
 * Colour contrast is not checked here (jsdom has no layout); the browser
 * audit in docs/accessibility.md covers it.
 */
import axe from 'axe-core';
import {
  fireEvent, render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from './App';
import { resetDemoAdminRepository } from './services/adminService';
import './components/Admin/AdminRoutes';

const expectNoViolations = async (context = document.body) => {
  const { violations } = await axe.run(context, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  const summary = violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')})`);
  expect(summary).toEqual([]);
};

// Where keyboard focus is (Testing Library has no query for it).
// eslint-disable-next-line testing-library/no-node-access
const focused = () => document.activeElement;

const openMap = async () => {
  render(<MemoryRouter initialEntries={['/?building=ENG_MAIN']}><AppRoutes /></MemoryRouter>);
  const start = await screen.findByLabelText('Start location');
  await waitFor(() => expect(within(start).getAllByRole('option').length).toBeGreaterThan(1));
  return start;
};

const findRoute = async () => {
  const start = await openMap();
  const values = within(start).getAllByRole('option').map((o) => o.value).filter(Boolean);
  userEvent.selectOptions(start, values[0]);
  userEvent.selectOptions(screen.getByLabelText('Destination', { selector: 'select' }), values[values.length - 1]);
  userEvent.click(screen.getByRole('button', { name: /find route/i }));
  return screen.findByRole('button', { name: 'Start navigation' });
};

const openAdmin = async (path) => {
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1 });
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

describe('visitor screens pass axe', () => {
  test('route planner, with the map name as the page heading', async () => {
    await openMap();
    expect(screen.getByRole('heading', { level: 1, name: /PathGrid/ })).toBeInTheDocument();
    await expectNoViolations();
  });

  test('a found route and navigation mode', async () => {
    userEvent.click(await findRoute());
    await screen.findByRole('region', { name: 'Navigation' });
    await expectNoViolations();
  });

  test('the report dialog', async () => {
    await openMap();
    userEvent.click(screen.getByRole('button', { name: 'Report a problem' }));
    await expectNoViolations(await screen.findByRole('dialog'));
  });

  test('help', async () => {
    render(<MemoryRouter initialEntries={['/help']}><AppRoutes /></MemoryRouter>);
    await screen.findByRole('heading', { level: 1 });
    await expectNoViolations();
  });
});

describe('admin screens pass axe', () => {
  test.each(['/admin/dashboard', '/admin/buildings', '/admin/editor', '/admin/qr-codes', '/admin/reports', '/admin/admins', '/admin/usage'])('%s', async (path) => {
    await openAdmin(path);
    await waitFor(() => expect(screen.queryByText(/^Loading/)).not.toBeInTheDocument());
    await expectNoViolations();
  });
});

describe('keyboard', () => {
  test('skip links move focus to the route planner and the admin page content', async () => {
    await openMap();
    userEvent.click(screen.getByRole('link', { name: 'Skip to route planner' }));
    expect(screen.getByRole('region', { name: 'Route planner' })).toHaveFocus();
  });

  test('admin skip link', async () => {
    await openAdmin('/admin/dashboard');
    userEvent.click(screen.getByRole('link', { name: 'Skip to main content' }));
    expect(screen.getByRole('main')).toHaveFocus();
  });

  test('Tab stays inside the report dialog, and closing returns focus to its button', async () => {
    await openMap();
    const opener = screen.getByRole('button', { name: 'Report a problem' });
    opener.focus();
    userEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveFocus();
    for (let i = 0; i < 8; i += 1) {
      userEvent.tab();
      expect(dialog).toContainElement(focused());
    }
    userEvent.tab({ shift: true });
    expect(dialog).toContainElement(focused());
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  test('ending navigation puts focus back on "Start navigation"', async () => {
    userEvent.click(await findRoute());
    userEvent.click(await screen.findByRole('button', { name: 'End' }));
    expect(await screen.findByRole('button', { name: 'Start navigation' })).toHaveFocus();
  });
});
