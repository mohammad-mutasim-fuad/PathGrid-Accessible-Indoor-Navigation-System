/*
 * Admin portal with Firebase configured: real (mocked) Email/Password auth,
 * no demo mode, and writes going through the live repository.
 */
import {
  render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import {
  getCurrentFirebaseUser, signInAdmin, signOutAdmin, subscribeToAuthChanges,
} from '../../services/authService';
import { liveAdminRepository } from '../../services/adminService';
import { loadAdminProfile, sendVerification } from '../../services/adminUsersService';
// Warm the lazily loaded admin chunk so tests don't race a cold module load.
import './AdminRoutes';

jest.mock('../../services/firebase', () => ({
  isFirebaseConfigured: true,
  firebaseConfigError: null,
  app: { options: { projectId: 'pathgrid-test' } },
  db: {},
  requireDb: () => ({}),
}));

jest.mock('../../services/authService', () => {
  const actual = jest.requireActual('../../services/authService');
  return {
    ...actual,
    subscribeToAuthChanges: jest.fn(),
    signInAdmin: jest.fn(),
    signOutAdmin: jest.fn(),
    getCurrentFirebaseUser: jest.fn(),
  };
});

// Role lookup (admins/{uid} + invitations) is mocked per test.
jest.mock('../../services/adminUsersService', () => ({
  loadAdminProfile: jest.fn(),
  sendVerification: jest.fn(),
}));

// Live repository backed by an in-memory store, with spies on the writes.
// CRA enables `resetMocks`, so implementations are re-attached in beforeEach.
jest.mock('../../services/adminService', () => {
  const actual = jest.requireActual('../../services/adminService');
  const store = actual.createDemoAdminRepository();
  return {
    ...actual,
    liveAdminRepository: {
      ...store,
      mode: 'live',
      backingStore: store,
      setElevatorOutOfService: jest.fn(),
      setEdgeOutOfService: jest.fn(),
      saveFloorTopology: jest.fn(),
      addFloor: jest.fn(),
      deleteFloor: jest.fn(),
    },
  };
});

const ADMIN = {
  uid: 'u-1',
  email: 'facilities@university.edu',
  displayName: 'Facilities Team',
  lastSignInTime: '2026-11-20T09:00:00Z',
  creationTime: '2026-01-10T09:00:00Z',
  isDemo: false,
};

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <AppRoutes />
  </MemoryRouter>,
);

const mockAuthState = (user) => {
  subscribeToAuthChanges.mockImplementation((callback) => {
    callback(user);
    return () => {};
  });
};

const SUPER = { uid: 'u-1', email: 'facilities@university.edu', role: 'super' };
/** The Firebase user object the role check reads. */
const firebaseUser = {
  uid: 'u-1', email: 'facilities@university.edu', reload: jest.fn(), getIdToken: jest.fn(),
};

beforeEach(() => {
  window.sessionStorage.clear();
  getCurrentFirebaseUser.mockReturnValue(firebaseUser);
  firebaseUser.reload.mockResolvedValue();
  firebaseUser.getIdToken.mockResolvedValue('token');
  loadAdminProfile.mockResolvedValue({ profile: SUPER });
  const { backingStore } = liveAdminRepository;
  liveAdminRepository.setElevatorOutOfService.mockImplementation(backingStore.setElevatorOutOfService);
  liveAdminRepository.setEdgeOutOfService.mockImplementation(backingStore.setEdgeOutOfService);
  liveAdminRepository.saveFloorTopology.mockImplementation(backingStore.saveFloorTopology);
  liveAdminRepository.addFloor.mockImplementation(backingStore.addFloor);
  liveAdminRepository.deleteFloor.mockImplementation(backingStore.deleteFloor);
});

describe('route protection with Firebase Auth', () => {
  test('shows a session check while Firebase restores the session', async () => {
    subscribeToAuthChanges.mockImplementation(() => () => {});
    renderAt('/admin/dashboard');
    expect(await screen.findByText('Checking your session…')).toBeInTheDocument();
  });

  test('signed-out users are redirected to login, which has no demo option', async () => {
    mockAuthState(null);
    renderAt('/admin/editor');
    expect(await screen.findByRole('heading', { name: /Administrator sign in/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue in demo mode' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeEnabled();
  });

  test('a demo session flag cannot bypass real authentication', async () => {
    window.sessionStorage.setItem('pathgrid.adminDemoSession', '1');
    mockAuthState(null);
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: /Administrator sign in/ })).toBeInTheDocument();
  });

  test('signing in with email and password opens the requested page', async () => {
    mockAuthState(null);
    signInAdmin.mockResolvedValue(ADMIN);
    renderAt('/admin/settings');

    userEvent.type(await screen.findByLabelText('Email address'), ADMIN.email);
    userEvent.type(screen.getByLabelText('Password'), 'correct horse');
    userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(signInAdmin).toHaveBeenCalledWith(ADMIN.email, 'correct horse');
    expect(screen.getAllByText(ADMIN.email).length).toBeGreaterThan(0);
    expect(screen.getByText('pathgrid-test')).toBeInTheDocument();
  });

  test('wrong credentials show a friendly error', async () => {
    mockAuthState(null);
    signInAdmin.mockRejectedValue(Object.assign(new Error('raw'), { code: 'auth/invalid-credential' }));
    renderAt('/admin/login');

    userEvent.type(await screen.findByLabelText('Email address'), ADMIN.email);
    userEvent.type(screen.getByLabelText('Password'), 'nope');
    userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
  });

  test('signed-in admins reach the dashboard and can log out', async () => {
    mockAuthState(ADMIN);
    signOutAdmin.mockResolvedValue();
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    userEvent.click(screen.getAllByRole('button', { name: 'Logout' })[0]);
    expect(await screen.findByRole('heading', { name: /Administrator sign in/ })).toBeInTheDocument();
    expect(signOutAdmin).toHaveBeenCalledTimes(1);
  });
});

