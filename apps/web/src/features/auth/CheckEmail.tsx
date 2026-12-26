import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';

export function CheckEmail({ children }: { children: ReactNode }) {
  return (
    <div className="animate-enter">
      <h1 className="text-title font-bold">Check your email</h1>
      <p className="mt-5 text-lg text-graphite" role="status">
        {children}
      </p>
      <Link className={buttonClass('quiet', 'mt-8')} to="/sign-in">
        Go to sign in
      </Link>
    </div>
  );
}
