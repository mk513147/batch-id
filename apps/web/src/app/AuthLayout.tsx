import { Link, Outlet } from 'react-router';

export function AuthLayout() {
  return (
    <div className="mx-auto max-w-sm p-6">
      <Link to="/" className="font-semibold">
        Batch ID
      </Link>
      <main className="mt-10">
        <Outlet />
      </main>
    </div>
  );
}
