/*
 * Admin portal integration tests. No REACT_APP_FIREBASE_* variables are set
 * under Jest, so these exercise the demo-mode session and repository.
 */
import {
  render, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../App';
import { getDemoAdminRepository, listElevators, resetDemoAdminRepository } from '../../services/adminService';
// Warm the lazily loaded admin chunk so tests don't race a cold module load.
import './AdminRoutes';
import { buildBuildingGraph } from '../../services/graphBuilder';
import { findShortestPath } from '../../services/aStarEngine';

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <AppRoutes />
  </MemoryRouter>,
);

const loginHeading = () => screen.findByRole('heading', { name: /Administrator sign in/ });

/** Opens `path`, which redirects to login, then enters demo mode. */
const enterDemoAt = async (path, heading) => {
  renderAt(path);
  userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
  return screen.findByRole('heading', { level: 1, name: heading });
};

const loadDemoFloors = async () => (await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors;

beforeEach(() => {
  window.sessionStorage.clear();
  resetDemoAdminRepository();
});

describe('admin route protection', () => {
  test.each(['/admin/dashboard', '/admin/editor', '/admin/campus', '/admin/campus/site', '/admin/qr-codes', '/admin/settings'])(
    '%s redirects signed-out visitors to /admin/login',
    async (path) => {
      renderAt(path);
      expect(await loginHeading()).toBeInTheDocument();
      expect(screen.queryByRole('navigation', { name: 'Admin' })).not.toBeInTheDocument();
    },
  );

  test('the QR Codes page is reachable from the admin navigation', async () => {
    await enterDemoAt('/admin/dashboard', 'Dashboard');
    userEvent.click(screen.getByRole('link', { name: 'QR Codes' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'QR Codes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'QR Codes' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Link')).toHaveValue('http://localhost/?building=ENG_MAIN&floor=1&start=N100');
  });

  test('/admin and unknown admin paths also end at the login page', async () => {
    renderAt('/admin/unknown-page');
    expect(await loginHeading()).toBeInTheDocument();
  });

  test('without Firebase the form is disabled and demo mode is explained', async () => {
    renderAt('/admin/login');
    await loginHeading();
    expect(screen.getByText('Firebase is not configured')).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  });

  test('signing in returns the admin to the page they originally requested', async () => {
    expect(await enterDemoAt('/admin/settings', 'Settings')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/Demo mode/);
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
  });

  test('the session survives a reload within the tab (sessionStorage)', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin/login']}><AppRoutes /></MemoryRouter>,
    );
    userEvent.click(await screen.findByRole('button', { name: 'Continue in demo mode' }));
    await screen.findByRole('heading', { level: 1, name: 'Dashboard' });
    unmount();

    renderAt('/admin/editor');
    expect(await screen.findByRole('heading', { level: 1, name: 'Map Editor' })).toBeInTheDocument();
  });

  test('logout from Settings ends the session and protects routes again', async () => {
    await enterDemoAt('/admin/settings', 'Settings');
    const main = screen.getByRole('main');
    userEvent.click(within(main).getByRole('button', { name: 'Logout' }));
    expect(await loginHeading()).toBeInTheDocument();
    expect(window.sessionStorage.length).toBe(0);
  });
});

