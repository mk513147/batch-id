import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function CheckEmail({ children }: { children: ReactNode }) {
  return (
    <>
      <h1 className="text-2xl font-semibold">Check your email</h1>
      <p className="mt-2" role="status">
        {children}
      </p>
      <Link className="mt-4 inline-block text-blue-700 underline" to="/sign-in">
        Go to sign in
      </Link>
    </>
  );
}
