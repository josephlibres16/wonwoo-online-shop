import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom';
import { AdminLayout } from '../components/admin/AdminLayout';
import { SiteLayout } from '../components/layout/SiteLayout';
import { RequireAuth, RequireRole } from '../features/auth/guards';
import { AccountPage } from '../pages/AccountPage';
import { AuditLogPage } from '../pages/admin/AuditLogPage';
import { AdminOrderDetailPage } from '../pages/admin/AdminOrderDetailPage';
import { BatchesPage } from '../pages/admin/BatchesPage';
import { OrdersPage } from '../pages/admin/OrdersPage';
import { ComingSoonPage } from '../pages/admin/ComingSoonPage';
import { PaymentsPage } from '../pages/admin/PaymentsPage';
import { ProductEditorPage } from '../pages/admin/ProductEditorPage';
import { ProductsPage } from '../pages/admin/ProductsPage';
import { SettingsPage } from '../pages/admin/SettingsPage';
import { CatalogPage, SearchPage } from '../pages/CatalogPage';
import { AuthCallbackPage } from '../pages/AuthCallbackPage';
import { CartPage } from '../pages/CartPage';
import { CheckoutPage } from '../pages/CheckoutPage';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { InfoPage } from '../pages/InfoPage';
import { LoginPage } from '../pages/LoginPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { OrderDetailPage } from '../pages/OrderDetailPage';
import { OrderPlacedPage } from '../pages/OrderPlacedPage';
import { ProductPage } from '../pages/ProductPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { SignUpPage } from '../pages/SignUpPage';
import { StyleGuidePage } from '../pages/StyleGuidePage';

// Customer pages share the site shell (top strip, header, category bar, footer).
const shopRoutes: RouteObject[] = [
  { path: '/', element: <HomePage /> },
  { path: '/catalog', element: <CatalogPage /> },
  { path: '/search', element: <SearchPage /> },
  { path: '/products/:slug', element: <ProductPage /> },
  { path: '/pages/:slug', element: <InfoPage /> },
  { path: '/cart', element: <CartPage /> },
  {
    path: '/checkout',
    element: (
      <RequireAuth>
        <CheckoutPage />
      </RequireAuth>
    ),
  },
  {
    path: '/checkout/done/:checkoutId',
    element: (
      <RequireAuth>
        <OrderPlacedPage />
      </RequireAuth>
    ),
  },
  { path: '/login', element: <LoginPage /> },
  { path: '/signup', element: <SignUpPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/auth/callback', element: <AuthCallbackPage /> },
  // One order: payments, balance due and receipt upload (phase 7). Phase 10 adds the timeline.
  {
    path: '/account/orders/:orderNumber',
    element: (
      <RequireAuth>
        <OrderDetailPage />
      </RequireAuth>
    ),
  },
  // Signed-in customers (and staff). Phase 10 adds orders, addresses and settings under /account.
  {
    path: '/account/*',
    element: (
      <RequireAuth>
        <AccountPage />
      </RequireAuth>
    ),
  },
  // Component showcase, development builds only.
  ...(import.meta.env.DEV ? [{ path: '/ui', element: <StyleGuidePage /> }] : []),
  { path: '*', element: <NotFoundPage /> },
];

// Staff and owners only; the API checks the role again on every /admin request. Phase 9 replaces the
// "coming soon" sections.
const adminRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="payments" replace /> },
  { path: 'payments', element: <PaymentsPage /> },
  {
    path: 'audit-log',
    element: (
      <RequireRole role="owner">
        <AuditLogPage />
      </RequireRole>
    ),
  },
  { path: 'dashboard', element: <ComingSoonPage title="Dashboard" /> },
  { path: 'orders', element: <OrdersPage /> },
  { path: 'orders/:id', element: <AdminOrderDetailPage /> },
  { path: 'products', element: <ProductsPage /> },
  { path: 'products/new', element: <ProductEditorPage /> },
  { path: 'products/:id', element: <ProductEditorPage /> },
  { path: 'batches', element: <BatchesPage /> },
  { path: 'settings', element: <SettingsPage /> },
  { path: '*', element: <ComingSoonPage title="Not found" /> },
];

export const router = createBrowserRouter([
  { element: <SiteLayout />, children: shopRoutes },
  // The admin area has its own dark sidebar layout, outside the customer shell.
  {
    path: '/admin',
    element: (
      <RequireRole role="staff">
        <AdminLayout />
      </RequireRole>
    ),
    children: adminRoutes,
  },
]);