describe('admin dashboard', () => {
  test('shows building statistics', async () => {
    await enterDemoAt('/admin/dashboard', 'Dashboard');
    expect(screen.getByText('Engineering Complex · ENG_MAIN')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Total nodes' })).toHaveTextContent('51');
    expect(screen.getByRole('group', { name: 'Floors' })).toHaveTextContent('3');
    expect(screen.getByRole('group', { name: 'Elevators out of service' })).toHaveTextContent('1 / 2');
    expect(screen.getByRole('group', { name: 'Last updated' })).toHaveTextContent('2026');
  });

  test('toggling an elevator marks it out of service on every floor', async () => {
    await enterDemoAt('/admin/dashboard', 'Dashboard');
    const toggle = screen.getByRole('switch', { name: 'Elevator 1 (Central) out of service' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    userEvent.click(toggle);

    await waitFor(() => expect(
      screen.getByRole('switch', { name: 'Elevator 1 (Central) out of service' }),
    ).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('group', { name: 'Elevators out of service' })).toHaveTextContent('2 / 2');

    const elevator = listElevators(await loadDemoFloors()).find((e) => e.key === 'ELEV_1');
    expect(elevator.outOfService).toBe(true);
    (await loadDemoFloors()).forEach((floor) => {
      expect(floor.graph_topology.nodes.find((n) => n.transition_id === 'ELEV_1').out_of_service).toBe(true);
    });
  });

  test('putting an elevator back in service', async () => {
    await enterDemoAt('/admin/dashboard', 'Dashboard');
    userEvent.click(screen.getByRole('switch', { name: 'Elevator 2 (East) out of service' }));
    await waitFor(() => expect(
      screen.getByRole('switch', { name: 'Elevator 2 (East) out of service' }),
    ).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByRole('group', { name: 'Elevators out of service' })).toHaveTextContent('0 / 2');
  });

  test('closing a corridor on a chosen floor', async () => {
    await enterDemoAt('/admin/dashboard', 'Dashboard');
    userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
    userEvent.type(screen.getByLabelText('Search'), 'Hallway 2-A ↔ Hallway 2-B');
    const toggle = screen.getByRole('switch', { name: 'Close passage Hallway 2-A ↔ Hallway 2-B' });

    userEvent.click(toggle);

    await waitFor(() => expect(
      screen.getByRole('switch', { name: 'Close passage Hallway 2-A ↔ Hallway 2-B' }),
    ).toHaveAttribute('aria-checked', 'true'));
    const floor2 = (await loadDemoFloors()).find((f) => f.floor_number === 2);
    expect(floor2.graph_topology.edges.find((e) => e.source === 'F2_HALL_1' && e.target === 'F2_HALL_2'))
      .toMatchObject({ out_of_service: true });
  });
});

describe('admin map editor', () => {
  const nodesCardTitle = (floor, count) => `Nodes on floor ${floor} (${count})`;

  test('adds a node, edits it, connects it and saves the floor', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    expect(screen.getByText(nodesCardTitle(1, 18))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save floor 1' })).toBeDisabled();

    userEvent.selectOptions(screen.getByLabelText('New node type'), 'room');
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    expect(screen.getByText(nodesCardTitle(1, 19))).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Node properties' })).toBeInTheDocument();

    const label = screen.getByLabelText('Label');
    expect(label).toHaveValue('New room');
    userEvent.clear(label);
    userEvent.type(label, 'Study Room 110{enter}');
    expect(within(screen.getByRole('list', { name: 'Nodes' })).getByText('Study Room 110')).toBeInTheDocument();

    userEvent.selectOptions(screen.getByLabelText('Connect to node'), 'F1_HALL_2');
    userEvent.click(screen.getByRole('button', { name: 'Add connection' }));
    expect(screen.getByRole('heading', { name: 'Connections (1)' })).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    expect(await screen.findByText('Floor 1 saved (demo session only).')).toBeInTheDocument();

    const floor1 = (await loadDemoFloors()).find((f) => f.floor_number === 1).graph_topology;
    const saved = floor1.nodes.find((n) => n.name === 'Study Room 110');
    expect(saved).toMatchObject({ id: 'F1_ROOM_1', type: 'room', is_accessible: true });
    expect(floor1.edges.find((e) => e.source === saved.id)).toMatchObject({ target: 'F1_HALL_2', type: 'corridor' });
  });

  test('changing a node to stairs makes it inaccessible and gives it a transition id', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(screen.getByRole('list', { name: 'Nodes' })).getByText('Reception'));

    userEvent.selectOptions(screen.getByLabelText('Type'), 'stairs');

    expect(screen.getByLabelText(/Step-free accessible/)).not.toBeChecked();
    expect(screen.getByLabelText(/Step-free accessible/)).toBeDisabled();
    expect(screen.getByLabelText('Transition ID')).toHaveValue('STAIRS_1');
  });

  test('deleting a node removes its connections, and undo restores them', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(screen.getByRole('list', { name: 'Nodes' })).getByText('Cafeteria'));
    expect(screen.getByRole('heading', { name: 'Connections (1)' })).toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Delete node' }));
    expect(screen.getByText(nodesCardTitle(1, 17))).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Nodes' })).queryByText('Cafeteria')).not.toBeInTheDocument();

    userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText(nodesCardTitle(1, 18))).toBeInTheDocument();
    userEvent.click(within(screen.getByRole('list', { name: 'Nodes' })).getByText('Cafeteria'));
    expect(screen.getByRole('heading', { name: 'Connections (1)' })).toBeInTheDocument();
  });

  test('editing a connection: close it and change its type', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(screen.getByRole('list', { name: 'Nodes' })).getByText('Cafeteria'));
    userEvent.click(screen.getByRole('button', { name: /^Hallway 1-E · \d+ m$/ }));
    expect(screen.getByRole('heading', { name: 'Connection properties' })).toBeInTheDocument();

    userEvent.click(screen.getByLabelText(/Closed \(out of service\)/));
    userEvent.selectOptions(screen.getByLabelText('Type'), 'ramp');
    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    await screen.findByText('Floor 1 saved (demo session only).');

    const floor1 = (await loadDemoFloors()).find((f) => f.floor_number === 1).graph_topology;
    const cafeteria = floor1.nodes.find((n) => n.name === 'Cafeteria');
    expect(floor1.edges.find((e) => e.target === cafeteria.id)).toMatchObject({ type: 'ramp', out_of_service: true });
  });

  test('validation blocks saving a duplicate transition id on one floor', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.selectOptions(screen.getByLabelText('New node type'), 'elevator');
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    const transition = screen.getByLabelText('Transition ID');
    expect(transition).toHaveValue('ELEV_3');
    userEvent.clear(transition);
    userEvent.type(transition, 'ELEV_1{enter}');

    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Transition id "ELEV_1" is used by 2 nodes on this floor.');
    expect((await loadDemoFloors())[0].graph_topology.nodes).toHaveLength(18);
  });

  test('switching floors with unsaved changes asks for confirmation', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

    userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
    expect(screen.getByText(nodesCardTitle(1, 19))).toBeInTheDocument();

    userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
    expect(await screen.findByText(nodesCardTitle(2, 17))).toBeInTheDocument();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    confirmSpy.mockRestore();
  });
});

