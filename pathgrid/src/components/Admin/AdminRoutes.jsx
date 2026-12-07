import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminAuthProvider, RequireAdmin } from './AdminAuthContext';
import { AdminDataProvider } from './AdminDataContext';
import AdminLayout from './AdminLayout';
import Login from './Login';
import Dashboard from './Dashboard';
import Editor from './Editor';
import Settings from './Settings';
import QrCodes from './QrCodes';
import Campus from './Campus';
import Buildings from './Buildings';
import Admins from './Admins';
import Reports from './Reports';
import SiteEditor from './SiteEditor';
import SignSheet from './SignSheet';
import Usage from './Usage';

/**
 * All /admin/* routes. Loaded lazily from App.jsx so the admin portal (and
 * firebase/auth) is not part of the public bundle.
 */
export default function AdminRoutes() {
  return (
    <AdminAuthProvider>
      <Routes>
        <Route path="login" element={<Login />} />
        <Route
          element={(
            <RequireAdmin>
              <AdminDataProvider>
                <AdminLayout />
              </AdminDataProvider>
            </RequireAdmin>
          )}
        >
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="buildings" element={<Buildings />} />
          <Route path="editor" element={<Editor />} />
          <Route path="campus" element={<Campus />} />
          <Route path="campus/site" element={<SiteEditor />} />
          <Route path="qr-codes" element={<QrCodes />} />
          <Route path="settings" element={<Settings />} />
          <Route path="admins" element={<Admins />} />
          <Route path="reports" element={<Reports />} />
          <Route path="usage" element={<Usage />} />
        </Route>
        {/* Printable signs: full page, without the admin sidebar. */}
        <Route
          path="signs"
          element={(
            <RequireAdmin>
              <AdminDataProvider>
                <SignSheet />
              </AdminDataProvider>
            </RequireAdmin>
          )}
        />
        <Route index element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
      </Routes>
    </AdminAuthProvider>
  );
}
