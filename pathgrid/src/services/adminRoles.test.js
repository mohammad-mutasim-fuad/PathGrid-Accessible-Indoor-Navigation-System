import {
  adminProfile,
  assignmentsByAdmin,
  canEditItem,
  creatorEditors,
  isSuperAdmin,
  isValidEmail,
  normalizeEmail,
  roleLabel,
  validateNewAdmin,
} from './adminRoles';
import { activityFields } from './activityLog';

const user = { uid: 'u1', email: 'Ana@Uni.edu' };

describe('adminProfile', () => {
  test('the admin:true claim makes a super admin, even without an admins entry', () => {
    expect(adminProfile(user, null, { admin: true })).toEqual({ uid: 'u1', email: 'ana@uni.edu', role: 'super' });
  });

  test('admins entries without a role are super admins (created before roles existed)', () => {
    expect(adminProfile(user, { email: 'ana@uni.edu' }).role).toBe('super');
    expect(adminProfile(user, { role: 'editor' }).role).toBe('editor');
    expect(adminProfile(user, { role: 'owner' }).role).toBe('super');
  });

  test('no entry and no claim means not an admin', () => {
    expect(adminProfile(user, null, {})).toBeNull();
    expect(adminProfile(null, { role: 'super' })).toBeNull();
  });
});

test('canEditItem: super admins edit everything, editors only what lists them', () => {
  const editor = { uid: 'e1', role: 'editor' };
  expect(canEditItem({ uid: 's', role: 'super' }, {})).toBe(true);
  expect(canEditItem(editor, { editors: ['e1'] })).toBe(true);
  expect(canEditItem(editor, { editors: ['e2'] })).toBe(false);
  expect(canEditItem(editor, {})).toBe(false);
  expect(canEditItem(null, { editors: ['e1'] })).toBe(false);
  expect(isSuperAdmin(editor)).toBe(false);
});

test('creatorEditors lists an editor on what they create; super admins need no entry', () => {
  expect(creatorEditors({ uid: 'e1', role: 'editor' })).toEqual(['e1']);
  expect(creatorEditors({ uid: 's', role: 'super' })).toEqual([]);
  expect(creatorEditors(null)).toEqual([]);
});

test('emails are compared trimmed and lower-case', () => {
  expect(normalizeEmail(' Ana@Uni.EDU ')).toBe('ana@uni.edu');
  expect(isValidEmail('ana@uni.edu')).toBe(true);
  ['ana', 'ana@', 'ana@uni', 'a b@uni.edu', ''].forEach((email) => expect(isValidEmail(email)).toBe(false));
});

test('validateNewAdmin refuses duplicates, invited addresses, bad emails and roles', () => {
  const context = { admins: [{ email: 'ana@uni.edu' }], invites: [{ email: 'sam@uni.edu' }] };
  expect(validateNewAdmin({ email: 'new@uni.edu', role: 'editor' }, context)).toEqual([]);
  expect(validateNewAdmin({ email: 'ANA@uni.edu', role: 'editor' }, context)).toEqual(['ana@uni.edu is already an admin.']);
  expect(validateNewAdmin({ email: 'sam@uni.edu', role: 'super' }, context)).toEqual(['sam@uni.edu has already been invited.']);
  expect(validateNewAdmin({ email: 'x', role: 'boss' })).toEqual(['Enter a valid email address.', 'Choose a role.']);
});

test('assignmentsByAdmin lists the buildings and campuses each editor edits', () => {
  const result = assignmentsByAdmin(
    [{ building_id: 'LIB', building_name: 'Library', editors: ['e1', 'e2'] }, { building_id: 'ENG' }],
    [{ campus_id: 'MAIN', campus_name: 'Main', editors: ['e1'] }],
  );
  expect(result.get('e1')).toEqual({ buildings: ['Library'], campuses: ['Main'] });
  expect(result.get('e2')).toEqual({ buildings: ['Library'], campuses: [] });
  expect(result.has('e3')).toBe(false);
});

test('roleLabel', () => {
  expect(roleLabel('editor')).toBe('Editor');
  expect(roleLabel('super')).toBe('Super admin');
});

test('activityFields records the signed-in admin and clips long text', () => {
  expect(activityFields({ uid: 'u1', email: 'Ana@Uni.edu' }, { action: 'floor.save', target: 'LIB · Floor 1', summary: 's'.repeat(600) }))
    .toEqual({
      uid: 'u1', email: 'ana@uni.edu', action: 'floor.save', target: 'LIB · Floor 1', summary: 's'.repeat(500),
    });
});
