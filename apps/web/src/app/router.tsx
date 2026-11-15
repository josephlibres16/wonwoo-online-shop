import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom';
import type * as AdminPagesModule from './adminPages';
import { SiteLayout } from '../components/layout/SiteLayout';
import { RequireAuth } from '../features/auth/guards';
import { AccountLayout } from '../components/layout/AccountLayout';
import { AccountComingSoon } from '../pages/account/AccountComingSoon';
import { AddressesPage } from '../pages/account/AddressesPage';
import { OrdersPage as AccountOrdersPage } from '../pages/account/OrdersPage';
import { SettingsPage as AccountSettingsPage } from '../pages/account/SettingsPage';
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
  // The customer account area: orders (with the order page), addresses and settings.
  {
    path: '/account',
    element: (
      <RequireAuth>
        <AccountLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Navigate to="orders" replace /> },
      { path: 'orders', element: <AccountOrdersPage /> },
      { path: 'orders/:orderNumber', element: <OrderDetailPage /> },
      { path: 'addresses', element: <AddressesPage /> },
      { path: 'settings', element: <AccountSettingsPage /> },
      { path: 'wishlist', element: <AccountComingSoon title="Wishlist and restock alerts" /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  // Component showcase, development builds only.
  ...(import.meta.env.DEV ? [{ path: '/ui', element: <StyleGuidePage /> }] : []),
  { path: '*', element: <NotFoundPage /> },
];

// The admin area is a separate chunk (adminPages.tsx), fetched the first time /admin is opened, so
// shoppers never download it. Staff and owners only; the API checks the role again on every request.
const adminPages = () => import('./adminPages');
type AdminPages = typeof AdminPagesModule;
const adminPage = (name: keyof AdminPages) => async () => ({
  Component: (await adminPages())[name],
});

const adminRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="payments" replace /> },
  { path: 'payments', lazy: adminPage('PaymentsPage') },
  { path: 'audit-log', lazy: adminPage('AuditLogRoute') },
  { path: 'dashboard', lazy: adminPage('DashboardRoute') },
  { path: 'orders', lazy: adminPage('OrdersPage') },
  { path: 'orders/:id', lazy: adminPage('AdminOrderDetailPage') },
  { path: 'products', lazy: adminPage('ProductsPage') },
  { path: 'products/new', lazy: adminPage('ProductEditorPage') },
  { path: 'products/:id', lazy: adminPage('ProductEditorPage') },
  { path: 'batches', lazy: adminPage('BatchesPage') },
  { path: 'settings', lazy: adminPage('SettingsPage') },
  { path: '*', lazy: adminPage('AdminNotFound') },
];

export const router = createBrowserRouter([
  { element: <SiteLayout />, children: shopRoutes },
  // The admin area has its own dark sidebar layout, outside the customer shell.
  {
    path: '/admin',
    lazy: adminPage('AdminShell'),
    // Shown only while the admin chunk loads on a first visit straight to an /admin address.
    hydrateFallbackElement: <AdminLoading />,
    children: adminRoutes,
  },
]);

function AdminLoading() {
  return (
    <p role="status" className="p-6 text-sm text-muted">
      Loading the admin area…
    </p>
  );
}
