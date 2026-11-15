// The admin area, loaded as its own chunk the first time someone opens /admin (router.tsx), so
// shoppers never download it. One module, so the whole admin area arrives in a single request.
import { AdminLayout } from '../components/admin/AdminLayout';
import { RequireRole } from '../features/auth/guards';
import { AuditLogPage } from '../pages/admin/AuditLogPage';
import { ComingSoonPage } from '../pages/admin/ComingSoonPage';

export { AdminOrderDetailPage } from '../pages/admin/AdminOrderDetailPage';
export { BatchesPage } from '../pages/admin/BatchesPage';
export { OrdersPage } from '../pages/admin/OrdersPage';
export { PaymentsPage } from '../pages/admin/PaymentsPage';
export { ProductEditorPage } from '../pages/admin/ProductEditorPage';
export { ProductsPage } from '../pages/admin/ProductsPage';
export { SettingsPage } from '../pages/admin/SettingsPage';

/** Staff and owners only; the API checks the role again on every /admin request. */
export function AdminShell() {
  return (
    <RequireRole role="staff">
      <AdminLayout />
    </RequireRole>
  );
}

export function AuditLogRoute() {
  return (
    <RequireRole role="owner">
      <AuditLogPage />
    </RequireRole>
  );
}

export const DashboardRoute = () => <ComingSoonPage title="Dashboard" />;
export const AdminNotFound = () => <ComingSoonPage title="Not found" />;
