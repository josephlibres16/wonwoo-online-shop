import { Link } from 'react-router-dom';
import { useAuth } from '../features/auth/context';

// Placeholder. The real account area (orders, addresses, settings) is phase 10.
export function AccountPage() {
  const { profile, signOut } = useAuth();
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-extrabold">My account</h1>
      <div className="mt-4 rounded-2xl border border-neutral-200 bg-white p-5">
        <p className="font-semibold">{profile?.full_name ?? 'Welcome'}</p>
        <p className="text-sm text-neutral-600">{profile?.email}</p>
        <p className="text-sm text-neutral-600">{profile?.mobile}</p>
        <p className="mt-2 text-xs uppercase tracking-wide text-neutral-500">
          Role: {profile?.role}
        </p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {profile && profile.role !== 'customer' && (
          <Link to="/admin" className="font-semibold text-primary">
            Open the admin panel
          </Link>
        )}
        <Link to="/" className="font-semibold text-primary">
          Back to the shop
        </Link>
        <button
          className="rounded-lg border border-neutral-300 px-4 py-2 font-semibold"
          onClick={() => void signOut()}
        >
          Log out
        </button>
      </div>
    </main>
  );
}
