import { Link } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { useAuth } from '../features/auth/context';

// Placeholder. The real account area (orders, addresses, settings) is phase 10.
export function AccountPage() {
  const { profile, signOut } = useAuth();
  return (
    <div className="mx-auto max-w-2xl py-4">
      <h1 className="text-3xl font-extrabold">My account</h1>
      <Card className="mt-4">
        <p className="font-semibold">{profile?.full_name ?? 'Welcome'}</p>
        <p className="text-sm text-muted">{profile?.email}</p>
        <p className="text-sm text-muted">{profile?.mobile}</p>
        <p className="mt-2 text-xs uppercase tracking-wide text-muted">Role: {profile?.role}</p>
      </Card>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {profile && profile.role !== 'customer' && (
          <Link to="/admin" className="font-semibold text-primary">
            Open the admin panel
          </Link>
        )}
        <Link to="/" className="font-semibold text-primary">
          Back to the shop
        </Link>
        <Button variant="secondary" onClick={() => void signOut()}>
          Log out
        </Button>
      </div>
    </div>
  );
}