describe('admin map editor: Add Floor', () => {
  const nodesTitle = (floor, count) => `Nodes on floor ${floor} (${count})`;

  test('creates the next floor, switches to it and leaves other floors intact', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    expect(within(screen.getByLabelText('Floor')).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['Floor 1', 'Floor 2', 'Floor 3']);

    userEvent.click(screen.getByRole('button', { name: 'Add Floor' }));

    expect(await screen.findByText('Floor 4 added. You can start drawing it now.')).toBeInTheDocument();
    expect(screen.getByLabelText('Floor')).toHaveValue('4');
    expect(screen.getByText(nodesTitle(4, 0))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save floor 4' })).toBeDisabled();

    const { building, floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
    expect(floors.map((f) => [f.floor_number, f.graph_topology.nodes.length, f.graph_topology.edges.length]))
      .toEqual([[1, 18, 17], [2, 17, 17], [3, 16, 15], [4, 0, 0]]);
    expect(building).toMatchObject({ total_floors: 4, default_floor: 1 });

    // The new floor is editable and saves like any other.
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    userEvent.click(screen.getByRole('button', { name: 'Save floor 4' }));
    expect(await screen.findByText('Floor 4 saved (demo session only).')).toBeInTheDocument();
    expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors[3].graph_topology.nodes)
      .toHaveLength(1);
  });

  test('shows progress and ignores double-clicks while the floor is being created', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    const button = screen.getByRole('button', { name: 'Add Floor' });

    userEvent.click(button);
    userEvent.click(button);

    expect(screen.getByRole('button', { name: 'Adding floor…' })).toBeDisabled();
    expect(await screen.findByText('Floor 4 added. You can start drawing it now.')).toBeInTheDocument();
    const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
    expect(floors.map((f) => f.floor_number)).toEqual([1, 2, 3, 4]);
  });

  test('asks before discarding unsaved edits, and does nothing if cancelled', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);

    userEvent.click(screen.getByRole('button', { name: 'Add Floor' }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/unsaved changes/));
    expect(screen.getByText(nodesTitle(1, 19))).toBeInTheDocument();
    expect((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors).toHaveLength(3);
    confirmSpy.mockRestore();
  });

  test('the public map picks up the new floor', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(screen.getByRole('button', { name: 'Add Floor' }));
    await screen.findByText('Floor 4 added. You can start drawing it now.');

    const { floors } = await getDemoAdminRepository().loadBuilding('ENG_MAIN');
    const graph = buildBuildingGraph(floors);
    expect(new Set(graph.nodes.map((n) => n.floor))).toEqual(new Set([1, 2, 3]));
    expect(findShortestPath(graph, 'N100', 'N304', true).found).toBe(true);
  });
});

