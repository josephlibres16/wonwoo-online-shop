import { createBrowserRouter } from 'react-router-dom';
import { RequireAuth, RequireRole } from '../features/auth/guards';
import { AccountPage } from '../pages/AccountPage';
import { AdminPage } from '../pages/AdminPage';
import { AuthCallbackPage } from '../pages/AuthCallbackPage';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { LoginPage } from '../pages/LoginPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { SignUpPage } from '../pages/SignUpPage';

export const router = createBrowserRouter([
  { path: '/', element: <HomePage /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/signup', element: <SignUpPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/auth/callback', element: <AuthCallbackPage /> },
  // Signed-in customers (and staff). Phase 10 adds orders, addresses and settings under /account.
  {
    path: '/account/*',
    element: (
      <RequireAuth>
        <AccountPage />
      </RequireAuth>
    ),
  },
  // Staff and owners only. The API enforces the same rule on every /admin request.
  {
    path: '/admin/*',
    element: (
      <RequireRole role="staff">
        <AdminPage />
      </RequireRole>
    ),
  },
]);
