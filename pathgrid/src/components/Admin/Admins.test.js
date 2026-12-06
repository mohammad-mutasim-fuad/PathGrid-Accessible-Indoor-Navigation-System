/*
 * Admin roles: the Admins page (add, invite, change role, remove, activity)
 * and assigning editors to buildings, end to end in demo mode, where the
 * signed-in demo account is a super admin.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, resetDemoAdminRepository } from '../../services/adminService';
import './AdminRoutes';

const openAt = async (path, heading) => {
  render(<MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  await screen.findByRole('heading', { level: 1, name: heading });
};

const admin = (email) => within(screen.getByRole('list', { name: 'Admins' })).getByRole('listitem', { name: email });

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

test('the demo account is a super admin and is listed as "You", with its role locked', async () => {
  await openAt('/admin/admins', 'Admins');
  const me = await screen.findByRole('listitem', { name: 'demo@pathgrid.local' });
  expect(within(me).getByText('You')).toBeInTheDocument();
  expect(within(me).getByText(/Edits everything/)).toBeInTheDocument();
  expect(within(me).getByLabelText('Role of demo@pathgrid.local')).toBeDisabled();
  expect(within(me).queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
});

test('adding an editor, changing their role and removing them is logged', async () => {
  await openAt('/admin/admins', 'Admins');
  userEvent.type(screen.getByLabelText('Email address'), 'Ana@University.edu ');
  expect(screen.getByLabelText('Role')).toHaveValue('editor');
  expect(screen.getByText(/Edits only the buildings and campuses assigned to them/)).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Add admin' }));

  expect(await screen.findByText('Added ana@university.edu as Editor. In demo mode no email is sent.')).toBeInTheDocument();
  const row = await screen.findByRole('listitem', { name: 'ana@university.edu' });
  expect(row).toHaveTextContent('Edits: nothing assigned yet');
  expect(row).toHaveTextContent('added by demo@pathgrid.local');

  // A second add of the same address is refused before anything is sent.
  userEvent.type(screen.getByLabelText('Email address'), 'ana@university.edu');
  userEvent.click(screen.getByRole('button', { name: 'Add admin' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('ana@university.edu is already an admin.');

  userEvent.selectOptions(within(admin('ana@university.edu')).getByLabelText('Role of ana@university.edu'), 'super');
  expect(await screen.findByText('ana@university.edu is now Super admin.')).toBeInTheDocument();

  userEvent.click(within(admin('ana@university.edu')).getByRole('button', { name: 'Remove ana@university.edu' }));
  expect(screen.getByText(/They keep their sign-in account but can no longer change anything/)).toBeInTheDocument();
  userEvent.click(screen.getByRole('button', { name: 'Remove access' }));
  expect(await screen.findByText('ana@university.edu is no longer an admin.')).toBeInTheDocument();
  expect(screen.queryByRole('listitem', { name: 'ana@university.edu' })).not.toBeInTheDocument();

  const log = within(screen.getByRole('list', { name: 'Recent activity' }));
  expect(log.getByText(': Admin access removed')).toBeInTheDocument();
  expect(log.getByText(': Role changed to Super admin')).toBeInTheDocument();
  expect(log.getByText(': Added as Editor')).toBeInTheDocument();
});

test('someone who already has an account is invited, and the invitation can be cancelled', async () => {
  await openAt('/admin/admins', 'Admins');
  userEvent.type(screen.getByLabelText('Email address'), 'sam@existing.test');
  userEvent.click(screen.getByRole('button', { name: 'Add admin' }));
  expect(await screen.findByText(/sam@existing.test already has an account, so they were invited as Editor/)).toBeInTheDocument();
  const invitations = within(await screen.findByRole('list', { name: 'Invitations' }));
  expect(invitations.getByText('sam@existing.test')).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Cancel the invitation for sam@existing.test' }));
  expect(await screen.findByText('Cancelled the invitation for sam@existing.test.')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Invitations' })).not.toBeInTheDocument();
  expect(await getDemoAdminRepository().listInvites()).toEqual([]);
});

test('invalid addresses are explained', async () => {
  await openAt('/admin/admins', 'Admins');
  userEvent.type(screen.getByLabelText('Email address'), 'not-an-email');
  userEvent.click(screen.getByRole('button', { name: 'Add admin' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid email address.');
});

test('super admins assign editors to a building; the Admins page shows what each editor edits', async () => {
  await getDemoAdminRepository().addAdmin({ email: 'ana@university.edu', role: 'editor' }, { email: 'demo@pathgrid.local' });
  await openAt('/admin/buildings', 'Buildings');
  const row = within(screen.getByRole('list', { name: 'Buildings' })).getByRole('listitem', { name: 'Engineering Complex' });
  expect(await within(row).findByText('Editors: none (super admins only)')).toBeInTheDocument();

  userEvent.click(screen.getByRole('button', { name: 'Edit Engineering Complex' }));
  const picker = within(screen.getByRole('group', { name: 'Editors of this building' }));
  userEvent.click(picker.getByRole('checkbox', { name: 'ana@university.edu' }));
  userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Saved Engineering Complex.')).toBeInTheDocument();
  expect(await within(row).findByText('Editors: ana@university.edu')).toBeInTheDocument();

  const { building } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
  expect(building.editors).toEqual(['demo-user-1']);

  userEvent.click(screen.getByRole('link', { name: 'Admins' }));
  expect(await screen.findByText(/Edits: Engineering Complex/)).toBeInTheDocument();
});
