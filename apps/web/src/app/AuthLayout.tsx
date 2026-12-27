import { Link, Outlet } from 'react-router';
import { Logo } from '../components/Logo.tsx';
import { Portraits, useAlignment } from '../components/Portraits.tsx';

export function AuthLayout() {
  const [aligned] = useAlignment();
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-[clamp(1rem,5vw,4rem)] py-4">
        <Logo to="/" className="self-start" />
        <main className="mx-auto flex w-full max-w-sm grow animate-enter flex-col justify-center py-12">
          <Outlet />
        </main>
        <footer>
          <Link className="text-link inline-flex min-h-11 items-center text-sm text-graphite" to="/privacy">
            Privacy policy
          </Link>
        </footer>
      </div>
      <aside className="hidden flex-col justify-between bg-cobalt text-white lg:flex">
        <p className="max-w-lg px-12 pt-16 text-title font-bold">One batch, one eye line, one size.</p>
        <Portraits aligned={aligned} count={3} />
      </aside>
    </div>
  );
}