test('regression: switching floors never shows the previous floor\'s graph, even for one render', async () => {
  await enterDemoAt('/admin/editor', 'Map Editor');
  userEvent.selectOptions(screen.getByLabelText('Floor'), '2');
  // Checked synchronously right after the switch (no waitFor).
  expect(screen.getByText('Nodes on floor 2 (17)')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save floor 2' })).toBeDisabled();
});

describe('admin map editor: cross-floor links', () => {
  const nodeList = () => screen.getByRole('list', { name: 'Nodes' });
  const linkedFloors = () => within(screen.getByRole('list', { name: 'Linked floors' }))
    .getAllByRole('listitem').map((item) => item.textContent);
  const floorNode = async (floorNumber, id) => (await getDemoAdminRepository().loadBuilding('ENG_MAIN'))
    .floors.find((f) => f.floor_number === floorNumber).graph_topology.nodes.find((n) => n.id === id);

  test('shows which floors a staircase is linked to', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Staircase A (West)'));

    expect(screen.getByRole('heading', { name: 'Cross-floor link' })).toBeInTheDocument();
    expect(linkedFloors()).toEqual(['Floor 2: Staircase A (West)', 'Floor 3: Staircase A (West)']);
  });

  test('unlink and relink a staircase, saving each time', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Staircase A (West)'));

    userEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    expect(screen.getByText('Not linked to any other floor.')).toBeInTheDocument();
    expect(screen.getByLabelText('Transition ID')).toHaveValue('STAIRS_1');
    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    await screen.findByText('Floor 1 saved (demo session only).');
    expect((await floorNode(1, 'F1_STAIRS_A')).transition_id).toBe('STAIRS_1');
    expect((await floorNode(2, 'F2_STAIRS_A')).transition_id).toBe('STAIRS_A');
    expect((await floorNode(3, 'F3_STAIRS_A')).transition_id).toBe('STAIRS_A');

    userEvent.click(within(nodeList()).getByText('Staircase A (West)'));
    userEvent.selectOptions(screen.getByLabelText('Link to staircase on another floor'), '2:F2_STAIRS_A');
    userEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(linkedFloors()).toEqual(['Floor 2: Staircase A (West)', 'Floor 3: Staircase A (West)']);
    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    await screen.findByText('Floor 1 saved (demo session only).');
    expect((await floorNode(1, 'F1_STAIRS_A')).transition_id).toBe('STAIRS_A');
  });

  test('elevators only offer elevators, and block links that would clash on this floor', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Elevator 1 (Central)'));

    const select = screen.getByLabelText('Link to elevator on another floor');
    const options = within(select).getAllByRole('option').slice(1);
    expect(options.map((o) => o.textContent)).toEqual([
      'Elevator 1 (Central) (linked)', 'Elevator 2 (East) (unavailable)',
      'Elevator 1 (Central) (linked)', 'Elevator 2 (East) (unavailable)',
    ]);
    options.forEach((option) => expect(option).toBeDisabled());
    expect(options[1]).toHaveAttribute('title', expect.stringMatching(/"Elevator 2 \(East\)" on this floor is already part of that elevator/));
  });

  test('linking to a node without an id updates that floor atomically on save', async () => {
    // Simulate legacy data: floor 2's east staircase has no transition_id.
    const repo = getDemoAdminRepository();
    const floor2 = (await repo.loadBuilding('ENG_MAIN')).floors[1].graph_topology;
    await repo.saveFloorTopology('ENG_MAIN', 2, {
      ...floor2,
      nodes: floor2.nodes.map(({ transition_id: id, ...rest }) => (rest.id === 'F2_STAIRS_B' ? rest : { ...rest, transition_id: id })),
    });

    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Staircase B (East)'));
    expect(linkedFloors()).toEqual(['Floor 3: Staircase B (East)']);

    userEvent.selectOptions(screen.getByLabelText('Link to staircase on another floor'), '2:F2_STAIRS_B');
    userEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(linkedFloors()).toEqual(['Floor 2: Staircase B (East) (saved with this floor)', 'Floor 3: Staircase B (East)']);
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect((await floorNode(2, 'F2_STAIRS_B')).transition_id).toBeUndefined();

    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    expect(await screen.findByText('Floor 1 saved (demo session only). Linked floor 2 updated.')).toBeInTheDocument();
    expect((await floorNode(2, 'F2_STAIRS_B')).transition_id).toBe('STAIRS_B');
  });

  test('Discard drops queued cross-floor changes', async () => {
    const repo = getDemoAdminRepository();
    const floor2 = (await repo.loadBuilding('ENG_MAIN')).floors[1].graph_topology;
    await repo.saveFloorTopology('ENG_MAIN', 2, {
      ...floor2,
      nodes: floor2.nodes.map(({ transition_id: id, ...rest }) => (rest.id === 'F2_STAIRS_B' ? rest : { ...rest, transition_id: id })),
    });
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Staircase B (East)'));
    userEvent.selectOptions(screen.getByLabelText('Link to staircase on another floor'), '2:F2_STAIRS_B');
    userEvent.click(screen.getByRole('button', { name: 'Link' }));

    userEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(screen.getByText('No unsaved changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save floor 1' })).toBeDisabled();
    expect((await floorNode(2, 'F2_STAIRS_B')).transition_id).toBeUndefined();
  });

  test('unlinking the only working elevator on floor 1 removes the wheelchair route upstairs', async () => {
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(within(nodeList()).getByText('Elevator 1 (Central)'));
    userEvent.click(screen.getByRole('button', { name: 'Unlink' }));
    userEvent.click(screen.getByRole('button', { name: 'Save floor 1' }));
    await screen.findByText('Floor 1 saved (demo session only).');

    const graph = buildBuildingGraph((await getDemoAdminRepository().loadBuilding('ENG_MAIN')).floors);
    expect(findShortestPath(graph, 'N100', 'N304', true).found).toBe(false);
    expect(findShortestPath(graph, 'N100', 'N304', false).found).toBe(true);
  });
});

