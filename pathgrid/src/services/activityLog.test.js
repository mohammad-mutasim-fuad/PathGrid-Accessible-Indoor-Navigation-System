import { collection, doc, serverTimestamp } from 'firebase/firestore';
import { logActivity, setActivityUser } from './activityLog';

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(),
  doc: jest.fn(),
  serverTimestamp: jest.fn(),
}));

beforeEach(() => {
  collection.mockReturnValue({ path: 'activity' });
  doc.mockReturnValue({ path: 'activity/new' });
  serverTimestamp.mockReturnValue('SERVER_TIME');
});

test('nothing is logged while nobody is signed in', () => {
  setActivityUser(null);
  const writer = { set: jest.fn() };
  logActivity(writer, {}, { action: 'floor.save', target: 'LIB', summary: 'x' });
  expect(writer.set).not.toHaveBeenCalled();
});

test('entries are added to the same batch, in the signed-in admin’s name, with the server time', () => {
  setActivityUser({ uid: 'u1', email: 'Ana@Uni.edu' });
  const writer = { set: jest.fn() };
  logActivity(writer, {}, { action: 'building.create', target: 'LIB', summary: 'Created Library' });
  expect(writer.set).toHaveBeenCalledWith({ path: 'activity/new' }, {
    uid: 'u1', email: 'ana@uni.edu', action: 'building.create', target: 'LIB', summary: 'Created Library', at: 'SERVER_TIME',
  });
  setActivityUser(null);
});