describe('roles', () => {
  test('an account without an admin role sees why, and can check again after being added', async () => {
    mockAuthState(ADMIN);
    loadAdminProfile.mockResolvedValueOnce({ profile: null, reason: 'not-admin' });
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'This account is not an admin' })).toBeInTheDocument();
    expect(screen.getByText(/Ask a super admin to add this email address/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Dashboard' })).not.toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(firebaseUser.reload).toHaveBeenCalled();
  });

  test('an invitation waiting for a verified email offers the verification email', async () => {
    mockAuthState(ADMIN);
    loadAdminProfile.mockResolvedValue({ profile: null, reason: 'unverified' });
    sendVerification.mockResolvedValue();
    renderAt('/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'Verify your email to continue' })).toBeInTheDocument();
    userEvent.click(screen.getByRole('button', { name: 'Send verification email' }));
    expect(await screen.findByText(/A verification link was sent to facilities@university.edu/)).toBeInTheDocument();
    expect(sendVerification).toHaveBeenCalledWith(firebaseUser);
  });

  test('editors only see buildings that list them, and no Admins page', async () => {
    mockAuthState(ADMIN);
    loadAdminProfile.mockResolvedValue({ profile: { ...SUPER, role: 'editor' } });
    renderAt('/admin/dashboard');
    // The sample building does not list this editor.
    expect(await screen.findByText(/You have not been given any buildings to edit yet/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admins' })).not.toBeInTheDocument();
  });

  test('an editor creates a building that lists them, works on it, and cannot delete buildings', async () => {
    mockAuthState(ADMIN);
    loadAdminProfile.mockResolvedValue({ profile: { ...SUPER, role: 'editor' } });
    renderAt('/admin/buildings');
    await screen.findByRole('heading', { level: 1, name: 'Buildings' });
    expect(screen.getByText(/You have no buildings to edit yet/)).toBeInTheDocument();

    userEvent.type(screen.getByLabelText('Building name'), 'Editor Annex');
    userEvent.click(screen.getByRole('button', { name: 'Create building' }));
    expect(await screen.findByText(/Created Editor Annex \(EDITOR_ANNEX\)/)).toBeInTheDocument();
    const { building } = await liveAdminRepository.backingStore.loadBuilding('EDITOR_ANNEX');
    expect(building.editors).toEqual(['u-1']);

    // Only their own building is listed, without a Delete button or editor controls.
    expect(await screen.findByRole('heading', { name: 'All buildings (1)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole('button', { name: 'Edit Editor Annex' }));
    expect(screen.queryByRole('group', { name: 'Editors of this building' })).not.toBeInTheDocument();
    expect(await within(screen.getByLabelText('Default floor')).findByRole('option', { name: 'Floor 1' })).toBeInTheDocument();
  });

  test('super admins see the Admins page link', async () => {
    mockAuthState(ADMIN);
    renderAt('/admin/dashboard');
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    expect(screen.getByRole('link', { name: 'Admins' })).toBeInTheDocument();
  });
});

describe('out-of-service toggles call the live repository', () => {
  test('elevator toggle calls setElevatorOutOfService with the shaft id', async () => {
    mockAuthState(ADMIN);
    renderAt('/admin/dashboard');
    userEvent.click(await screen.findByRole('switch', { name: 'Elevator 1 (Central) out of service' }));

    await waitFor(() => expect(liveAdminRepository.setElevatorOutOfService)
      .toHaveBeenCalledWith('ENG_MAIN', 'ELEV_1', true));
    await waitFor(() => expect(
      screen.getByRole('switch', { name: 'Elevator 1 (Central) out of service' }),
    ).toHaveAttribute('aria-checked', 'true'));
  });

  test('a failed write shows an error and leaves the switch unchanged', async () => {
    mockAuthState(ADMIN);
    liveAdminRepository.setElevatorOutOfService.mockRejectedValueOnce(new Error('Missing or insufficient permissions.'));
    renderAt('/admin/dashboard');
    userEvent.click(await screen.findByRole('switch', { name: 'Elevator 2 (East) out of service' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Missing or insufficient permissions.');
    expect(screen.getByRole('switch', { name: 'Elevator 2 (East) out of service' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Map Editor "Add Floor" with Firestore', () => {
  test('a rejected write shows a clear error and keeps the current floor', async () => {
    mockAuthState(ADMIN);
    liveAdminRepository.addFloor.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
    );
    renderAt('/admin/editor');
    userEvent.click(await screen.findByRole('button', { name: 'Add Floor' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not add a floor\. Firestore rejected this change/);
    expect(screen.getByLabelText('Floor')).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Add Floor' })).toBeEnabled();
    expect(liveAdminRepository.addFloor).toHaveBeenCalledWith('ENG_MAIN');
  });
});

describe('Map Editor "Delete Floor" with Firestore', () => {
  test('a rejected deletion shows a clear error and keeps the floor', async () => {
    mockAuthState(ADMIN);
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    liveAdminRepository.deleteFloor.mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }),
    );
    renderAt('/admin/editor');
    userEvent.click(await screen.findByRole('button', { name: 'Delete Floor' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not delete Floor 1\. Firestore rejected this change/);
    expect(screen.getByLabelText('Floor')).toHaveValue('1');
    expect(screen.getByRole('button', { name: 'Delete Floor' })).toBeEnabled();
    expect(liveAdminRepository.deleteFloor).toHaveBeenCalledWith('ENG_MAIN', 1);
    confirmSpy.mockRestore();
  });
});
