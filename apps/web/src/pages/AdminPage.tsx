import { Link } from 'react-router-dom';
import { useAuth } from '../features/auth/context';

// Placeholder. The payment verification queue is phase 8; the shop screens are phase 9.
export function AdminPage() {
  const { profile, signOut } = useAuth();
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-3xl font-extrabold">Admin</h1>
      <p className="mt-2 text-neutral-600">
        Signed in as {profile?.email} ({profile?.role}). The admin screens arrive in phases 8 and 9.
      </p>
      <div className="mt-4 flex items-center gap-4">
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