describe('admin map editor: Delete Floor', () => {
  const floorOptions = () => within(screen.getByLabelText('Floor')).getAllByRole('option').map((o) => o.textContent);
  const demoBuilding = () => getDemoAdminRepository().loadBuilding('ENG_MAIN');
  let confirmSpy;

  afterEach(() => confirmSpy?.mockRestore());

  test('is disabled when only one floor exists', async () => {
    const repo = getDemoAdminRepository();
    await repo.deleteFloor('ENG_MAIN', 3);
    await repo.deleteFloor('ENG_MAIN', 2);
    await enterDemoAt('/admin/editor', 'Map Editor');

    const button = screen.getByRole('button', { name: 'Delete Floor' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'A building must keep at least one floor.');
  });

  test('cancelling the confirmation leaves everything untouched', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    await enterDemoAt('/admin/editor', 'Map Editor');

    userEvent.click(screen.getByRole('button', { name: 'Delete Floor' }));

    const message = confirmSpy.mock.calls[0][0];
    expect(message).toMatch(/^Delete Floor 1\?/);
    expect(message).toMatch(/All 18 nodes and 17 connections on Floor 1 will be permanently deleted\./);
    expect(message).toMatch(/4 staircase\/elevator links to other floors will be removed\./);
    expect(message).toMatch(/This cannot be undone\./);
    expect(message).not.toMatch(/unsaved/);
    expect((await demoBuilding()).floors).toHaveLength(3);
    expect(floorOptions()).toEqual(['Floor 1', 'Floor 2', 'Floor 3']);
  });

  test('confirming deletes the floor and switches to the floor below with its graph loaded', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.selectOptions(screen.getByLabelText('Floor'), '2');

    userEvent.click(screen.getByRole('button', { name: 'Delete Floor' }));

    expect(await screen.findByText('Floor 2 deleted. Now editing Floor 1.')).toBeInTheDocument();
    expect(screen.getByLabelText('Floor')).toHaveValue('1');
    // Graph of the new floor is loaded in the same update (no stale nodes).
    expect(screen.getByText('Nodes on floor 1 (18)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save floor 1' })).toBeDisabled();
    expect(floorOptions()).toEqual(['Floor 1', 'Floor 3']);

    const { building, floors } = await demoBuilding();
    expect(floors.map((f) => f.floor_number)).toEqual([1, 3]);
    expect(building).toMatchObject({ total_floors: 3, default_floor: 1 });
  });

  test('deleting the default (lowest) floor switches to the lowest remaining floor', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    await enterDemoAt('/admin/editor', 'Map Editor');

    userEvent.click(screen.getByRole('button', { name: 'Delete Floor' }));

    expect(await screen.findByText('Floor 1 deleted. Now editing Floor 2.')).toBeInTheDocument();
    expect(screen.getByText('Nodes on floor 2 (17)')).toBeInTheDocument();
    expect((await demoBuilding()).building).toMatchObject({ total_floors: 3, default_floor: 2 });
  });

  test('ignores double-clicks while deleting', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    await enterDemoAt('/admin/editor', 'Map Editor');
    const button = screen.getByRole('button', { name: 'Delete Floor' });

    userEvent.click(button);
    userEvent.click(button);

    expect(screen.getByRole('button', { name: 'Deleting floor…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add Floor' })).toBeDisabled();
    await screen.findByText('Floor 1 deleted. Now editing Floor 2.');
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect((await demoBuilding()).floors.map((f) => f.floor_number)).toEqual([2, 3]);
  });

  test('warns that unsaved edits on the floor will be discarded', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.click(screen.getByRole('button', { name: 'Add at center' }));

    userEvent.click(screen.getByRole('button', { name: 'Delete Floor' }));

    expect(confirmSpy.mock.calls[0][0]).toMatch(/Your unsaved changes on Floor 1 will also be discarded\./);
    expect(screen.getByText('Nodes on floor 1 (19)')).toBeInTheDocument();
  });

  test('Add Floor after deleting the top floor reuses the next number', async () => {
    confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    await enterDemoAt('/admin/editor', 'Map Editor');
    userEvent.selectOptions(screen.getByLabelText('Floor'), '3');
    userEvent.click(screen.getByRole('button', { name: 'Delete Floor' }));
    await screen.findByText('Floor 3 deleted. Now editing Floor 2.');

    userEvent.click(screen.getByRole('button', { name: 'Add Floor' }));

    expect(await screen.findByText('Floor 3 added. You can start drawing it now.')).toBeInTheDocument();
    expect((await demoBuilding()).building.total_floors).toBe(3);
  });
});
